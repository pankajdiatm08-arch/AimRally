"use client";
import { terms } from "@/config/terminology";
import { useState } from "react";
import { useRouter } from "next/navigation";
import SessionTime from "@/components/common/SessionTime";
import type { SessionJoinRequest, SessionJoinWindow } from "@/lib/db";

const DECIDED_COPY: Partial<Record<SessionJoinRequest["status"], string>> = {
  pending: `Your request is waiting for the ${terms.partnerLower} to answer.`,
  approved: "You're in.",
  auto_admitted: "You're in.",
};

/**
 * 043 — shown only once the ordinary window has passed: the class is
 * already under way, this learner is not in yet, and the mentor may or
 * may not have reopened the door.
 *
 * Same price as everyone already in — there is no discount or markup to
 * show, so this panel never mentions money beyond that reassurance.
 */
export default function LateJoinPanel({
  sessionId,
  window: joinWindow,
  myRequest,
  paymentRequired,
  timezone,
  nowIso,
}: {
  sessionId: string;
  window: SessionJoinWindow | null;
  myRequest: SessionJoinRequest | null;
  paymentRequired: boolean;
  timezone: string;
  /** The instant the server rendered at. See the note beside `now`. */
  nowIso: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function request() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/join-requests`, { method: "POST" });
      const json = await res.json();
      if (json.ok) {
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not send your request.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  // Already admitted or waiting: nothing left to decide, just say so.
  if (myRequest && myRequest.status !== "declined" && myRequest.status !== "cancelled") {
    return (
      <section className="card mt-6 p-5">
        <h2 className="font-bold">Joining late</h2>
        <p className="mt-2 text-sm font-semibold">{DECIDED_COPY[myRequest.status]}</p>
        {myRequest.status !== "pending" && paymentRequired && (
          <a href={`/sessions/${sessionId}/checkout`} className="btn-primary mt-3 inline-flex">
            Complete payment
          </a>
        )}
      </section>
    );
  }

  /*
   * ⚠️  THE SERVER'S INSTANT, NOT `Date.now()` AT RENDER. This was a third
   *     instance of the same defect, on the SAME page as the milestone bar:
   *     `now` decides whether the join window reads as open, not yet open or
   *     closed, so a boundary falling between the server render and
   *     hydration flips which sentence a late arrival is shown — and React
   *     keeps the server's, so the correction never lands.
   */
  const now = Date.parse(nowIso);
  const opensAtMs = joinWindow ? new Date(joinWindow.opensAt).getTime() : null;
  const closesAtMs = joinWindow ? new Date(joinWindow.closesAt).getTime() : null;
  const windowOpen = opensAtMs != null && closesAtMs != null && now >= opensAtMs && now <= closesAtMs;

  return (
    <section className="card mt-6 p-5">
      <h2 className="font-bold">Joining late</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        This class is already under way, so ordinary sign-up has closed.
      </p>

      {myRequest?.status === "declined" && (
        <p className="mt-2 text-sm text-destructive">
          The {terms.partnerLower} was not able to add you last time
          {myRequest.declineReason ? `: ${myRequest.declineReason}` : "."}
        </p>
      )}

      {!joinWindow && (
        <p className="mt-3 text-sm text-muted-foreground">The {terms.partnerLower} has not reopened it for this class.</p>
      )}

      {joinWindow && !windowOpen && opensAtMs != null && now < opensAtMs && (
        <p className="mt-3 text-sm text-muted-foreground">
          The {terms.partnerLower} will reopen it <SessionTime utc={joinWindow.opensAt} canonicalTz={timezone} />.
        </p>
      )}

      {joinWindow && !windowOpen && closesAtMs != null && now > closesAtMs && (
        <p className="mt-3 text-sm text-muted-foreground">
          The {terms.partner}&rsquo;s window for joining late has already closed.
        </p>
      )}

      {joinWindow && windowOpen && (
        <>
          <p className="mt-3 text-sm">
            The {terms.partnerLower} has opened the door
            {joinWindow.mode === "auto"
              ? " — you can join right now."
              : ", but wants to approve each person first."}
          </p>
          <button className="btn-primary mt-3" onClick={() => void request()} disabled={busy}>
            {busy ? "Sending…" : joinWindow.mode === "auto" ? "Join now" : "Request to join"}
          </button>
          <p className="mt-2 text-xs text-muted-foreground">Same price as everyone already in.</p>
        </>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </section>
  );
}
