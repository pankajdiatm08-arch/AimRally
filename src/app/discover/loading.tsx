import { SkeletonCardGrid, SkeletonHeader, Skeleton, LoadingAnnouncement } from "@/components/common/Skeleton";

/**
 * Was a centred spinner. Discovery is a filter bar over a three-column card
 * grid, so a spinner meant the whole grid assembled itself after the fact —
 * a self-inflicted layout shift on the busiest route in the product.
 */
export default function DiscoverLoading() {
  return (
    <div className="space-y-6 py-6">
      <LoadingAnnouncement label="Loading classes" />
      <SkeletonHeader wide />
      {/* The filter row holds its height too, or the grid jumps up when it lands. */}
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-9 w-24 rounded-xl" />)}
      </div>
      <SkeletonCardGrid count={6} />
    </div>
  );
}
