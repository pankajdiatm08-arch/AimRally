"use client";
import { useState } from "react";
import { terms } from "@/config/terminology";
/**
 * Generating an invite link is the single most important action on this
 * page — the mechanic only works if inviting is one click.
 */
import InviteLinkMint from "./InviteLinkMint";
import type { CampaignStatus } from "@/lib/db";

export default function CampaignActions({
  campaignId, status, joined, canInvite, signedIn, hasSession, payNowHref, mentorReviewAvailable,
}: {
  campaignId: string;
  status: CampaignStatus;
  joined: boolean;
  canInvite: boolean;
  signedIn: boolean;
  hasSession: boolean;
  /** Existing paid pool member still has a reserved, unpaid seat. */
  payNowHref?: string | null;
  /** The signed-in viewer can see the partner review/offer controls below. */
  mentorReviewAvailable?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = status !== "gathering_learners" && status !== "open_to_mentors";

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/join`, { method: "POST" });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not reserve your seat.");
        return;
      }
      window.location.reload();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!signedIn) {
    return (
      <div className="card mt-6 p-4 text-sm">
        <p className="font-semibold">Join as a learner or review this pool as a Learning Partner.</p>
        <p className="mt-1 text-muted-foreground">
          Learners can join or invite peers. Eligible Learning Partners can review the pool and accept it when it is ready.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={`/login?next=${encodeURIComponent(`/campaigns/${campaignId}`)}`} className="btn-primary inline-flex">
            Join as learner
          </a>
          <a href={`/login?next=${encodeURIComponent(`/campaigns/${campaignId}#offer-to-teach`)}`} className="btn-ghost inline-flex">
            Review as Learning Partner
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-4">
      {/*
        ⚠️  "CLOSED" WAS SERVING FOUR OUTCOMES, INCLUDING TWO OPPOSITE ONES.

            `closed` is a catch-all — anything that is not
            `gathering_learners` or `open_to_mentors`. So a pool that just
            MATCHED a verified qualifier ended its page with the same
            sentence, in the same grey container, as one that EXPIRED
            without enough people. A learner whose pool had succeeded was
            told, as the last thing on the screen, that it was closed.

            And on the expired page it was worse than wrong, it was
            redundant: `PoolStagePanel` above already says "This pool
            expired before enough people joined. Nobody was charged." —
            so this added a second, blunter statement of the same fact and
            then contradicted the waiting room underneath it.

            Matched and scheduled now say what actually happened. Expired
            and cancelled say nothing here, because the stage panel has
            already said it better and once is enough.
      */}
      {/*
        ⚠️  THIS BRANCH COULD NEVER RUN UNTIL 3 OCT 2026. It tested for
            "mentor_matched" and "scheduled", and neither is a campaign
            status — the real one is "mentor_accepted" (CampaignStatus in
            lib/db/types.ts). `status` was typed `string`, so nothing caught
            it, and members of an accepted pool were told nothing at all.
            Now typed, so a misspelt status fails to compile. "Full" was also
            wrong: an accepted pool is closed to new members, not full.
      */}
      {hasSession ? (
        payNowHref ? (
          <div className="card border-primary/30 bg-primary/5 p-5">
            <p className="font-bold">Your class is ready</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Complete payment to keep your seat. Your partner has already confirmed the class.
            </p>
            <a href={payNowHref} className="btn-primary mt-3 inline-flex">Pay now</a>
          </div>
        ) : null
      ) : status === "mentor_accepted" ? (
        <p className="rounded-xl border border-success/30 bg-success/10 p-4 text-sm font-semibold text-success">
          {joined ? "You’re in. " : ""}A {terms.partnerLower} is taking this pool on — no more{" "}
          {terms.learnersLower} can join.
        </p>
      ) : closed ? null : (
        <>
          {joined ? (
            <p className="rounded-xl border border-success/30 bg-success/10 p-4 text-sm font-semibold text-success">
              You are in this learning pool. You will be told when a {terms.partnerLower} takes it on.
            </p>
          ) : (
            <div className="card p-5">
              <p className="font-bold">Join the learning pool</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Join directly from this link. Payment is requested only after a Learning Partner confirms the class.
              </p>
              <button type="button" className="btn-accent mt-3" disabled={busy} onClick={() => void join()}>
                {busy ? "Joining…" : "Join pool"}
              </button>
              {mentorReviewAvailable && (
                <a href="#offer-to-teach" className="btn-ghost ml-2 mt-3 inline-flex">
                  Review as Learning Partner
                </a>
              )}
              {error && <p role="alert" className="mt-2 text-sm font-semibold text-destructive">{error}</p>}
            </div>
          )}

          {canInvite && (
            <div className="card p-5">
              <p className="font-bold">Invite peers</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {terms.partners} can review this learning pool once enough {terms.learnersLower}{" "}
                join. Anyone who joins can invite others too.
              </p>
              {/*
                One implementation, shared with `CampaignShareKit`. Each had
                its own notion of what an invite link WAS, and that is
                precisely how the two came to disagree — this one minted a
                real token while the share kit copied `/campaigns/<id>` and
                called it an invite. A single component cannot drift from
                itself.
              */}
              <div className="mt-3">
                <InviteLinkMint campaignId={campaignId} />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
