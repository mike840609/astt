import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getAllExchangeRates, resolveRate } from "./exchange-rate-service";
import { getCachedNetWorthSummary } from "./net-worth-service";
import type { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import { CASH_CATEGORIES, type MonthlyContribution } from "./analysis-service";

export interface NormalizedSnapshot {
  id: string;
  date: string;
  createdAt: string;
  netWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  baseCurrency: string;
  label: string | null;
  note: string | null;
}

export interface SnapshotReconciliationWarning {
  difference: number;
  differencePercent: number;
  baseCurrency: string;
}

const DEFAULT_HISTORY_DAYS = 90;

function recentHistoryStart() {
  const from = new Date();
  from.setDate(from.getDate() - DEFAULT_HISTORY_DAYS);
  return from;
}

const SNAPSHOT_SELECT = {
  id: true,
  date: true,
  createdAt: true,
  netWorth: true,
  totalAssets: true,
  totalLiabilities: true,
  baseCurrency: true,
  breakdown: true,
  label: true,
  note: true,
} as const;

const RECONCILIATION_DRIFT_THRESHOLD = 0.05;

interface SnapshotRow {
  id: string;
  date: Date;
  createdAt: Date;
  netWorth: Decimal;
  totalAssets: Decimal;
  totalLiabilities: Decimal;
  baseCurrency: string;
  breakdown: unknown;
  label: string | null;
  note: string | null;
}

interface SnapshotAccountMeta {
  id: string;
  type: "ASSET" | "LIABILITY";
}

/** Tie-break metadata for same-day snapshot dedupes. */
export interface DedupeCandidate {
  matchesTarget: boolean;
  createdAt: Date;
}

/**
 * Deterministic same-day tie-break shared by all dedupe sites (normalize,
 * breakdown, and the data-import route): prefer a baseCurrency match with the
 * target, then the greatest createdAt (a later candidate wins on equal
 * createdAt, so re-takes replace originals).
 */
export function isBetterDuplicate(
  candidate: DedupeCandidate,
  existing: DedupeCandidate | undefined,
): boolean {
  if (!existing) return true;
  if (candidate.matchesTarget !== existing.matchesTarget) return candidate.matchesTarget;
  return candidate.createdAt >= existing.createdAt;
}

type BreakdownRow = Pick<SnapshotRow, "date" | "breakdown" | "baseCurrency" | "createdAt">;
type DailySnapshot<T> = [date: string, row: T];

/** Pick one row per calendar day before either view revalues its breakdown. */
function dailySnapshots<T extends BreakdownRow>(
  rows: T[],
  targetBaseCurrency: string,
): DailySnapshot<T>[] {
  const byDate = new Map<string, T>();
  const candidate = (row: T): DedupeCandidate => ({
    matchesTarget: row.baseCurrency === targetBaseCurrency,
    createdAt: row.createdAt,
  });
  for (const row of rows) {
    const date = row.date.toISOString().split("T")[0];
    const existing = byDate.get(date);
    if (!existing || isBetterDuplicate(candidate(row), candidate(existing))) byDate.set(date, row);
  }
  return Array.from(byDate).sort(([a], [b]) => a.localeCompare(b));
}

export function normalizeSnapshots(
  snapshots: SnapshotRow[],
  allRatesMap: Map<string, number>,
  targetBaseCurrency: string,
  accounts: SnapshotAccountMeta[],
): NormalizedSnapshot[] {
  return normalizeDailySnapshots(
    dailySnapshots(snapshots, targetBaseCurrency),
    allRatesMap,
    targetBaseCurrency,
    accounts,
  );
}

function normalizeDailySnapshots(
  snapshots: DailySnapshot<SnapshotRow>[],
  allRatesMap: Map<string, number>,
  targetBaseCurrency: string,
  accounts: SnapshotAccountMeta[],
): NormalizedSnapshot[] {
  const accountTypeMap = new Map(accounts.map((account) => [account.id, account.type]));
  return snapshots.map(([date, s]) => {
    const breakdownTotals = normalizeBreakdown(
      s.breakdown,
      accountTypeMap,
      allRatesMap,
      targetBaseCurrency,
    );
    return {
      id: s.id,
      date,
      createdAt: s.createdAt.toISOString(),
      ...(breakdownTotals ?? normalizeLegacyAggregates(s, allRatesMap, targetBaseCurrency)),
      baseCurrency: targetBaseCurrency,
      label: s.label,
      note: s.note,
    };
  });
}

/** The type a snapshot entry carries itself, for accounts that were deleted since. */
function stampedType(entry: { type?: unknown }): AccountMeta["type"] | undefined {
  return entry.type === "ASSET" || entry.type === "LIABILITY" ? entry.type : undefined;
}

/**
 * Revalue a lossless breakdown only when every entry can be classified, by the
 * live account's type or by the one deleting it left on the entry.
 *
 * Accounts deleted before entries carried a type have no trustworthy sign:
 * guessing ASSET or LIABILITY could silently invert their contribution to net
 * worth. A missing/malformed entry therefore makes the whole breakdown unusable
 * and preserves the snapshot's signed aggregate relationship through the legacy
 * conversion path.
 */
function normalizeBreakdown(
  breakdown: unknown,
  accountTypeMap: Map<string, SnapshotAccountMeta["type"]>,
  allRatesMap: Map<string, number>,
  targetBaseCurrency: string,
): Pick<NormalizedSnapshot, "netWorth" | "totalAssets" | "totalLiabilities"> | null {
  if (!breakdown || typeof breakdown !== "object" || Array.isArray(breakdown)) return null;

  const entries = Object.entries(breakdown);
  if (entries.length === 0) return null;

  let totalAssets = 0;
  let totalLiabilities = 0;

  for (const [accountId, rawEntry] of entries) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) return null;

    const entry = rawEntry as { value?: unknown; currency?: unknown; type?: unknown };
    const hasNumericValue =
      typeof entry.value === "number" ||
      (typeof entry.value === "string" && entry.value.trim().length > 0);
    const value = hasNumericValue ? Number(entry.value) : Number.NaN;
    const currency = typeof entry.currency === "string" ? entry.currency.trim() : "";
    const accountType = accountTypeMap.get(accountId) ?? stampedType(entry);

    if (!Number.isFinite(value) || !currency || !accountType) return null;

    const rate = resolveRate(allRatesMap, currency, targetBaseCurrency) ?? 1;
    const convertedValue = value * rate;
    if (accountType === "ASSET") totalAssets += convertedValue;
    else totalLiabilities += convertedValue;
  }

  return {
    netWorth: totalAssets - totalLiabilities,
    totalAssets,
    totalLiabilities,
  };
}

