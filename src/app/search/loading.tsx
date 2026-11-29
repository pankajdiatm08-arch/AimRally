import { SkeletonCardGrid, Skeleton, LoadingAnnouncement } from "@/components/common/Skeleton";

/**
 * Search is the route where a shift is most costly: the query box must stay
 * exactly where it is, because somebody is often still typing when the
 * previous result set resolves. The box and the filter row are reserved at
 * full height for that reason.
 */
export default function SearchLoading() {
  return (
    <div className="space-y-6 py-6">
      <LoadingAnnouncement label="Searching" />
      <Skeleton className="h-4 w-20" />
      <Skeleton className="h-12 w-full rounded-xl" />
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-9 w-28 rounded-xl" />)}
      </div>
      <Skeleton className="h-4 w-40" />
      <SkeletonCardGrid count={6} />
    </div>
  );
}
