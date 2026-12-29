import "server-only";
import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCachedNetWorthSummary } from "./net-worth-service";
import { getAllExchangeRates, resolveRate } from "./exchange-rate-service";
import { getAnalysisHistory } from "./history-service";
import type { RawHistoryData } from "./history-service";
import { serializeGoal } from "@/lib/types";
import type { GoalProgress, GoalWithProgress, NetWorthSummary, SerializedGoal } from "@/lib/types";

async function fetchUserGoalsInner(userId: string): Promise<SerializedGoal[]> {
  "use cache";
  cacheTag("goals");
  cacheTag(`goals:${userId}`);
  cacheLife("hours");
  const goals = await prisma.goal.findMany({
    where: { userId },
    // Manual order first; createdAt keeps a stable newest-first tiebreak for
    // goals that share a sortOrder (e.g. before the user has reordered).
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
  });
  return goals.map(serializeGoal);
}

const fetchUserGoals = cache(fetchUserGoalsInner);

/** Debts count as negative, so a growing debt is never progress towards a goal. */
function signedTotal(accounts: NetWorthSummary["accounts"]): number {
  return accounts.reduce(
    (sum, a) =>
      a.type === "LIABILITY" ? sum - a.totalValueInBaseCurrency : sum + a.totalValueInBaseCurrency,
    0,
  );
}

function getCurrentAmount(goal: SerializedGoal, summary: NetWorthSummary): number {
  switch (goal.scope) {
    case "NET_WORTH":
      return summary.netWorth;
    case "ASSETS_ONLY":
      return summary.totalAssets;
    case "CATEGORY":
      return signedTotal(summary.accounts.filter((a) => a.category === goal.scopeRefId));
    case "ACCOUNT":
      return signedTotal(summary.accounts.filter((a) => a.id === goal.scopeRefId));
    default:
      return 0;
  }
}

type Totals = { netWorth: number; totalAssets: number };
type SnapshotRow = Totals & { date: string };

// Calendar days, first and last included, that the records must span before
// their pace is worth extending years ahead.
const MIN_PROJECTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// Cap ETA projections at ~100 years. A near-flat trend against a large
// remaining gap can make `daysToGoal` astronomically large — well beyond the
// JS Date range (±100,000,000 days from epoch) — so `Date.setDate()` would
// yield an Invalid Date and the subsequent `.toISOString()` throws a
// RangeError, 500ing /goals. Anything past this horizon is meaningless as a
// forecast anyway, so we return the existing "no projection" sentinel (null).
const MAX_PROJECTION_DAYS = 100 * 365;

/**
 * Project a date `daysFromToday` days into the future, returning `null` when
 * the horizon is not a sane, finite, in-range number of days. Shared by both
 * the linear and CAGR branches so the overflow guard can't drift between them.
 */
function projectDate(today: Date, daysFromToday: number): string | null {
  if (!Number.isFinite(daysFromToday) || daysFromToday < 0 || daysFromToday > MAX_PROJECTION_DAYS) {
    return null;
  }
  const projected = new Date(today);
  projected.setDate(projected.getDate() + Math.ceil(daysFromToday));
  return projected.toISOString();
}

function projectionTotals(rows: SnapshotRow[]): SnapshotRow[] {
  // The daily job records users who have no accounts yet. Those leading zeros are
  // neither history nor a starting point: the first money after them is not growth.
  const first = rows.findIndex((s) => s.netWorth !== 0 || s.totalAssets !== 0);
  if (first === -1) return [];
  return rows.slice(first).map((s) => ({
    date: s.date,
    netWorth: s.netWorth,
    totalAssets: s.totalAssets,
  }));
}

/**
 * How much of a total's movement came from accounts that were first recorded
 * inside the window (minus those removed again). That is money the user started
 * to track, not growth. Each step is capped at what the total really moved, so
 * moving money from an existing account into a new one changes nothing.
 */
function openingValues(
  { snapshots, accounts }: RawHistoryData,
  totals: SnapshotRow[],
  key: keyof Totals,
): number {
  const recorded = snapshots.filter((s) => Object.keys(s.accountValues).length > 0);
  const totalOn = new Map(totals.map((row) => [row.date, row[key]]));
  const debtSign = key === "netWorth" ? -1 : 0;
  const sign = new Map(accounts.map((a) => [a.id, a.type === "LIABILITY" ? debtSign : 1]));

  let opened = 0;
  for (let i = 1; i < recorded.length; i++) {
    const before = recorded[i - 1].accountValues;
    const after = recorded[i].accountValues;
    let moved = 0;
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (id in recorded[0].accountValues || id in before === id in after) continue;
      moved += (sign.get(id) ?? 1) * (id in after ? after[id] : -before[id]);
    }
    const step = (totalOn.get(recorded[i].date) ?? 0) - (totalOn.get(recorded[i - 1].date) ?? 0);
    opened += Math.min(Math.max(step, Math.min(0, moved)), Math.max(0, moved));
  }
  return opened;
}