function normalizeLegacyAggregates(
  snapshot: SnapshotRow,
  allRatesMap: Map<string, number>,
  targetBaseCurrency: string,
): Pick<NormalizedSnapshot, "netWorth" | "totalAssets" | "totalLiabilities"> {
  const rate = resolveRate(allRatesMap, snapshot.baseCurrency, targetBaseCurrency) ?? 1;
  return {
    netWorth: Number(snapshot.netWorth) * rate,
    totalAssets: Number(snapshot.totalAssets) * rate,
    totalLiabilities: Number(snapshot.totalLiabilities) * rate,
  };
}

/**
 * Cache Components read of the default (last-90-day) normalized
 * history. Tagged both globally (`snapshots`, `net-worth`) and
 * per-user (`history:${userId}`) so cron snapshot + account mutations
 * can invalidate cleanly.
 */
export async function getNormalizedHistory(
  userId: string,
  targetBaseCurrency: string,
): Promise<NormalizedSnapshot[]> {
  "use cache";
  cacheTag("snapshots");
  cacheTag("net-worth");
  cacheTag(`history:${userId}`);
  cacheTag("accounts");
  cacheTag(`accounts:${userId}`);
  cacheTag("exchange-rates");
  cacheLife("hours");

  const [snapshotsRaw, accountsRaw, allRatesMap] = await Promise.all([
    querySnapshotRows(userId, recentHistoryStart()),
    prisma.account.findMany({
      where: { userId },
      select: { id: true, type: true },
    }),
    getAllExchangeRates(),
  ]);

  return normalizeSnapshots(snapshotsRaw, allRatesMap, targetBaseCurrency, accountsRaw);
}

/**
 * Full history fetch for pages that need the complete history.
 * Uses `"use cache"` only when no custom range is supplied; a custom
 * range short-circuits to a raw DB call so the cache key isn't
 * polluted by arbitrary window selections.
 */
export async function getFullNormalizedHistory(
  userId: string,
  targetBaseCurrency: string,
  options?: { from?: Date; to?: Date },
): Promise<NormalizedSnapshot[]> {
  if (options?.from || options?.to) {
    return fetchFullHistoryRange(userId, targetBaseCurrency, options);
  }
  return fetchFullHistoryCached(userId, targetBaseCurrency);
}

