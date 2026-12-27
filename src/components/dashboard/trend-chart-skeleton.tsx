import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export function TrendChartSkeleton() {
  return (
    <Card className="pb-0">
      <CardHeader className="pb-2">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-5 w-24" />
        <Skeleton className="mt-2.5 h-6 w-full sm:hidden" />
      </CardHeader>
      <CardContent>
        <Skeleton className="h-[240px] lg:h-[340px]" />
      </CardContent>
      <Skeleton className="mx-(--inset) my-3 h-6 w-32" />
    </Card>
  );
}
