"use client";
import { useCallback, useEffect, useState } from "react";
import { brand } from "@/config/brand";

type Invite = {
  institutionId: string;
  institutionName: string | null;
  institutionKind: string | null;
  verified: boolean;
  status: "invited" | "active";
  invitedByName: string | null;
};

const KIND: Record<string, string> = {
  college: "College",
  coaching_centre: "Coaching centre",
  school: "School",
  other: "Institution",
};

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  "A COLLEGE WANTS TO NAME YOU AS ONE OF THEIRS"
 * ═══════════════════════════════════════════════════════════════════════
 *  158 made affiliation require the teacher's consent — correctly, because
 *  accepting moves who sets the refund terms on their classes — and then
 *  shipped no way for them to see they had been asked. The respond function
 *  existed and nothing could tell anybody it was waiting.
 *
 *  ⚠️  IT SAYS WHAT ACCEPTING COSTS, NOT JUST WHAT IT OFFERS. The consequence
 *      is not obvious from the words "join our institution": their own
 *      withdrawal terms stop applying to classes they run for that college's
 *      cohorts. Somebody agreeing to that has to have read it.
 *
 *  ⚠️  RENDERS NOTHING WHEN THERE IS NOTHING TO ANSWER. An empty "no
 *      invitations" card on every partner's dashboard forever is clutter
 *      that teaches people to skip the region where the real one appears.
 */
export default function InstitutionInvites() {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/mentor/institution-invites");
      const json = await res.json();
      if (json.ok) setInvites(json.data.invites);
    } catch { /* a dashboard panel must not break the dashboard */ }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function respond(institutionId: string, accept: boolean) {
    setBusy(institutionId); setErr("");
    try {
      const res = await fetch("/api/mentor/institution-invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ institutionId, accept }),
      });
      const json = await res.json();
      if (json.ok) setInvites(json.data.invites);
      else setErr(json.error?.message ?? "Could not answer that.");
    } catch {
      setErr("Could not reach the server. Nothing changed.");
    } finally {
      setBusy("");
    }
  }

  const pending = invites.filter((i) => i.status === "invited");
  const active = invites.filter((i) => i.status === "active");

  if (pending.length === 0 && active.length === 0) return null;

  return (
    <section className="mt-6">
      {pending.map((i) => (
        <div key={i.institutionId} className="card border-primary p-5">
          <h2 className="font-bold">
            {i.institutionName} wants to list you as one of their own
          </h2>
          {/* Spaced items, not a "·" run (9 Oct capture review). */}
          <p className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
            <span>{KIND[i.institutionKind ?? "other"]}</span>
            <span>{i.verified ? "Verified by us" : "Not yet verified by us"}</span>
            {i.invitedByName ? <span>Asked by {i.invitedByName}</span> : null}
          </p>

          {/* The consequence, before the buttons. */}
          {/* `bg-paper-soft` was never defined, so this had no fill (9 Oct). */}
          <div className="mt-4 rounded-xl border border-urgent/30 bg-urgent/10 p-4 text-sm">
            <p className="font-bold">If you accept</p>
            {/* Real list bullets, not a typed "·" in front of each line. */}
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>
                <strong>Their refund terms govern your classes for their
                cohorts</strong>, in place of the ones you would choose. They
                can ask us to hand that back to you, and we answer with a reason.
              </li>
              <li>Your classes for everyone else are unaffected.</li>
              <li>Your verified title stays yours. This does not change it.</li>
              <li>You can leave at any time, without asking them.</li>
            </ul>
          </div>

          {!i.verified && (
            <p className="notice-warning mt-3 text-xs">
              {brand.name} has not verified this institution yet. Nothing stops
              you accepting — but you would be handing your terms to somebody
              we have not checked.
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              className="btn-primary"
              disabled={busy === i.institutionId}
              onClick={() => void respond(i.institutionId, true)}
            >
              {busy === i.institutionId ? "…" : "Accept"}
            </button>
            <button
              className="btn-ghost"
              disabled={busy === i.institutionId}
              onClick={() => void respond(i.institutionId, false)}
            >
              Decline
            </button>
          </div>
        </div>
      ))}

      {active.length > 0 && (
        <div className="card mt-4 p-5">
          <h2 className="font-bold">Institutions you teach for</h2>
          <ul className="mt-3 divide-y divide-border">
            {active.map((i) => (
              <li key={i.institutionId} className="flex flex-wrap items-baseline justify-between gap-2 py-3">
                <span className="text-sm font-bold">{i.institutionName}</span>
                <span className="text-xs text-muted-foreground">
                  their refund terms apply to your classes for their cohorts
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </section>
  );
}