function canProject({ goal, currentAmount, targetAmountInBase }: GoalProgress) {
  return (
    (goal.scope === "NET_WORTH" || goal.scope === "ASSETS_ONLY") &&
    currentAmount < targetAmountInBase
  );
}

// Only the Goals view needs the forecast. All eligible goals use the same
// window, and a short history needs no second pass over raw account balances.
async function fetchProjectionInputs(userId: string, baseCurrency: string) {
  "use cache";
  cacheTag("snapshots");
  cacheTag("net-worth");
  cacheTag(`history:${userId}`);
  cacheTag("accounts");
  cacheTag(`accounts:${userId}`);
  cacheTag("exchange-rates");
  cacheLife("hours");
  const { snapshots, rawHistory } = await getAnalysisHistory(userId, baseCurrency, "recent");
  const totals = projectionTotals(snapshots);
  const first = totals[0];
  const last = totals.at(-1);
  if (!last) return null;
  const daysDiff = (Date.parse(last.date) - Date.parse(first.date)) / DAY_MS;
  if (daysDiff + 1 < MIN_PROJECTION_DAYS) return null;

  const raw = {
    ...rawHistory,
    snapshots: rawHistory.snapshots.filter((s) => s.date >= first.date),
  };
  return {
    first,
    last,
    daysDiff,
    openings: {
      netWorth: openingValues(raw, totals, "netWorth"),
      totalAssets: openingValues(raw, totals, "totalAssets"),
    },
  };
}

type Projection = Pick<
  GoalWithProgress,
  "projectedDateLinear" | "projectedDateCAGR" | "projectionBlocker"
>;

function computeProjection(
  progress: GoalProgress,
  inputs: Awaited<ReturnType<typeof fetchProjectionInputs>>,
): Projection {
  const none = (projectionBlocker: Projection["projectionBlocker"]) => ({
    projectedDateLinear: null,
    projectedDateCAGR: null,
    projectionBlocker,
  });
  if (!canProject(progress)) return none(null);
  if (!inputs) return none("SHORT_HISTORY");
  const { goal, currentAmount, targetAmountInBase } = progress;
  const { first, last, daysDiff, openings } = inputs;
  const key = goal.scope === "NET_WORTH" ? "netWorth" : "totalAssets";
  // Added accounts belong to the starting value as if they had been there all along.
  const firstValue = first[key] + openings[key];
  const lastValue = last[key];

  let linearDate: string | null = null;
  let cagrDate: string | null = null;
  const today = new Date();

  const dailyChange = (lastValue - firstValue) / daysDiff;
  if (dailyChange > 0) {
    const daysToGoal = (targetAmountInBase - currentAmount) / dailyChange;
    linearDate = projectDate(today, daysToGoal);
  }

  if (firstValue > 0 && lastValue > firstValue) {
    const annualRate = Math.pow(lastValue / firstValue, 365 / daysDiff) - 1;
    if (annualRate > 0 && currentAmount > 0) {
      const daysToGoal =
        (365 * Math.log(targetAmountInBase / currentAmount)) / Math.log(1 + annualRate);
      cagrDate = projectDate(today, daysToGoal);
    }
  }

  if (!linearDate && !cagrDate) return none("NO_PACE");
  return { projectedDateLinear: linearDate, projectedDateCAGR: cagrDate, projectionBlocker: null };
}

export async function computeGoalProgress(
  userId: string,
  baseCurrency: string,
): Promise<GoalProgress[]> {
  const [goals, summary, rateMap] = await Promise.all([
    fetchUserGoals(userId),
    getCachedNetWorthSummary(userId, baseCurrency),
    getAllExchangeRates(),
  ]);
  return goals.map((goal) => {
    const currentAmount = getCurrentAmount(goal, summary);
    const exchangeRate = resolveRate(rateMap, goal.targetCurrency, baseCurrency) ?? 1;
    const targetAmountInBase = goal.targetAmount * exchangeRate;
    const progressPercent =
      targetAmountInBase > 0 ? Math.min(100, (currentAmount / targetAmountInBase) * 100) : 0;
    const isCompleted = progressPercent >= 100;
    return {
      goal,
      currentAmount,
      targetAmountInBase,
      progressPercent,
      isCompleted,
    };
  });
}

export async function computeGoalsWithProgress(
  userId: string,
  baseCurrency: string,
): Promise<GoalWithProgress[]> {
  const goals = await computeGoalProgress(userId, baseCurrency);
  const inputs = goals.some(canProject) ? await fetchProjectionInputs(userId, baseCurrency) : null;
  return goals.map((goal) => ({ ...goal, ...computeProjection(goal, inputs) }));
}