// Projections need one closing value per calendar year. "date" is a PostgreSQL
// DATE, so grouping it is independent of the server time zone. Keep every
// currency on the last day for normalizeSnapshots' usual same-day tie-break.
export function queryYearEndSnapshots(userId: string) {
  return prisma.$queryRaw<SnapshotRow[]>`
    SELECT s."id", s."date", s."createdAt", s."netWorth", s."totalAssets",
           s."totalLiabilities", s."baseCurrency", s."breakdown", s."label", s."note"
    FROM "NetWorthSnapshot" s
    WHERE s."userId" = ${userId}
      AND s."date" IN (
        SELECT MAX("date") FROM "NetWorthSnapshot"
        WHERE "userId" = ${userId}
        GROUP BY EXTRACT(YEAR FROM "date")
      )
    ORDER BY s."date", s."baseCurrency"
  `;
}

function querySnapshotRows(userId: string, from?: Date) {
  return prisma.netWorthSnapshot.findMany({
    where: { userId, ...(from ? { date: { gte: from } } : {}) },
    select: SNAPSHOT_SELECT,
    orderBy: [{ date: "asc" }, { baseCurrency: "asc" }],
  });
}

async function fetchFullHistoryCached(
  userId: string,
  targetBaseCurrency: string,
): Promise<NormalizedSnapshot[]> {
  "use cache";
  cacheTag("snapshots");
  cacheTag("net-worth");
  cacheTag(`history:${userId}`);
  cacheTag("accounts");
  cacheTag(`accounts:${userId}`);
  cacheTag("exchange-rates");
  cacheLife("hours");

  const [snapshotsRaw, accountsRaw, allRatesMap] = await Promise.all([
    querySnapshotRows(userId),
    prisma.account.findMany({
      where: { userId },
      select: { id: true, type: true },
    }),
    getAllExchangeRates(),
  ]);

  return normalizeSnapshots(snapshotsRaw, allRatesMap, targetBaseCurrency, accountsRaw);
}

async function fetchFullHistoryRange(
  userId: string,
  targetBaseCurrency: string,
  options: { from?: Date; to?: Date },
): Promise<NormalizedSnapshot[]> {
  const where: { userId: string; date?: { gte?: Date; lte?: Date } } = { userId };
  where.date = {};
  if (options.from) where.date.gte = options.from;
  if (options.to) where.date.lte = options.to;

  const [snapshotsRaw, accountsRaw, allRatesMap] = await Promise.all([
    prisma.netWorthSnapshot.findMany({
      where,
      select: SNAPSHOT_SELECT,
      orderBy: [{ date: "asc" }, { baseCurrency: "asc" }],
    }),
    prisma.account.findMany({
      where: { userId },
      select: { id: true, type: true },
    }),
    getAllExchangeRates(),
  ]);

  return normalizeSnapshots(snapshotsRaw, allRatesMap, targetBaseCurrency, accountsRaw);
}

/**
 * Compares the latest snapshot in an already-normalized history against the
 * live net worth. Deliberately *not* cached: `"use cache"` arguments become
 * part of the cache key, so passing the whole history in would serialize it on
 * every call and bust the entry whenever any snapshot changes. Callers that
 * already hold the history (the History page) should use this directly.
 */
export async function getSnapshotReconciliationWarningFromHistory(
  userId: string,
  targetBaseCurrency: string,
  normalizedSnapshots: NormalizedSnapshot[],
): Promise<SnapshotReconciliationWarning | null> {
  if (normalizedSnapshots.length === 0) return null;

  // Input is sorted ascending by date (see normalizeSnapshots), so the last
  // entry is the latest.
  const snapshotNetWorth = normalizedSnapshots[normalizedSnapshots.length - 1].netWorth;
  const { netWorth: currentNetWorth } = await getCachedNetWorthSummary(userId, targetBaseCurrency);

  const difference = currentNetWorth - snapshotNetWorth;
  const denominator = Math.max(Math.abs(snapshotNetWorth), 1);
  const differencePercent = Math.abs(difference) / denominator;

  if (differencePercent <= RECONCILIATION_DRIFT_THRESHOLD) return null;

  return {
    difference,
    differencePercent,
    baseCurrency: targetBaseCurrency,
  };
}

/**
 * Cached entry point for callers without a pre-computed history. Keeps only
 * low-cardinality arguments (`userId`, `targetBaseCurrency`) so the cache key
 * stays small; the comparison itself lives in the uncached helper above.
 */
