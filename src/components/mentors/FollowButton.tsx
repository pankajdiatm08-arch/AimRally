"use client";
import { useState } from "react";

import { useTerms } from "@/components/terminology/TerminologyProvider";
/**
 * Follow a mentor — Sprint 6 B6, finally given a control.
 *
 * Optimistic, because the cost of being wrong is one wrong-looking button
 * for a moment, and the cost of a spinner on every follow is a control
 * that feels broken. It reverts on failure and says so.
 *
 * `aria-pressed` rather than swapping the label alone: a screen reader
 * user needs the state, not just the next action.
 */
export default function FollowButton({
  mentorId,
  initiallyFollowing,
  enabled,
}: {
  mentorId: string;
  initiallyFollowing: boolean;
  /**
   * ⚠️  `enableMentorFollows`. IT WAS NOT PASSED, AND THE BUTTON LIED.
   *
   *     With the feature switched off, `followMentor` no-ops — it returns
   *     without writing anything. The button did not know, so it flipped
   *     optimistically to "Following", the API answered `ok: true`, and
   *     nothing was recorded. The learner was told they had subscribed to
   *     somebody and would then never hear from them.
   *
   *     `followState` returned `enabled` all along; this page read only
   *     `.following`.
   */
  enabled: boolean;
}) {
  const terms = useTerms();
  const [following, setFollowing] = useState(initiallyFollowing);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function toggle() {
    const next = !following;
    setFollowing(next);
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/mentors/follow", {
        method: next ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mentorId }),
      });
      const json = await res.json();
      if (!json.ok) {
        setFollowing(!next);
        setErr(
          json.error?.code === "UNAUTHENTICATED"
            ? `Sign in to follow this ${terms.partnerLower}.`
            : json.error?.message ?? "Could not save that."
        );
      }
    } catch {
      setFollowing(!next);
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * ⚠️  OFF AND NOT FOLLOWING: NO CONTROL AT ALL.
   *
   *     Nothing to offer — a Follow button that cannot create a follow is
   *     worse than an absent one.
   */
  if (!enabled && !following) return null;

  /**
   * ⚠️  OFF BUT ALREADY FOLLOWING: UNFOLLOW STAYS.
   *
   *     `unfollowMentor` deliberately works with the flag off, because a
   *     control that can create a subscription must always be able to end
   *     one. Hiding it here would leave somebody subscribed with no way
   *     out — and if an admin later switched the feature back on, their
   *     notifications would resume without them ever agreeing to it.
   *
   *     The copy says the announcements are paused rather than pretending
   *     they are still coming.
   */
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={following}
        className={following ? "btn-ghost" : "btn-primary"}
      >
        {following ? (enabled ? "Following" : "Stop following") : "Follow"}
      </button>
      <p className="mt-1 text-xs text-muted-foreground">
        {/*
          Names all three things now. It said "a new class" while
          announcements had been extended to pools and articles — a promise
          narrower than what actually arrives is its own small lie.
        */}
        {/*
          ⚠️  THIS SAID "Following is switched off right now" AND `copy:scan`
              WAS RIGHT TO REFUSE IT.

              Announcing that a feature is off reports our configuration to
              somebody who cannot act on it, and implies a person chose to
              shut them out. It is the sixth instance of that rule, and it
              was copy I wrote earlier the same day as reading the register
              row about the previous five — knowing a rule is not applying
              it.

              What the reader needs is the state and the way forward:
              announcements are not going out, and the control that ENDS a
              subscription still works (which is why `alsoWhenOff` exists in
              `probe:flag-ui`).
        */}
        {!enabled
          ? "New-class and article announcements are not going out at the moment. You can still stop following."
          : following
            ? `You will hear when they publish a class, a learning pool or an article.`
            : `Get told when they publish a class, a learning pool or an article.`}
      </p>
      {err && <p role="alert" className="mt-1 text-xs text-destructive">{err}</p>}
    </div>
  );
}
