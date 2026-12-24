import { Skeleton } from "@/components/ui/skeleton";

// The account type is unknown until the data arrives, so this draws only what
// every account page has: header, headline value and two cards, no holdings table.
export default function AccountDetailLoading() {
  return (
    <div className="md:flex md:gap-6 md:items-start">
      {/* Nav panel — desktop only, mirrors AccountsNavPanel (w-44 xl:w-52) */}
      <aside className="hidden lg:flex flex-col w-44 xl:w-52 shrink-0 gap-2 pt-0.5">
        <Skeleton className="h-3 w-16 mx-2 mb-1" />
        {[...Array(5)].map((_, i) => (
          <Skeleton key={i} className="h-8 w-full rounded-lg" />
        ))}
        <Skeleton className="h-3 w-20 mx-2 mt-3 mb-1" />
        {[...Array(2)].map((_, i) => (
          <Skeleton key={`l-${i}`} className="h-8 w-full rounded-lg" />
        ))}
      </aside>

      <div className="flex-1 min-w-0 space-y-6">
        <Skeleton className="h-5 w-24" />

        {/* Account name, type and category */}
        <div className="space-y-1.5">
          <Skeleton className="h-9 w-48 rounded-lg" />
          <Skeleton className="h-5 w-32" />
        </div>

        {/* Headline value and its label */}
        <div className="space-y-2">
          <Skeleton className="h-10 w-52 rounded-lg" />
          <Skeleton className="h-5 w-40" />
        </div>

        {[...Array(2)].map((_, i) => (
          <div key={i} className="rounded-xl border border-border/50 bg-card p-4 space-y-4">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-14 w-full rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}