export async function getSnapshotReconciliationWarning(
  userId: string,
  targetBaseCurrency: string,
): Promise<SnapshotReconciliationWarning | null> {
  "use cache";
  cacheTag("snapshots");
  cacheTag("net-worth");
  cacheTag(`history:${userId}`);
  cacheTag(`net-worth:${userId}`);
  cacheTag("accounts");
  cacheTag(`accounts:${userId}`);
  cacheTag("exchange-rates");
  cacheLife("minutes");

  const [latestSnapshotRows, accountsRaw, allRatesMap] = await Promise.all([
    fetchLatestSnapshotCandidates(userId, targetBaseCurrency),
    prisma.account.findMany({
      where: { userId },
      select: { id: true, type: true },
    }),
    getAllExchangeRates(),
  ]);
  if (latestSnapshotRows.length === 0) return null;

  // normalizeSnapshots applies the shared same-day tie-break, so this path
  // picks the same "latest" snapshot as a full history fill would.
  const normalized = normalizeSnapshots(
    latestSnapshotRows,
    allRatesMap,
    targetBaseCurrency,
    accountsRaw,
  );

  return getSnapshotReconciliationWarningFromHistory(userId, targetBaseCurrency, normalized);
}

/**
 * Latest-date snapshot rows that can win the `isBetterDuplicate` tie-break:
 * the newest row overall plus, when that row is stored in another currency,
 * the newest same-date row already in the target currency (which
 * normalizeSnapshots prefers because it needs no lossy conversion).
 */
async function fetchLatestSnapshotCandidates(
  userId: string,
  targetBaseCurrency: string,
): Promise<SnapshotRow[]> {
  const newest = await prisma.netWorthSnapshot.findFirst({
    where: { userId },
    select: SNAPSHOT_SELECT,
    // On an exact capture-time tie, ascending full-history reads keep the
    // last currency. The unique (userId, date, baseCurrency) key breaks ties.
    orderBy: [{ date: "desc" }, { createdAt: "desc" }, { baseCurrency: "desc" }],
  });
  if (!newest) return [];
  if (newest.baseCurrency === targetBaseCurrency) return [newest];

  const matching = await prisma.netWorthSnapshot.findFirst({
    where: { userId, date: newest.date, baseCurrency: targetBaseCurrency },
    select: SNAPSHOT_SELECT,
    orderBy: { createdAt: "desc" },
  });
  return matching ? [newest, matching] : [newest];
}

/**
 * Baseline for the dashboard hero: the latest snapshot revalued exactly like
 * the full history, so the hero agrees with the period changes and the charts.
 * On the LCP path, so it reads one or two rows and carries only the ids of the
 * snapshot's accounts. `netWorth` is null when the snapshot's currency has no
 * exchange rate.
 */
export async function getLatestSnapshotBaseline(userId: string, targetBaseCurrency: string) {
  "use cache";
  cacheTag("snapshots");
  cacheTag(`history:${userId}`);
  cacheTag("accounts");
  cacheTag(`accounts:${userId}`);
  cacheTag("exchange-rates");
  cacheLife("hours");

  const [rows, accountsRaw, allRatesMap] = await Promise.all([
    fetchLatestSnapshotCandidates(userId, targetBaseCurrency),
    prisma.account.findMany({
      where: { userId },
      select: { id: true, type: true },
    }),
    getAllExchangeRates(),
  ]);
  const [latest] = normalizeSnapshots(rows, allRatesMap, targetBaseCurrency, accountsRaw);
  if (!latest) return null;
  const row = rows.find(({ id }) => id === latest.id)!;
  const known = resolveRate(allRatesMap, row.baseCurrency, targetBaseCurrency) !== undefined;
  const { breakdown } = row;
  return {
    date: latest.date,
    createdAt: latest.createdAt,
    netWorth: known ? latest.netWorth : null,
    accountIds:
      breakdown && typeof breakdown === "object" && !Array.isArray(breakdown)
        ? Object.keys(breakdown)
        : null,
  };
}

// ---------------------------------------------------------------------------
// Phase 2: raw history with breakdown + account metadata
// ---------------------------------------------------------------------------

/**
 * One snapshot's worth of per-account values, all converted to the target
 * base currency using current exchange rates (v1 known drift).
 */
export interface SnapshotBreakdown {
  /** "YYYY-MM-DD" */
  date: string;
  /** accountId → value in baseCurrency */
  accountValues: Record<string, number>;
  /** ISO instant the snapshot was taken; missing → the cron run of its day. */
  takenAt?: string;
  /**
   * False for legacy rows that stored totals only. An empty breakdown is real
   * data (no active accounts). Missing → derived from `accountValues`.
   */
  hasBreakdown?: boolean;
}

/** Minimal account metadata needed for category/mover computations. */
export interface AccountMeta {
  id: string;
  name: string;
  category: string;
  type: "ASSET" | "LIABILITY";
}

