"use client";
import { useEffect, useState } from "react";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  "3d 4h away"
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THIS WAS THE INTERMITTENT HYDRATION MISMATCH.
 *
 *      `useState(() => Date.now())` runs during the FIRST render — which
 *      happens twice: once on the server, once in the browser while
 *      hydrating. Two different clocks, milliseconds apart.
 *
 *      Most of the time both stamps land inside the same hour, the rendered
 *      string is identical, and nothing is noticed. When the hour (or day)
 *      ticks over in the gap between the server rendering and the browser
 *      hydrating, the two strings differ and React reports:
 *
 *        "A tree hydrated but some attributes of the server rendered HTML
 *         didn't match the client properties"
 *
 *      A millisecond-wide window per hour is why it was seen once and did
 *      not reproduce across dozens of reloads — and why hunting it by
 *      repetition is the wrong tool. React's own hint names the cause:
 *      time-based rendering.
 *
 *      Two changes, and both are needed:
 *
 *        · `suppressHydrationWarning` tells React this element is EXPECTED
 *          to differ between server and client. That is what it is for —
 *          timestamps are its documented case — and it is scoped to this
 *          one span rather than papering over the tree.
 *
 *        · the effect re-stamps `now` immediately on mount, so the value
 *          corrects on the next tick instead of sitting on the server's
 *          stamp until the first 60-second interval fires.
 *
 *      Suppressing alone would leave a stale string for up to a minute;
 *      re-stamping alone would still warn. Neither is sufficient.
 */
export default function SeasonalCountdown({ at }: { at: string }) {
  const [end] = useState(() => new Date(at).getTime());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    // Correct any server/client drift at once, then keep it fresh. Hour
    // granularity means a minute is plenty.
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  if (!Number.isFinite(end)) return null;

  const diff = Math.max(0, end - now);
  const days = Math.floor(diff / 86_400_000);
  const hours = Math.floor((diff % 86_400_000) / 3_600_000);

  return (
    <span className="text-xs font-medium text-primary" suppressHydrationWarning>
      {diff === 0 ? "Event time reached" : days > 0 ? `${days}d ${hours}h away` : `${hours}h away`}
    </span>
  );
}
