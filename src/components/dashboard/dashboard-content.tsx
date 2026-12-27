import { UpcomingEvents } from "@/components/stocks/upcoming-events";
import { headers } from "next/headers";
import { isMobileUserAgent } from "@/lib/mobile-hub-route";
import { DeferredDashboardSection } from "./deferred-dashboard-section";
import { Suspense, cache } from "react";
import { getMarketFreshness } from "@/lib/services/market-freshness";
import { LargeTitleHeading } from "@/components/layout/large-title-heading";
import { NetWorthCard } from "@/components/dashboard/net-worth-card";
import { AllocationCard, CurrencyExposureCard } from "@/components/dashboard/allocation-card";
import { TrendChartSkeleton } from "@/components/dashboard/trend-chart-skeleton";
import { computeConcentration } from "@/lib/services/analysis-service";
import { ACCOUNT_CHANGE_DAYS, accountChanges } from "./account-changes";
import { AccountsSummary } from "@/components/dashboard/accounts-summary";
import { DashboardActions } from "@/components/dashboard/dashboard-actions";
import {
  getCachedNetWorthSummary,
  fetchUserAccountsWithHoldings,
  heroBaseline,
} from "@/lib/services/net-worth-service";
import { getAllExchangeRates, resolveRate } from "@/lib/services/exchange-rate-service";
import { getOrCreateSettings } from "@/lib/services/settings-service";
import {
  getAccountValuesBefore,
  getFullNormalizedHistory,
  getLatestSnapshotBaseline,
} from "@/lib/services/history-service";
import { computeGoalsWithProgress } from "@/lib/services/goal-service";
import { DashboardSummary, SummarySlot } from "./dashboard-summary";
import { PeriodChangesCard } from "./period-changes-card";
import { periodChanges } from "./period-changes";
import { dashboardHistory } from "./dashboard-history";
import { TrendChartSection } from "@/components/dashboard/trend-chart-section";
import { GoalsMilestoneCard } from "@/components/dashboard/goals-milestone-card";
import { ProjectionEntryCard } from "@/components/dashboard/projection-entry-card";
import { WatchlistCard } from "@/components/dashboard/watchlist-card";
import {
  NetWorthSkeleton,
  GoalsCardSkeleton,
  ChangesCardSkeleton,
  AccountsSkeleton,
  ShareCardSkeleton,
  WatchlistCardSkeleton,
} from "@/components/dashboard/dashboard-skeleton";
import { ConcentrationCard } from "./concentration-card";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardOnboarding } from "./dashboard-onboarding";
import { getCachedTrackedStocks } from "@/lib/services/stock-watch-service";
import { countActiveAccounts } from "@/lib/services/account-service";
import type { GoalWithProgress } from "@/lib/types";

/** Shared by the hero, the period changes and the actions bar within one render. */
const fetchPreviousSnapshot = cache(getLatestSnapshotBaseline);

/* ---------- Streaming section components ---------- */

/**
 * Actions bar — fetches lightweight metadata (latest price + snapshots).
 * Streams independently from the heavier net-worth computation.
 */
async function DashboardActionsSection({
  userId,
  baseCurrency,
}: {
  userId: string;
  baseCurrency: string;
}) {
  const [previousSnapshot, freshness] = await Promise.all([
    fetchPreviousSnapshot(userId, baseCurrency),
    getMarketFreshness(userId, baseCurrency),
  ]);

  return <DashboardActions {...freshness} lastSnapshotDate={previousSnapshot?.createdAt ?? null} />;
}

/**
 * Net worth card — the LCP element on the dashboard.
 * Fetches the cached summary and recent snapshots for the delta display.
 */
async function NetWorthSection({
  userId,
  baseCurrency,
  secondaryCurrency,
}: {
  userId: string;
  baseCurrency: string;
  secondaryCurrency?: string | null;
}) {
  const [summary, previousSnapshot] = await Promise.all([
    getCachedNetWorthSummary(userId, baseCurrency),
    fetchPreviousSnapshot(userId, baseCurrency),
  ]);

  if (summary.accounts.length === 0) return null;

  const secondaryRate = secondaryCurrency
    ? resolveRate(await getAllExchangeRates(), baseCurrency, secondaryCurrency)
    : undefined;

  const baseline = heroBaseline(previousSnapshot, summary.accounts);

  return (
    <NetWorthCard
      summary={summary}
      previousNetWorth={baseline?.netWorth}
      snapshotValue={previousSnapshot?.netWorth ?? undefined}
      snapshotCreatedAt={previousSnapshot?.createdAt}
      previousSnapshotDate={baseline?.date}
      secondaryCurrency={secondaryCurrency}
      secondaryRate={secondaryRate}
    />
  );
}

