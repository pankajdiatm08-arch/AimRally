"use client";
import { useCallback, useEffect, useState } from "react";
import { terms } from "@/config/terminology";
import SheetSelect from "@/components/ui/SheetSelect";

type State =
  | "not_proposed" | "awaiting_mentor" | "awaiting_institution"
  | "agreed" | "escalated" | "arbitrated";

type Owner = { owner: string; detail: string };

const TIERS = ["flexible", "standard", "strict"] as const;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  AGREEING THE TERMS ON ONE CLASS, WHEN NEITHER SIDE DECIDES ALONE
 * ═══════════════════════════════════════════════════════════════════════
 *  The case the product exists to handle and could not: a college books an
 *  INDEPENDENT partner for its cohort. The partner already has their own
 *  terms; the college has terms it owes its students. Neither outranks the
 *  other, so 158's answer is that they agree, or they ask us.
 *
 *  ⚠️  IT WAS UNREACHABLE. `cohort_class_terms` had a table and a five-state
 *      machine and NOTHING that could write a row, so every class in the
 *      product reported `not_proposed` permanently. 165 added the writers.
 *
 *  ⚠️  THE PANEL DOES NOT APPEAR WHERE THERE IS NOTHING TO NEGOTIATE. For a
 *      college's own teacher, or a class outside any cohort, one side simply
 *      owns the terms — `refund_terms_owner` says which — and offering a
 *      negotiation there would invent a dispute nobody has.
 */
export default function ClassTerms({
  cohortId,
  sessionId,
  sessionTitle,
  canAct,
}: {
  cohortId: string;
  sessionId: string;
  sessionTitle: string | null;
  /** Whether this viewer speaks for either side. Read-only otherwise. */
  canAct: boolean;
}) {
  const [state, setState] = useState<State | null>(null);
  const [owner, setOwner] = useState<Owner | null>(null);
  const [tier, setTier] = useState<string>("standard");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/cohorts/${cohortId}/class-terms?sessionId=${sessionId}`);
      const json = await res.json();
      if (json.ok) { setState(json.data.state); setOwner(json.data.owner); }
    } catch { /* read-only panel; a failure here must not break the page */ }
  }, [cohortId, sessionId]);

  useEffect(() => { void load(); }, [load]);

  async function act(body: Record<string, unknown>) {
    setBusy(true); setErr("");
    try {
      const res = await fetch(`/api/cohorts/${cohortId}/class-terms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, ...body }),
      });
      const json = await res.json();
      if (json.ok) { setState(json.data.state); setReason(""); }
      else setErr(json.error?.message ?? "That did not work.");
    } catch {
      setErr("Could not reach the server. Nothing changed.");
    } finally {
      setBusy(false);
    }
  }

  if (state === null || owner === null) return null;

  /**
   * ⚠️  `both` IS THE ONLY CASE WITH A NEGOTIATION. The other three have a
   *     single owner, so the panel states who that is and stops. Showing a
   *     propose button to somebody whose terms already govern would invite
   *     them to negotiate with themselves.
   */
  if (owner.owner !== "both") {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        Refund terms: {owner.detail}.
      </p>
    );
  }

  const LABEL: Record<State, string> = {
    not_proposed: "Nobody has proposed terms yet",
    awaiting_mentor: `Waiting for the ${terms.partnerLower} to agree`,
    awaiting_institution: "Waiting for the institution to agree",
    agreed: "Both sides have agreed",
    escalated: "With us to settle",
    arbitrated: "Settled by us",
  };

  const settled = state === "agreed" || state === "arbitrated";

  return (
    <div className="mt-3 rounded-xl border border-border bg-card p-4">
      <p className="text-sm font-bold">
        Refund terms for {sessionTitle ?? "this class"}
      </p>
      {/* The database's own words for why this is a negotiation at all. */}
      <p className="mt-1 text-xs text-muted-foreground">{owner.detail}</p>

      <p className={`mt-2 text-sm ${settled ? "text-success" : "text-muted-foreground"}`}>
        {LABEL[state]}
      </p>

      {!canAct && (
        <p className="mt-2 text-xs text-muted-foreground">
          Only the {terms.partnerLower} and the cohort&rsquo;s administrators can change this.
        </p>
      )}

      {canAct && state !== "arbitrated" && (
        <div className="mt-3 space-y-3">
          {/* Agree is offered only when there is a live proposal that this
              side has not already signed off. */}
          {(state === "awaiting_mentor" || state === "awaiting_institution") && (
            <button
              className="btn-primary text-sm"
              disabled={busy}
              onClick={() => void act({ action: "agree" })}
            >
              {busy ? "…" : "Agree to what was proposed"}
            </button>
          )}

          <div>
            <label className="label" htmlFor={`tier-${sessionId}`}>
              {state === "not_proposed" ? "Propose terms" : "Propose different terms"}
            </label>
            {/* A bottom sheet on a phone, the native select from 640px up
                (SheetSelect). The tiers are capitalised in their labels, since
                the old option's `capitalize` class cannot reach the sheet. */}
            <SheetSelect
              id={`tier-${sessionId}`}
              label={state === "not_proposed" ? "Propose terms" : "Propose different terms"}
              value={tier}
              onValueChange={setTier}
              groups={[{ options: TIERS.map((t) => ({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) })) }]}
            />
            {state !== "not_proposed" && (
              <p className="mt-1 text-xs text-muted-foreground">
                A new proposal clears both agreements, so nobody is held to
                terms they did not see.
              </p>
            )}
            <button
              className="btn-ghost mt-2 text-sm"
              disabled={busy}
              onClick={() => void act({ action: "propose", tier })}
            >
              Propose
            </button>
          </div>

          {/* Escalation only once something is on the table to disagree
              about, and never after it is settled. */}
          {!settled && state !== "not_proposed" && state !== "escalated" && (
            <div className="border-t border-border pt-3">
              <label className="label" htmlFor={`escalate-${sessionId}`}>
                Cannot agree? Ask us to settle it
              </label>
              <input
                id={`escalate-${sessionId}`}
                className="input"
                value={reason}
                maxLength={1000}
                placeholder="We need strict for our fee rules; they will only offer flexible"
                onChange={(e) => setReason(e.target.value)}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                We only step in when asked, and we tell you both why.
              </p>
              <button
                className="btn-ghost mt-2 text-sm"
                disabled={busy || reason.trim().length < 10}
                onClick={() => void act({ action: "escalate", reason: reason.trim() })}
              >
                Ask us to settle it
              </button>
            </div>
          )}
        </div>
      )}

      {err && <p role="alert" className="mt-2 text-xs text-destructive">{err}</p>}
    </div>
  );
}
