"use client";
/**
 * The ONLY component that renders a point in time.
 *
 * Always shows the session's canonical zone, and the viewer's local time
 * WHEN IT DIFFERS — the classic cause of timezone no-shows is a learner
 * converting it themselves and getting it wrong.
 *
 * Three things here are deliberate, and each fixes a bug that shipped:
 *
 * 1. THE COMPARISON IS ON THE FORMATTED OUTPUT, not the timezone names.
 *    "Asia/Kolkata" and "Asia/Calcutta" are the same zone with different
 *    identifiers, so comparing names showed "(your time: …)" with two
 *    identical strings next to each other.
 *
 * 2. THE VIEWER'S ZONE IS RESOLVED AFTER MOUNT. On the server, Intl
 *    resolves to the SERVER's zone, so rendering it during SSR produces a
 *    hydration mismatch and a wrong first paint.
 *
 * 3. IT WRAPS. `whitespace-nowrap` on a string this long overflowed its
 *    card on narrow viewports.
 */
import { useEffect, useMemo, useState } from "react";

function format(instant: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      weekday: "short", day: "numeric", month: "short",
      hour: "numeric", minute: "2-digit",
      timeZone, timeZoneName: "short",
    }).format(instant);
  } catch {
    // An unknown IANA name must not blank out the time entirely.
    return new Intl.DateTimeFormat("en-IN", {
      weekday: "short", day: "numeric", month: "short",
      hour: "numeric", minute: "2-digit",
    }).format(instant);
  }
}

export default function SessionTime({
  utc,
  canonicalTz = "Asia/Kolkata",
  viewerTz,
}: {
  utc: string;             // ISO instant
  canonicalTz?: string;    // the mentor's declared timezone
  viewerTz?: string;       // profile timezone; falls back to the browser
}) {
  // Memoised: a fresh Date on every render would re-run the effect below
  // on every render too.
  const instant = useMemo(() => new Date(utc), [utc]);
  const canonical = useMemo(() => format(instant, canonicalTz), [instant, canonicalTz]);

  // Resolved after mount so server and client agree on the first paint.
  const [local, setLocal] = useState<string | null>(null);

  useEffect(() => {
    const tz = viewerTz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const rendered = format(instant, tz);
    // Only worth showing if it actually reads differently.
    setLocal(rendered === canonical ? null : rendered);
  }, [instant, canonical, viewerTz]);

  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="font-semibold">{canonical}</span>
      {local && (
        <span className="text-muted-foreground">your time: {local}</span>
      )}
    </span>
  );
}
