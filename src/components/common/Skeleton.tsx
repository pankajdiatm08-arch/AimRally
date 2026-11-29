/**
 * Loading placeholders that hold the SHAPE of what is coming.
 *
 * ⚠️  A SPINNER IS NOT A LOADING STATE, IT IS AN APOLOGY FOR ONE.
 *
 *     `PageLoading` centres a spinner in a 50vh box. When the real content
 *     arrives it replaces a single centred glyph with a full page — so
 *     everything jumps, and on a slow connection the learner sees the layout
 *     assemble itself twice. That is a layout shift we cause deliberately,
 *     on exactly the routes where latency is already worst.
 *
 *     These reserve the real geometry instead: same card heights, same grid,
 *     same number of rows. The page does not move when the data lands, which
 *     is the entire point of a skeleton and the reason a spinner cannot
 *     substitute for one.
 *
 *     `PageLoading` stays for the cases where the shape genuinely is not
 *     known ahead of time — guessing wrong is worse than a spinner.
 *
 * ⚠️  `aria-hidden` ON THE SHAPES, ONE LIVE MESSAGE FOR THE PAGE.
 *
 *     Twelve grey rectangles announced individually is noise a screen-reader
 *     user has to sit through. The shapes are decorative; the STATUS is the
 *     information, so each skeleton screen carries exactly one polite live
 *     region saying what is loading.
 *
 * ⚠️  `motion-reduce:animate-none` IS NOT OPTIONAL HERE.
 *
 *     "Reduced-motion preference is respected" is a house rule, and a
 *     full-page grid of pulsing blocks is precisely the vestibular trigger it
 *     exists for. With motion reduced these become static grey shapes, which
 *     still hold the layout.
 */
export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-foreground/10 motion-reduce:animate-none ${className}`}
    />
  );
}

/** The one announcement per screen. Everything else is decorative. */
export function LoadingAnnouncement({ label }: { label: string }) {
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {label}
    </p>
  );
}

/**
 * A session/class card, at the height the real `SessionCard` occupies.
 *
 * The heights are matched to the rendered component rather than chosen to
 * look nice: a skeleton that is the wrong size reintroduces the shift it was
 * added to remove, which is worse than having none because it looks handled.
 */
export function SkeletonSessionCard() {
  return (
    <div className="card space-y-3 p-5">
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-5 w-16" />
      </div>
      <Skeleton className="h-6 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <div className="flex items-center justify-between pt-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-9 w-28 rounded-xl" />
      </div>
    </div>
  );
}

/** A grid of them, matching the discovery/search column counts exactly. */
export function SkeletonCardGrid({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => (
        <SkeletonSessionCard key={i} />
      ))}
    </div>
  );
}

/** A stacked list — orders, notifications, admin rows. */
export function SkeletonRows({ count = 5, height = "h-20" }: { count?: number; height?: string }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className={`w-full ${height} rounded-xl`} />
      ))}
    </div>
  );
}

/** The page header every one of these routes starts with. */
export function SkeletonHeader({ wide = false }: { wide?: boolean }) {
  return (
    <div className="space-y-3">
      <Skeleton className="h-4 w-24" />
      <Skeleton className={`h-9 ${wide ? "w-2/3" : "w-1/2"}`} />
      <Skeleton className="h-4 w-full max-w-xl" />
    </div>
  );
}