export interface RawHistoryData {
  /** Sorted ascending by date, one entry per calendar day (deduped). */
  snapshots: SnapshotBreakdown[];
  /** All accounts belonging to the user (including inactive, to cover old snapshots). */
  accounts: AccountMeta[];
  /**
   * "YYYY-MM-DD" of every snapshot carrying at least one breakdown entry whose
   * account no longer exists, ascending. Those values stay in `accountValues`
   * (History keeps counting them through the stored aggregates), but every
   * consumer that walks `accounts` — the category and attribution charts —
   * necessarily drops them, so the UI can disclose the difference.
   */
  unattributedDates: string[];
  /** Deleted accounts whose type their snapshot entries still carry. */
  deletedAccounts?: Pick<AccountMeta, "id" | "type">[];
  /** See getUnpaidHoldingChanges. */
  unpaidHoldingChanges?: UnpaidHoldingChange[];
}

/** A holding changed by hand without recording which cash paid for it. */
export interface UnpaidHoldingChange {
  accountId: string;
  /** ISO instant of the entry. */
  changedAt: string;
}

function queryHistoryAccounts(userId: string) {
  return prisma.account.findMany({
    where: { userId },
    select: { id: true, name: true, category: true, type: true },
  });
}

/**
 * Analysis and goal projections need two views of the same history. Read
 * each breakdown once, but keep the conversion rules separate: a legacy row
 * can require aggregate fallback while still contributing account values.
 */
export async function getAnalysisHistory(
  userId: string,
  targetBaseCurrency: string,
  window: "full" | "recent" = "full",
) {
  const [rows, accounts, rates] = await Promise.all([
    querySnapshotRows(userId, window === "recent" ? recentHistoryStart() : undefined),
    queryHistoryAccounts(userId),
    getAllExchangeRates(),
  ]);
  const daily = dailySnapshots(rows, targetBaseCurrency);
  return {
    snapshots: normalizeDailySnapshots(daily, rates, targetBaseCurrency, accounts),
    rawHistory: rawHistoryFromRows(daily, rates, targetBaseCurrency, accounts),
  };
}

/**
 * Fetch raw NetWorthSnapshot breakdown data + account metadata for a user.
 * breakdown.value is in each account's own currency; this function converts
 * every entry to targetBaseCurrency using current exchange rates.
 *
 * NOTE (v1 drift): exchange rates used are today's rates, not historical rates
 * at the time each snapshot was taken. This is acceptable for v1 visualisation.
 */
export async function getRawHistoryWithBreakdown(
  userId: string,
  targetBaseCurrency: string,
  from?: Date,
): Promise<RawHistoryData> {
  const [snapshotsRaw, accountsRaw, allRatesMap] = await Promise.all([
    prisma.netWorthSnapshot.findMany({
      where: { userId, ...(from ? { date: { gte: from } } : {}) },
      select: { date: true, breakdown: true, baseCurrency: true, createdAt: true },
      orderBy: [{ date: "asc" }, { baseCurrency: "asc" }],
    }),
    queryHistoryAccounts(userId),
    getAllExchangeRates(),
  ]);

  return rawHistoryFromRows(
    dailySnapshots(snapshotsRaw, targetBaseCurrency),
    allRatesMap,
    targetBaseCurrency,
    accountsRaw,
  );
}

function rawHistoryFromRows(
  daily: DailySnapshot<BreakdownRow>[],
  allRatesMap: Map<string, number>,
  targetBaseCurrency: string,
  accountsRaw: AccountMeta[],
): RawHistoryData {
  const liveAccountIds = new Set(accountsRaw.map((a) => a.id));
  const unattributedDates: string[] = [];
  const deletedTypes = new Map<string, AccountMeta["type"]>();

  const snapshots: SnapshotBreakdown[] = daily.map(([date, { breakdown, createdAt }]) => {
    const accountValues: Record<string, number> = {};
    let hasDeletedAccount = false;
    const hasBreakdown = !!breakdown && typeof breakdown === "object" && !Array.isArray(breakdown);

    if (hasBreakdown) {
      const raw = breakdown as Record<
        string,
        { value?: unknown; currency?: unknown; type?: unknown }
      >;
      for (const [accountId, entry] of Object.entries(raw)) {
        const value = typeof entry?.value === "number" ? entry.value : Number(entry?.value ?? 0);
        const currency = typeof entry?.currency === "string" ? entry.currency : "USD";
        const rate = resolveRate(allRatesMap, currency, targetBaseCurrency) ?? 1;
        accountValues[accountId] = value * rate;
        if (!liveAccountIds.has(accountId)) {
          hasDeletedAccount = true;
          const type = entry && stampedType(entry);
          if (type) deletedTypes.set(accountId, type);
        }
      }
    }

    if (hasDeletedAccount) unattributedDates.push(date);

    return { date, accountValues, takenAt: createdAt.toISOString(), hasBreakdown };
  });

  const accounts: AccountMeta[] = accountsRaw.map((a) => ({
    id: a.id,
    name: a.name,
    category: a.category,
    type: a.type,
  }));

  const deletedAccounts = Array.from(deletedTypes, ([id, type]) => ({ id, type }));

  return { snapshots, accounts, unattributedDates, deletedAccounts };
}

