"use client";
import { terms } from "@/config/terminology";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Handshake } from "lucide-react";
import type { CoMentorSeat } from "@/lib/db";
import Avatar from "@/components/media/Avatar";
import SectionPanel from "@/components/layout/SectionPanel";

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

/*
 * The shared `<Avatar>` replaced a local 10%-indigo initials disc: one person
 * keeps one face and one colour on every screen. No seal here, because this
 * row carries no `verifiedTitle` and the seal comes only from that.
 */

// Whole chip classes (9 Oct: solid where the state matters — accepted is
// done, waiting is marigold; declined keeps the red tint).
const STATE_BADGE: Record<"accepted" | "declined" | "waiting", string> = {
  accepted: "chip-success",
  declined: "chip border-destructive/30 bg-destructive/10 text-destructive",
  waiting: "chip-forming",
};

const STATE_LABEL: Record<"accepted" | "declined" | "waiting", string> = {
  accepted: "Accepted",
  declined: "Declined",
  waiting: "Waiting for an answer",
};

/**
 * F45 co-teaching, from the lead's side.
 *
 * ⚠️  AN UNANSWERED INVITATION BLOCKS EVERY PAYOUT ON THIS SESSION (036), so
 *     this panel says that in as many words. Without it the lead sees a
 *     release fail with a code and has no idea that the cause is a colleague
 *     who has not opened the app — which is the single most likely reason
 *     money has not arrived on a co-taught session.
 *
 *     They get the fix as a button next to the diagnosis: withdraw the
 *     invitation. Otherwise the guard is a deadlock rather than a decision.
 */
