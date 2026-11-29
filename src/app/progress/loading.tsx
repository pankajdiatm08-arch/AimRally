import { SkeletonHeader, SkeletonRows, Skeleton, LoadingAnnouncement } from "@/components/common/Skeleton";

/**
 * The learner dashboard. It reads progress, suggestions, certificates,
 * referrals and action items in one pass, so it is one of the slowest
 * authenticated pages and the one where a spinner was least defensible.
 */
export default function ProgressLoading() {
  return (
    <div className="space-y-8 py-6">
      <LoadingAnnouncement label="Loading your learning" />
      <SkeletonHeader />
      {/* The summary tiles, at the height they actually occupy. */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}
      </div>
      <div className="space-y-3">
        <Skeleton className="h-6 w-40" />
        <SkeletonRows count={3} height="h-28" />
      </div>
    </div>
  );
}