/**
 * The instants at which the user changed what an account holds without recording
 * cash. The value they added or removed is the user's money, but only the
 * snapshots know how much it was; resolveContributions reads it there.
 */
export async function getUnpaidHoldingChanges(userId: string): Promise<UnpaidHoldingChange[]> {
  const rows = await prisma.unpaidHoldingChange.findMany({
    where: { account: { userId } },
    select: { accountId: true, createdAt: true },
  });
  return rows.map(({ accountId, createdAt }) => ({
    accountId,
    changedAt: createdAt.toISOString(),
  }));
}

/**
 * The same instants for a holding from a backup made before they were stored,
 * read from its transactions. The migration that added the table did this for
 * existing data; keep the two in step.
 */
export function unpaidChangesOfHolding(holding: {
  assetType: string;
  createdAt?: string;
  transactions?: {
    type: string;
    note?: string | null;
    createdAt?: string;
    cashDebit?: unknown;
    materializedAt?: string | null;
    recurringId?: string | null;
  }[];
}): Date[] {
  const added = holding.createdAt ? new Date(holding.createdAt) : new Date();
  return (holding.transactions ?? []).flatMap((t) => {
    if (t.cashDebit != null || t.materializedAt || t.recurringId) return [];
    // Expired options settled into cash before the sweep recorded it in cashDebit.
    if (t.type === "SELL" && t.note === "Expired" && holding.assetType === "OPTION") return [];
    const entered = t.createdAt ? new Date(t.createdAt) : new Date();
    // A purchase dated back to its real day still arrived when it was added.
    return added > entered ? [entered, added] : [entered];
  });
}

/** Net cash contribution for a single account in one calendar month. */
export interface AccountMonthlyContribution {
  accountId: string;
  /** "YYYY-MM" */
  monthKey: string;
  /** Net-worth impact in baseCurrency (liability balance changes are inverted). */
  contributions: number;
  /** ISO instant the balance changed. Missing on monthly totals. */
  changedAt?: string;
}

/**
 * Every cash row that moved the user's own money, one entry per row with the
 * instant the balance changed: deposits, withdrawals, and balance edits on cash
 * and debt accounts. An edit elsewhere (a home, a car) is a revaluation, so it
 * stays market performance.
 */
