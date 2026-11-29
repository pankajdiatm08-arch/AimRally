import { Skeleton, SkeletonRows, LoadingAnnouncement } from "@/components/common/Skeleton";

/**
 * The heaviest admin screen: 173 flags, 17 tracks and a resolver pass for
 * every key, in one request. Measured in a browser it takes noticeably longer
 * than any other page here — enough that a verification script asserting
 * after four seconds found an empty page.
 *
 * The search box, the filter row and the tab strip are reserved because an
 * operator reaching this console during an incident starts typing before the
 * list lands, and a search box that moves under a cursor costs them the
 * seconds the console exists to save.
 */
export default function FlagsLoading() {
  return (
    <div className="space-y-5 py-6">
      <LoadingAnnouncement label="Loading release controls" />
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-8 w-64" />

      {/* Tab strip: Features · Learning tracks · Platform policies. */}
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-10 w-36 rounded-xl" />)}
      </div>

      {/* Search + category select, at the height of the real card. */}
      <div className="card grid gap-3 p-4 md:grid-cols-[1fr_220px]">
        <Skeleton className="h-11 w-full rounded-xl" />
        <Skeleton className="h-11 w-full rounded-xl" />
      </div>

      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-8 w-28 rounded-lg" />)}
      </div>

      <SkeletonRows count={4} height="h-32" />
    </div>
  );
}
