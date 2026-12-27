import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { TrendChartSkeleton } from "@/components/dashboard/trend-chart-skeleton";

/** A titled list of label and share rows. */
export function ShareCardSkeleton() {
  return (
    <Card className="gap-2">
      <CardHeader>
        <Skeleton className="h-5 w-24" />
      </CardHeader>
      <CardContent>
        {Array.from({ length: 4 }, (_, i) => (
          <div
            key={i}
            className="flex min-h-10 items-center justify-between border-b border-border last:border-b-0"
          >
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3.5 w-10" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Shared by the route skeleton and the streaming fallback. */
export function NetWorthSkeleton() {
  return (
    <Card className="gap-0 border-t-0! py-0 classic:px-5 classic:py-4">
      {[0, 1].map((i) => (
        <div key={i} className="flex items-center justify-between py-2 md:py-2.5">
          <Skeleton className="h-4.5 w-16" />
          <Skeleton className="h-4.5 w-20" />
        </div>
      ))}
      <div className="flex items-end justify-between border-t border-rule border-b-[3px] [border-bottom-style:double] pt-3 pb-2.5">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-10 w-40 max-w-1/2 xl:h-11" />
      </div>
      <Skeleton className="mt-2.5 h-5 w-full" />
    </Card>
  );
}

/** Planning rail card — GoalsMilestoneCard / ProjectionEntryCard shape:
 *  header (icon + title + view-all) over a goal name, progress bar, and bounds. */
export function GoalsCardSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="h-4 w-4 rounded-sm shrink-0" />
            <Skeleton className="h-5 w-24" />
          </div>
          <Skeleton className="h-4 w-14" />
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-2">
        <Skeleton className="h-4 w-32 max-w-full" />
        <Skeleton className="h-2 w-full rounded-full" />
        <div className="flex items-center justify-between">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-16" />
        </div>
      </CardContent>
    </Card>
  );
}

/** Watchlist rail card — header + three quote rows (symbol/name + change pill). */
export function WatchlistCardSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="h-4 w-4 rounded-sm shrink-0" />
            <Skeleton className="h-5 w-24" />
          </div>
          <Skeleton className="h-4 w-14" />
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {[...Array(3)].map((_, i) => (
          <div
            key={i}
            className="flex items-center justify-between gap-3 border-t border-border/50 py-2.5 first:border-t-0 first:pt-0 last:pb-0"
          >
            <div className="min-w-0 space-y-1.5">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3 w-28 max-w-full" />
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="h-3 w-12" />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function AccountsSkeleton() {
  return (
    <Card className="gap-1 pt-3 pb-0 classic:pb-4">
      <CardHeader>
        <Skeleton className="h-5 w-28" />
      </CardHeader>
      <CardContent>
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            className="flex h-14 items-center justify-between border-b border-border md:h-12"
          >
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function ChangesCardSkeleton() {
  return (
    <Card className="gap-2">
      <CardHeader>
        <Skeleton className="h-5 w-32" />
      </CardHeader>
      <CardContent className="grid flex-1 grid-rows-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex min-h-8 items-center justify-between">
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-4 md:space-y-8">
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-10 w-36 rounded-lg md:h-9" />
        <Skeleton className="h-5 w-28" />
      </div>

      <div className="grid grid-cols-1 gap-7 lg:grid-cols-12 lg:gap-x-10 xl:gap-x-14">
        <div className="flex min-w-0 flex-col gap-7 lg:col-span-4">
          <NetWorthSkeleton />
          <div className="hidden lg:block">
            <ChangesCardSkeleton />
          </div>
        </div>
        <div className="min-w-0 lg:col-span-8">
          <TrendChartSkeleton />
        </div>
      </div>
      <AccountsSkeleton />
      <div className="grid grid-cols-1 items-start gap-7 md:grid-cols-2 lg:grid-cols-3 lg:gap-x-10 xl:gap-x-14">
        <ShareCardSkeleton />
        <div className="flex min-w-0 flex-col gap-7">
          <ShareCardSkeleton />
          <ShareCardSkeleton />
        </div>
        <div className="flex min-w-0 flex-col gap-7">
          <GoalsCardSkeleton />
          <WatchlistCardSkeleton />
        </div>
      </div>
    </div>
  );
}
