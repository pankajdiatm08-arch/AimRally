"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ChevronRight, Clock3, MessageSquare } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import { terms } from "@/config/terminology";
import DeviceCheck from "./DeviceCheck";

const POLL_MS = 10_000;

/**
 * Three missed polls. Below this a gap is just the interval; above it,
 * something is actually wrong with the connection and saying so is more
 * use than a reassurance that has stopped being true.
 */
const STALE_MS = 30_000;

function formatCountdown(ms: number): string {
  if (ms <= 0) return "Starting any moment";
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `Starts in ${hours}h ${minutes}m`;
  if (minutes > 0) return `Starts in ${minutes}m ${seconds}s`;
  return `Starts in ${seconds}s`;
}

/**
 * How long ago the last SUCCESSFUL check finished.
 *
 * Exported for the unit test: the whole point of this string is that it
 * cannot be verified from a screenshot, so it needs covering somewhere.
 */
export function formatLastChecked(msAgo: number): string {
  const seconds = Math.max(0, Math.floor(msAgo / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  return minutes === 1 ? "1m ago" : `${minutes}m ago`;
}

/**
 * The learner's side of "not open yet" used to be a static sentence with
 * no way to find out the mentor had actually started — somebody had to
 * manually refresh the browser to be let in, on the one screen that most
 * needs to feel like it is watching for them. Polls the same GET the open
 * room already uses and refreshes the server component the moment it
 * reports `open: true`, so the transition into the room happens on its own.
 *
 * The countdown and device check exist for the same reason: the wait is
 * dead time otherwise, and "is my camera even working" is a more useful
 * thing to resolve now than at the moment the room opens.
 *
 * ⚠️  A FAILED CHECK MUST NOT REFRESH THE TIMESTAMP. "Checked just now"
 *     while the fetch is throwing is the one lie this panel could tell that
 *     matters — the learner would sit watching a confident green dot on a
 *     page that had stopped watching. On failure the clock keeps running,
 *     which is exactly the signal a stuck connection should produce.
 */
export default function WaitingForRoom({
  sessionId, scheduledAt, timezone, questionCount = 0,
}: {
  sessionId: string;
  scheduledAt: string;
  timezone: string;
  /** Questions already visible to THIS viewer on the class page. 0 hides the link. */
  questionCount?: number;
}) {
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    let alive = true;

    const check = async () => {
      setChecking(true);
      try {
        const res = await fetch(`/api/sessions/${sessionId}/live`);
        const json = await res.json();
        if (!alive) return;

        /*
         * ⚠️  `json.ok`, NOT MERELY "THE FETCH RETURNED".
         *
         *     Refreshing on any response that PARSES as JSON was still a
         *     lie, just a narrower one than the original. This route
         *     answers an `{ ok: false }` envelope for 401, 403 and 404,
         *     and for `enableLiveSessions` being off — all of which parse
         *     perfectly well.
         *
         *     So a learner whose seat was revoked mid-wait, or who is
         *     looking at a class that has been cancelled underneath them,
         *     saw a green dot and "Checked just now" indefinitely. The
         *     page was polling, the polls were answering, and every
         *     answer was a refusal — which is exactly the state the
         *     freshness indicator exists to make visible.
         *
         *     Only a check that came back AFFIRMATIVE counts as a check.
         *     On a refusal the clock keeps counting up and the dot goes
         *     urgent at 30s, which is the honest signal.
         */
        if (!json.ok) return;
        setLastCheckedAt(Date.now());
        if (json.data.open) {
          router.refresh();
        }
      } catch {
        // Same reasoning as the room's own polls: a missed check just tries
        // again next interval, and an error banner here would be worse than
        // the wait it is describing. The freshness line below carries it
        // instead — the timestamp simply stops advancing.
      } finally {
        if (alive) setChecking(false);
      }
    };

    // Immediately, not in ten seconds. The server rendered "closed" at
    // request time; if the room opened during that render the learner would
    // otherwise sit outside an open room for a full interval.
    void check();

    const timer = setInterval(check, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [sessionId, router]);

  const msRemaining = now != null ? new Date(scheduledAt).getTime() - now : null;
  const msSinceCheck = now != null && lastCheckedAt != null ? now - lastCheckedAt : null;
  const stale = msSinceCheck != null && msSinceCheck > STALE_MS;

  const freshness = checking
    ? "Checking now…"
    : msSinceCheck != null
      ? `Checked ${formatLastChecked(msSinceCheck)}`
      : "Watching for the room";

  return (
    <div className="mt-6 rounded-2xl border border-primary/20 bg-primary/5 p-5 text-left">
      <div className="flex items-center gap-2 text-foreground">
        <Clock3 className="h-4 w-4 shrink-0" aria-hidden />
        {msRemaining != null ? (
          <p className="text-sm font-bold" aria-live="polite">{formatCountdown(msRemaining)}</p>
        ) : (
          <p className="text-sm font-bold">Waiting for the room to open</p>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        <SessionTime utc={scheduledAt} canonicalTz={timezone} />
      </p>

      <p className="mt-3 text-sm text-foreground">
        Your {terms.partnerLower} has not opened the room yet. This page checks every few
        seconds and will let you in the moment they do — nothing is wrong.
      </p>

      {/*
        The proof that the sentence above is true. "Checking…" alone told a
        learner nothing between polls, and a screen that is silently working
        is indistinguishable from one that has died.

        The dot pulses; the WORDS carry the state. `globals.css` kills every
        animation under `prefers-reduced-motion`, and `motion-reduce:` states
        the same intent locally — under either the dot is a plain coloured
        circle and nothing is lost, because it was never the message.
      */}
      <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <span
          className={`h-2 w-2 shrink-0 animate-pulse rounded-full motion-reduce:animate-none ${
            stale ? "bg-urgent" : "bg-success"
          }`}
          aria-hidden
        />
        {freshness}
      </p>
      {/*
        Silent while it is working. A polite live region that fired on every
        poll would announce twice every ten seconds, for the whole wait, to
        say nothing had changed — so it speaks only when checking has
        genuinely stopped landing.
      */}
      <span className="sr-only" aria-live="polite">
        {stale ? "We have not managed to check for a little while. Still trying." : ""}
      </span>

      <div className="mt-4 border-t border-border pt-4">
        <p className="eyebrow">While you wait</p>

        <DeviceCheck prominent />

        {/*
          Only ever rendered when questions genuinely exist — the count comes
          from the same read the class page uses, already narrowed to what
          this viewer may see. A "read the questions" link onto an empty
          panel is worse than no link.
        */}
        {questionCount > 0 && (
          <Link
            href={`/sessions/${sessionId}#session-questions-title`}
            className="mt-3 flex min-h-[3rem] w-full items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left text-sm font-bold text-foreground hover:border-primary/50 hover:bg-accent hover:text-accent-foreground"
          >
            <span className="inline-flex items-center gap-2">
              <MessageSquare className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span>
                Read the {questionCount} question{questionCount === 1 ? "" : "s"} already asked
                <span className="mt-0.5 block text-xs font-medium text-muted-foreground">
                  See what the class wants covered before it starts.
                </span>
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}