export default function CoMentorPanel({
  sessionId,
  coMentors,
  leadShareBps,
  enabled,
  photos = {},
}: {
  sessionId: string;
  coMentors: CoMentorSeat[];
  leadShareBps: number;
  enabled: boolean;
  /** Approved photographs by user id; absent means the lettermark. */
  photos?: Record<string, string>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [resolved, setResolved] = useState<{ userId: string; fullName: string | null } | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookupErr, setLookupErr] = useState("");
  const [share, setShare] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const pending = coMentors.filter((c) => c.acceptedAt == null && c.declinedAt == null);
  const accepted = coMentors.filter((c) => c.acceptedAt != null);
  const declined = coMentors.filter((c) => c.declinedAt != null);

  /**
   * ⚠️  A NAME IS SEARCHED, NOT A DATABASE ID PASTED. Nobody real ever knows
   *     another person's UUID — this is the fix for exactly that. The person
   *     is resolved and shown BEFORE the invitation is sent, so a lead is
   *     inviting someone they can see, not a string they hope is right.
   */
  async function lookup() {
    setLooking(true);
    setLookupErr("");
    setResolved(null);
    try {
      const res = await fetch(`/api/people/lookup?username=${encodeURIComponent(username.trim())}`);
      const json = await res.json();
      if (json.ok) setResolved(json.data);
      else setLookupErr(json.error?.message ?? "Could not find them.");
    } catch {
      setLookupErr("Could not reach the server.");
    } finally {
      setLooking(false);
    }
  }

  async function invite() {
    if (!resolved) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/co-mentors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mentorId: resolved.userId,
          // Basis points: 40% is 4000. The learner-facing figure is a
          // percentage, the stored one never is.
          shareBps: Math.round(Number(share) * 100),
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setOpen(false);
        setUsername("");
        setResolved(null);
        setShare("");
        router.refresh();
      } else if (json.error?.code === "NOT_VERIFIED_IN_DOMAIN") {
        // ⚠️  NOT EVERY MENTOR HAS PASSED VERIFICATION IN EVERY TRACK. A
        //     generic failure here reads as a bug; naming the actual reason
        //     and offering to pick someone else is the honest alternative to
        //     assuming whoever was found is automatically eligible.
        setErr(
          `${resolved.fullName ?? "That person"} is not verified to teach this ` +
          "class's track yet, so they cannot be invited to co-teach it."
        );
      } else {
        setErr(json.error?.message ?? "Could not invite them.");
      }
    } catch {
      setErr("Could not reach the server. Nobody was invited.");
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(id: string) {
    setBusy(true);
    setErr("");
    try {
      // Query parameter, not a body: a DELETE body is widely dropped in
      // transit and the failure would look like a validation error.
      const res = await fetch(
        `/api/sessions/${sessionId}/co-mentors?mentorId=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (json.ok) router.refresh();
      else setErr(json.error?.message ?? "Could not withdraw it.");
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  // ⚠️  RENDERS NOTHING when there is nothing to show and nothing to do.
  //     The old comment here claimed "off explains rather than disappears"
  //     was the project's rule — it was the opposite of the rule. Announcing
  //     a capability we are withholding tells a mentor that a better version
  //     of their product exists and they are not being given it. A dormant
  //     feature is ABSENT, the same way a dormant vertical is.
  //
  //     Existing co-mentors are the exception and still render below: a
  //     revenue split already agreed with another person must not vanish
  //     because an operator moved a switch.
  if (!enabled && coMentors.length === 0) return null;

  const shareNum = Number(share);
  const ready =
    resolved != null
    && Number.isFinite(shareNum)
    && shareNum > 0
    && shareNum < 100;

  return (
    // 9 Oct: a brand panel; the roster and the invite form on a white card.
    <SectionPanel
      tone="brand"
      icon={Handshake}
      title="Co-teaching"
      description={<>A second verified {terms.partnerLower} shares the class and a fixed share of every learner&apos;s payment. You keep {pct(leadShareBps)}.</>}
    >
    <div className="card p-5">
      {pending.length > 0 && (
        <div className="mb-4 rounded-xl border border-l-4 border-urgent/40 border-l-urgent bg-urgent/10 p-4">
          <p className="text-sm font-bold text-urgent">
            {pending.length === 1
              ? "One invitation has not been answered"
              : `${pending.length} invitations have not been answered`}
            {" — no money can be released yet"}
          </p>
          <p className="mt-1 text-sm text-urgent">
            Until they accept or decline, every payout on this class is held.
            They can answer, or you can withdraw the invitation below.
          </p>
        </div>
      )}

      {coMentors.length > 0 && (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {coMentors.map((c) => {
            const state: "accepted" | "declined" | "waiting" = c.acceptedAt != null
              ? "accepted"
              : c.declinedAt != null
                ? "declined"
                : "waiting";
            return (
              <li key={c.mentorId} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <span className="flex min-w-0 items-center gap-3">
                  <Avatar
                    name={c.mentorName ?? terms.partner}
                    userId={c.mentorId}
                    size="md"
                    imageUrl={photos[c.mentorId] ?? null}
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold">{c.mentorName ?? c.mentorId}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold tabular-nums">{pct(c.shareBps)}</span>
                      <span className={STATE_BADGE[state]}>
                        {STATE_LABEL[state]}
                      </span>
                    </span>
                  </span>
                </span>
                {state === "waiting" && (
                  <button
                    className="btn-ghost shrink-0 text-xs"
                    onClick={() => void withdraw(c.mentorId)}
                    disabled={busy}
                  >
                    Withdraw
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {accepted.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          {accepted.length === 1 ? "An accepted share is" : "Accepted shares are"} an
          agreement about money, so it cannot be withdrawn from here — contact
          support if it has to change.
        </p>
      )}
      {declined.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          A declined invitation earns nothing and does not hold up a payout.
        </p>
      )}

      {enabled && !open && (
        <div className={coMentors.length > 0 || pending.length > 0 ? "mt-4" : ""}>
          <button className="btn-ghost text-sm" onClick={() => setOpen(true)}>
            Invite a co-{terms.partnerLower}
          </button>
        </div>
      )}

      {open && (
        <div className="mt-4 border-t border-border pt-4">
          <label className="label" htmlFor="cm-username">Their username</label>
          <div className="flex gap-2">
            <input
              id="cm-username"
              className="input"
              value={username}
              placeholder="e.g. sanjay"
              onChange={(e) => {
                setUsername(e.target.value);
                setResolved(null);
                setLookupErr("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); void lookup(); }
              }}
            />
            <button
              type="button"
              className="btn-ghost shrink-0"
              onClick={() => void lookup()}
              disabled={looking || username.trim().length < 3}
            >
              {looking ? "Finding…" : "Find"}
            </button>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            The handle they chose, not an email address or an internal id.
          </p>
          {lookupErr && <p role="alert" className="mt-2 text-sm text-destructive">{lookupErr}</p>}

          {resolved && (
            <div className="mt-3 flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-3">
              <Avatar name={resolved.fullName ?? username.trim()} userId={resolved.userId} size="md" />
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-bold">{resolved.fullName ?? "Unnamed"}</span>
                <span className="block text-xs text-muted-foreground">@{username.trim()}</span>
              </span>
              <button
                type="button"
                className="btn-ghost shrink-0 text-xs"
                onClick={() => { setResolved(null); setUsername(""); }}
              >
                Change
              </button>
            </div>
          )}
          {/* ⚠️  NOT EVERY MENTOR HAS PASSED VERIFICATION IN THIS TRACK. This
              is stated up front rather than discovered by a failed submit —
              the invite button still re-checks it server-side either way. */}
          <p className="mt-2 text-sm text-muted-foreground">
            They must already be verified to teach this class&apos;s track — not
            every {terms.partnerLower} is, and the invitation is refused if they are not.
          </p>

          <label className="label mt-4" htmlFor="cm-share">Their share, as a percentage</label>
          <input
            id="cm-share"
            className="input"
            type="number"
            min={1}
            max={99}
            step="0.01"
            value={share}
            placeholder="40"
            onChange={(e) => setShare(e.target.value)}
          />
          <p className="mt-1 text-sm text-muted-foreground">
            Of every learner&apos;s payment on this class, not of the total. You
            keep the rest, including any rounding.
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => void invite()} disabled={busy || !ready}>
              {busy ? "Inviting…" : "Send the invitation"}
            </button>
            <button
              className="btn-ghost"
              onClick={() => { setOpen(false); setUsername(""); setResolved(null); setLookupErr(""); }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
    </SectionPanel>
  );
}