/**
 * Asset composition by category. Shares the cached summary (data-cache dedup).
 */
async function AllocationSection({
  userId,
  baseCurrency,
}: {
  userId: string;
  baseCurrency: string;
}) {
  const summary = await getCachedNetWorthSummary(userId, baseCurrency);
  if (summary.accounts.length === 0) return null;

  return <AllocationCard summary={summary} />;
}

/**
 * Value split by currency. Shares the cached summary (data-cache dedup).
 */
async function CurrencySection({ userId, baseCurrency }: { userId: string; baseCurrency: string }) {
  const summary = await getCachedNetWorthSummary(userId, baseCurrency);
  if (summary.accounts.length === 0) return null;

  return <CurrencyExposureCard summary={summary} />;
}

/**
 * Goals milestone card — shows the next active goal ranked by deadline, then progress.
 * Streams independently, with a projection entry for users without goals.
 */
async function GoalsMilestoneSection({
  userId,
  baseCurrency,
}: {
  userId: string;
  baseCurrency: string;
}) {
  const goalsWithProgress = await computeGoalsWithProgress(userId, baseCurrency);
  // No goals: the planning rail would otherwise be empty and Projections (a
  // sub-tab of /goals) would have no dashboard scent. Surface a projection entry
  // instead so the feature stays discoverable for goal-less users.
  if (goalsWithProgress.length === 0) return <ProjectionEntryCard />;

  // Prefer soonest deadline; fall back to highest progress
  const active = goalsWithProgress.filter((g) => !g.isCompleted);
  const withDeadline = active
    .filter((g) => g.goal.targetDate)
    .sort(
      (a, b) => new Date(a.goal.targetDate!).getTime() - new Date(b.goal.targetDate!).getTime(),
    );
  const byProgress = active
    .filter((g) => !g.goal.targetDate)
    .sort((a, b) => b.progressPercent - a.progressPercent);
  const featured: GoalWithProgress | null =
    withDeadline[0] ?? byProgress[0] ?? goalsWithProgress[0] ?? null;

  return (
    <GoalsMilestoneCard
      featured={featured}
      totalGoals={goalsWithProgress.length}
      baseCurrency={baseCurrency}
    />
  );
}

/**
 * Trend chart — streams behind its Suspense boundary so the
 * dashboard shell never waits on snapshot history. Uses the same full-history
 * fetcher as the History tab: both render the same TrendChart behind one shared
 * range key. Project only after normalization so historical FX, annotations
 * and every range stay in sync with the History page.
 */
async function TrendSection({ userId, baseCurrency }: { userId: string; baseCurrency: string }) {
  const [history, summary, t] = await Promise.all([
    getFullNormalizedHistory(userId, baseCurrency),
    getCachedNetWorthSummary(userId, baseCurrency),
    getTranslations("dashboard"),
  ]);

  const snapshots = dashboardHistory(history, new Date());
  // Same live balance the hero and period changes use.
  const live = {
    netWorth: summary.netWorth,
    totalAssets: summary.totalAssets,
    totalLiabilities: summary.totalLiabilities,
  };
  return (
    <TrendChartSection
      baseCurrency={baseCurrency}
      snapshots={snapshots}
      live={live}
      footer={
        // The daily activity calendar lives on the History page.
        <Link
          href="/history"
          className="flex min-h-11 items-center justify-between gap-2 rounded-sm text-[13px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary md:ml-auto md:min-h-8 md:w-fit"
        >
          {t("viewFullHistory")}
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      }
    />
  );
}

async function ChangesSection({ userId, baseCurrency }: { userId: string; baseCurrency: string }) {
  const [history, summary, latest] = await Promise.all([
    getFullNormalizedHistory(userId, baseCurrency),
    getCachedNetWorthSummary(userId, baseCurrency),
    fetchPreviousSnapshot(userId, baseCurrency),
  ]);
  const hero = heroBaseline(latest, summary.accounts);
  return (
    <PeriodChangesCard
      rows={periodChanges(history, summary.netWorth, new Date(), hero)}
      baseCurrency={baseCurrency}
    />
  );
}

async function WatchlistSection({ userId }: { userId: string }) {
  const stocks = await getCachedTrackedStocks(userId);

  return <WatchlistCard stocks={stocks} />;
}

/** Every account with its change and share, closed by the net worth they add up to. */
async function AccountsSection({ userId, baseCurrency }: { userId: string; baseCurrency: string }) {
  const [summary, baseline] = await Promise.all([
    getCachedNetWorthSummary(userId, baseCurrency),
    getAccountValuesBefore(userId, baseCurrency, ACCOUNT_CHANGE_DAYS),
  ]);
  if (summary.accounts.length === 0) return null;

  return <AccountsSummary summary={summary} changes={accountChanges(summary.accounts, baseline)} />;
}