export async function getAccountCashFlowRows(
  userId: string,
  baseCurrency: string,
): Promise<AccountMonthlyContribution[]> {
  "use cache";
  // Batch postings invalidate accounts even if this user's snapshot is delayed.
  cacheTag("accounts");
  cacheTag(`accounts:${userId}`);
  cacheTag(`history:${userId}`);
  cacheTag("exchange-rates");
  cacheLife("hours");

  const [accounts, allRatesMap, firstSnapshot, firstSeenRows] = await Promise.all([
    prisma.account.findMany({
      where: { userId },
      select: { id: true, currency: true, type: true, category: true },
    }),
    getAllExchangeRates(),
    prisma.netWorthSnapshot.findFirst({
      where: { userId },
      orderBy: { date: "asc" },
      select: { date: true, createdAt: true },
    }),
    // The earliest snapshot whose breakdown contains each account. Keys only —
    // the breakdown JSON itself never leaves the database.
    prisma.$queryRaw<{ accountId: string; date: Date; createdAt: Date }[]>`
      SELECT DISTINCT ON (k) k AS "accountId", s."date", s."createdAt"
      FROM "NetWorthSnapshot" s
      CROSS JOIN LATERAL jsonb_object_keys(
        CASE WHEN jsonb_typeof(s."breakdown") = 'object' THEN s."breakdown" ELSE '{}'::jsonb END
      ) AS k
      WHERE s."userId" = ${userId}
      ORDER BY k, s."date" ASC, s."createdAt" ASC
    `,
  ]);

  // Per-account baseline (#509 generalized): an account added after the first
  // breakdown starts at its own first snapshot, whose value
  // resolveContributions counts as a contribution — so its flows
  // before that snapshot are already inside it and must not count twice.
  // Accounts in the earliest breakdown, or in none yet, keep the first snapshot.
  const firstBreakdownAt = Math.min(...firstSeenRows.map((r) => r.date.getTime()));
  const firstSeen = new Map(
    firstSeenRows.filter((r) => r.date.getTime() > firstBreakdownAt).map((r) => [r.accountId, r]),
  );

  const accountMetaMap = new Map(accounts.map((account) => [account.id, account]));

  // #509 — floor the transaction scan to the user's earliest snapshot instant,
  // exclusive. The first analysis bucket uses its own first snapshot as the
  // start baseline (see aggregateMonthlyChange), so any cash already present in
  // that snapshot — e.g. a same-month opening deposit — is baked into the
  // baseline. Counting such a pre-snapshot flow as a contribution double-counts
  // it: the first bucket then reports contributions ≈ the deposit and a phantom
  // marketPerformance ≈ −deposit that buildCumulativeGrowth carries across the
  // whole range. Flooring at the first snapshot's createdAt with a strict `gt`
  // aligns the contribution window with that baseline, so only flows that
  // occurred AFTER the starting snapshot are attributed to the first bucket.
  // (Months before the first snapshot are unreachable by the analysis UI, so
  // this also preserves PE29's scan-narrowing intent.) Manual rows retain the
  // effective-date boundary (occurrenceDate ?? createdAt) from #509/#551.
  // Recurring rows instead use their durable materializedAt posting instant
  // because occurrenceDate is a business-day bucket that can be later than the
  // wall-clock snapshot; bucketing below still uses occurrenceDate.
  const floor = firstSnapshot ? (firstSnapshot.createdAt ?? firstSnapshot.date) : null;

  const transactions = await prisma.cashTransaction.findMany({
    where: {
      accountId: { in: accounts.map((a) => a.id) },
      type: { in: ["DEPOSIT", "WITHDRAWAL", "EDIT"] },
      ...(floor
        ? {
            OR: [
              // Exact generated rows can be narrowed in SQL. Durable
              // provenance survives ON DELETE SET NULL.
              {
                materializedAtEstimated: false,
                materializedAt: { gt: floor },
              },
              // Estimated legacy rows need application-level handling because
              // their exact posting instant was never stored.
              {
                materializedAtEstimated: true,
                materializedAt: { not: null },
              },
              // Compatibility for a stale/pre-migration row. A deployed
              // migration backfills all still-linked rows into the branch
              // above; keeping this branch makes partial restores safe.
              { materializedAt: null, recurringId: { not: null } },
              // Manual/backdated flows preserve the #509/#551 effective-date
              // boundary.
              { materializedAt: null, recurringId: null, occurrenceDate: { gt: floor } },
              {
                materializedAt: null,
                recurringId: null,
                occurrenceDate: null,
                createdAt: { gt: floor },
              },
            ],
          }
        : {}),
    },
    select: {
      amount: true,
      type: true,
      createdAt: true,
      occurrenceDate: true,
      recurringId: true,
      materializedAt: true,
      materializedAtEstimated: true,
      accountId: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const rows: AccountMonthlyContribution[] = [];

  for (const tx of transactions) {
    const account = accountMetaMap.get(tx.accountId);
    if (
      tx.type === "EDIT" &&
      account?.type !== "LIABILITY" &&
      !CASH_CATEGORIES.has(account?.category ?? "")
    ) {
      continue;
    }

    // materializedAt is both the durable generated-row marker and, for new
    // rows, the exact balance-change instant. It remains populated when rule
    // deletion nulls recurringId.
    //
    // Linked rows predating the migration carry an explicitly estimated
    // timestamp. When the estimate differs from occurrenceDate, it came from
    // the later rule-creation bound and can still prove an immediate backfill
    // happened after the baseline. Otherwise the exact failed-run/catch-up
    // instant is irretrievable, so retain the like-for-like business-day
    // fallback rather than pretending the estimate is exact.
    const isGenerated = tx.materializedAt !== null || tx.recurringId !== null;
    const hasUsefulPostingBound =
      tx.materializedAt !== null &&
      (!tx.materializedAtEstimated ||
        tx.occurrenceDate === null ||
        tx.materializedAt.getTime() !== tx.occurrenceDate.getTime());
    if (firstSnapshot) {
      const baseline = firstSeen.get(tx.accountId) ?? firstSnapshot;
      const effectiveAt = (tx.occurrenceDate ?? tx.createdAt).getTime();
      // Manual rows: the SQL floor above, re-applied per account.
      const isAfterBaseline = !isGenerated
        ? effectiveAt > baseline.createdAt.getTime()
        : hasUsefulPostingBound
          ? tx.materializedAt!.getTime() > baseline.createdAt.getTime()
          : effectiveAt > baseline.date.getTime();
      if (!isAfterBaseline) continue;
    }

    // Bucket by when the cash flow actually happened (occurrenceDate), falling
    // back to createdAt for legacy rows that never recorded one (#498).
    const monthKey = (tx.occurrenceDate ?? tx.createdAt).toISOString().slice(0, 7);
    const currency = account?.currency ?? "USD";
    const rate = resolveRate(allRatesMap, currency, baseCurrency) ?? 1;
    const amount = Number(tx.amount) * rate;
    // An EDIT row stores the signed difference itself.
    const balanceDelta = tx.type === "WITHDRAWAL" ? -amount : amount;
    const signed = account?.type === "LIABILITY" ? -balanceDelta : balanceDelta;
    // Without an exact posting instant a generated row belongs to its business
    // day: use that day's start (Taipei), before the snapshot that includes it.
    const changedAt = hasUsefulPostingBound
      ? tx.materializedAt!
      : isGenerated && tx.occurrenceDate
        ? new Date(tx.occurrenceDate.getTime() - 8 * 60 * 60 * 1000)
        : tx.createdAt;
    rows.push({
      accountId: tx.accountId,
      monthKey,
      contributions: signed,
      changedAt: changedAt.toISOString(),
    });
  }

  return rows;
}

/**
 * getAccountCashFlowRows summed to one entry per (accountId, month) pair that
 * has any cash activity.
 */
export async function getAccountMonthlyCashFlow(
  userId: string,
  baseCurrency: string,
): Promise<AccountMonthlyContribution[]> {
  const byKey = new Map<string, number>();
  for (const row of await getAccountCashFlowRows(userId, baseCurrency)) {
    const key = `${row.accountId}::${row.monthKey}`;
    byKey.set(key, (byKey.get(key) ?? 0) + row.contributions);
  }

  return Array.from(byKey.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, contributions]) => {
      const sep = key.indexOf("::");
      const accountId = key.slice(0, sep);
      const monthKey = key.slice(sep + 2);
      return { accountId, monthKey, contributions };
    });
}

/**
 * Aggregate CashTransaction records into per-month net contribution amounts,
 * converted to baseCurrency at current rates (v1 drift).
 *
 * Balance edits count on cash and debt accounts; elsewhere they are
 * revaluations (see getAccountCashFlowRows).
 */
export async function getMonthlyCashFlow(
  userId: string,
  baseCurrency: string,
): Promise<MonthlyContribution[]> {
  // Thin reduction over getAccountMonthlyCashFlow (cached row read below it),
  // so callers needing both views share a single query fill instead of running
  // the identical accounts + cashTransaction scan twice.
  const perAccount = await getAccountMonthlyCashFlow(userId, baseCurrency);

  const byMonth = new Map<string, number>();
  for (const entry of perAccount) {
    byMonth.set(entry.monthKey, (byMonth.get(entry.monthKey) ?? 0) + entry.contributions);
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([monthKey, contributions]) => ({ monthKey, contributions }));
}

/**
 * True when any of the user's snapshots was recorded under a different base
 * currency than the current one — meaning the history view converts those
 * rows at TODAY's rate, not the rate of their day. Drives a disclosure note.
 */
export async function hasForeignCurrencySnapshots(
  userId: string,
  targetBaseCurrency: string,
): Promise<boolean> {
  "use cache";
  cacheTag("snapshots");
  cacheTag(`history:${userId}`);
  cacheLife("minutes");

  // `baseCurrency != ?` is not seekable: a btree on (userId, baseCurrency) can
  // only seek the userId prefix, so Postgres would walk every snapshot the user
  // owns to prove the common negative. Since entries are sorted by baseCurrency
  // within a userId, the same answer falls out of two O(1) index seeks — if the
  // smallest and the largest baseCurrency both equal the target, everything
  // between them does too. Keep this shape; the obvious `not:` filter is slower.
  const [lowest, highest] = await Promise.all([
    prisma.netWorthSnapshot.findFirst({
      where: { userId },
      select: { baseCurrency: true },
      orderBy: { baseCurrency: "asc" },
    }),
    prisma.netWorthSnapshot.findFirst({
      where: { userId },
      select: { baseCurrency: true },
      orderBy: { baseCurrency: "desc" },
    }),
  ]);

  if (!lowest || !highest) return false;
  return lowest.baseCurrency !== targetBaseCurrency || highest.baseCurrency !== targetBaseCurrency;
}
