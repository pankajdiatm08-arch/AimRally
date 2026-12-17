"use client";
import Link from "next/link";
import { useTerms } from "@/components/terminology/TerminologyProvider";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  K1 — DISCOVERY WITH NOTHING TO DISCOVER
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE BLIND SPOT THIS EXISTS TO FIX. Eight sprints, and every screen
 *      had only ever been seen against six richly-populated personas.
 *      Nobody had opened this product empty — and a real deployment on day
 *      one has no sessions, no mentors, no reviews and no followed topics.
 *
 *  ⚠️  "NO SUPPLY AT ALL" AND "YOUR FILTER MATCHED NOTHING" ARE DIFFERENT
 *      MESSAGES, and conflating them was the bug. Telling a learner on a
 *      fresh deployment to "try a different search" sends them looking for
 *      something that does not exist, and they conclude the product is
 *      broken rather than new.
 *
 *  With zero supply, exactly two things still work: create a demand pool,
 *  and follow a topic. Both are offered here, and neither needs a single
 *  mentor to exist first — which is the whole reason the architecture is
 *  shaped around pooling.
 */
export default function EmptyDiscovery({
  reason,
  signedIn,
  query,
  interestLabel,
  alongsideRecommendations = false,
}: {
  /** `no_supply` = nothing published at all. `no_match` = filters excluded it. */
  reason: "no_supply" | "no_match";
  signedIn: boolean;
  query?: string;
  /** The track they chose, when we know it. Makes the copy specific. */
  interestLabel?: string | null;
  /**
   * ⚠️  THERE ARE RECOMMENDED CLASSES VISIBLE ABOVE THIS BLOCK.
   *
   *     "Nothing matches those filters" under four class cards reads as a
   *     flat contradiction unless it says WHICH list it is about. The
   *     caller knows; this component cannot see up the page.
   */
  alongsideRecommendations?: boolean;
}) {
  const terms=useTerms();
  if (reason === "no_match") {
    return (
      <div className="card p-8">
        <h2 className="font-bold">
          {query
            ? `Nothing else matches “${query}” yet`
            : alongsideRecommendations
              ? "Nothing else matches those filters"
              : "Nothing matches those filters"}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Widen the filters, or ask for exactly what you want.
        </p>

        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/discover" className="btn-ghost">Clear the filters</Link>
          {signedIn && (
            <Link href="/campaigns/new" className="btn-primary">Ask for this instead</Link>
          )}
        </div>
      </div>
    );
  }

  // ── No supply at all: a fresh deployment ─────────────────────────────
  return (
    <div className="card p-8">
      <h2 className="text-lg font-bold">
        {interestLabel
          ? `No ${interestLabel} classes have been published yet`
          : "No classes have been published yet"}
      </h2>

      {/* Said plainly. A learner who understands the platform is new will
          wait; one who thinks it is broken will not come back. */}
      <p className="mt-2 text-sm text-muted-foreground">
        {terms.partners} are still joining. Until they do, you can start a group
        or follow a topic.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-border p-4">
          <h3 className="font-semibold">Start a group</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Say what you want to learn and invite people who want the same.
            Once enough join, an eligible {terms.partnerLower} can take it on.
          </p>
          {signedIn ? (
            <Link href="/campaigns/new" className="btn-primary mt-3 inline-flex">
              Start a group
            </Link>
          ) : (
            <Link href="/join/learner" className="btn-primary mt-3 inline-flex">
              Join to start a group
            </Link>
          )}
        </div>

        <div className="rounded-xl border border-border p-4">
          <h3 className="font-semibold">Follow a topic</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            We will tell you when the first class appears, and{" "}
            {terms.partnersLower} see that people are waiting.
          </p>
          {signedIn ? (
            <Link href="/topics" className="btn-ghost mt-3 inline-flex">
              Browse and follow topics
            </Link>
          ) : (
            <Link href="/join/learner" className="btn-ghost mt-3 inline-flex">
              Join to follow a topic
            </Link>
          )}
        </div>
      </div>

      {/* No filler. Showing unrelated sessions to pad an empty page teaches
          people that the feed is not worth reading. */}
      <p className="mt-5 text-xs text-muted-foreground">
        We do not pad this page with unrelated classes.
      </p>
    </div>
  );
}
