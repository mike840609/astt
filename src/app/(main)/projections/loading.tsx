import { Skeleton } from "@/components/ui/skeleton";
import { ProjectionSkeleton } from "@/components/projections/projection-skeleton";

/** Route skeleton for /projections. */
export default function ProjectionsLoading() {
  return (
    <div className="space-y-4 md:space-y-8">
      {/* Title — matches LargeTitleHeading (text-4xl md:text-3xl) */}
      <Skeleton className="h-10 w-44 rounded-lg md:h-9" />

      <ProjectionSkeleton />
    </div>
  );
}