/** Cash-only users have no positions, so nothing renders. */
async function ConcentrationSection({
  userId,
  baseCurrency,
}: {
  userId: string;
  baseCurrency: string;
}) {
  const concentration = computeConcentration(await getCachedNetWorthSummary(userId, baseCurrency));
  return concentration.top.length > 0 ? <ConcentrationCard {...concentration} /> : null;
}

/* ---------- Orchestrator ---------- */

export async function DashboardContent({ userId, title }: { userId: string; title: string }) {
  // Settings are data-cached (30s TTL) — resolves near-instantly on cache hit
  const settingsP = getOrCreateSettings(userId);

  // Pre-warm React caches for the inner sections
  void fetchUserAccountsWithHoldings(userId);
  void getAllExchangeRates();

  // First paint waits only on settings + the account count — everything else
  // (including the snapshot history, now inside TrendSection) streams behind
  // its own Suspense boundary.
  const [settings, accountCount, requestHeaders] = await Promise.all([
    settingsP,
    // Fast check: does this user have any active accounts?
    countActiveAccounts(userId),
    headers(),
  ]);
  const mobile = isMobileUserAgent(requestHeaders.get("user-agent"));
  const baseCurrency = settings.baseCurrency;

  const heading = <LargeTitleHeading>{title}</LargeTitleHeading>;
  if (accountCount === 0) {
    return (
      <>
        {heading}
        <DashboardOnboarding />
        <UpcomingEvents dashboard />
      </>
    );
  }

  return (
    <DashboardSummary
      panels={{
        changes: (
          <Suspense fallback={<ChangesCardSkeleton />}>
            <ChangesSection userId={userId} baseCurrency={baseCurrency} />
          </Suspense>
        ),
        goals: (
          <Suspense fallback={<GoalsCardSkeleton />}>
            <GoalsMilestoneSection userId={userId} baseCurrency={baseCurrency} />
          </Suspense>
        ),
        currency: (
          <Suspense fallback={<ShareCardSkeleton />}>
            <CurrencySection userId={userId} baseCurrency={baseCurrency} />
          </Suspense>
        ),
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {heading}
        <Suspense fallback={<Skeleton className="h-5 w-28" />}>
          <DashboardActionsSection userId={userId} baseCurrency={baseCurrency} />
        </Suspense>
      </div>

      {/* The totals and what they add up to, beside the trend that led there. */}
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-12 lg:gap-x-10 xl:gap-x-14">
        <div className="flex min-w-0 flex-col gap-7 lg:col-span-4">
          <Suspense fallback={<NetWorthSkeleton />}>
            <NetWorthSection
              userId={userId}
              baseCurrency={baseCurrency}
              secondaryCurrency={settings.secondaryCurrency}
            />
          </Suspense>
          <div data-testid="dashboard-highlight" className="hidden min-w-0 lg:block">
            <SummarySlot position="changes" />
          </div>
        </div>
        <div className="min-w-0 lg:col-span-8">
          <Suspense fallback={<TrendChartSkeleton />}>
            <DeferredDashboardSection mobile={mobile} stage="trend">
              <TrendSection userId={userId} baseCurrency={baseCurrency} />
            </DeferredDashboardSection>
          </Suspense>
        </div>
      </div>

      <DeferredDashboardSection mobile={mobile} stage="accounts">
        <div data-testid="dashboard-accounts">
          <Suspense fallback={<AccountsSkeleton />}>
            <AccountsSection userId={userId} baseCurrency={baseCurrency} />
          </Suspense>
        </div>
      </DeferredDashboardSection>

      <DeferredDashboardSection mobile={mobile} stage="portfolio">
        <div
          data-testid="portfolio-overview-row"
          className="grid grid-cols-1 items-start gap-7 md:grid-cols-2 lg:grid-cols-3 lg:gap-x-10 xl:gap-x-14"
        >
          <Suspense fallback={<ShareCardSkeleton />}>
            <ConcentrationSection userId={userId} baseCurrency={baseCurrency} />
          </Suspense>
          <div className="flex min-w-0 flex-col gap-7">
            <Suspense fallback={<ShareCardSkeleton />}>
              <AllocationSection userId={userId} baseCurrency={baseCurrency} />
            </Suspense>
            <SummarySlot position="currency" />
          </div>
          <div className="flex min-w-0 flex-col gap-7">
            <SummarySlot position="goals" />
            <Suspense fallback={<WatchlistCardSkeleton />}>
              <WatchlistSection userId={userId} />
            </Suspense>
          </div>
        </div>
        <UpcomingEvents dashboard />
      </DeferredDashboardSection>
    </DashboardSummary>
  );
}
