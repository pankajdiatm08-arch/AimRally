"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE STAFF REFUND MATRIX
 * ═══════════════════════════════════════════════════════════════════════
 *  Every option at staff's disposal, in one place: who may refund, who may
 *  set refund terms, and which rail a refund pays out on — at platform,
 *  mentor, mentor-group, institution or institution-group.
 *
 *  ⚠️  THE PANEL SAYS WHAT IT CANNOT DO, NOT JUST WHAT IT CAN.
 *
 *      Two things here look like switches and are not:
 *
 *        · a class that did not happen is ALWAYS refunded, and always in
 *          money unless the learner asks otherwise. No row on this screen
 *          changes that — `non_delivery_bps` is pinned by a CHECK
 *          constraint and `settle_refund_as_credit` refuses those codes.
 *        · turning the meta flag off hides refunds AND rule-setting
 *          everywhere, but the obligation still queues, so nothing owed is
 *          lost.
 *
 *      An operator who does not know that will eventually try it, and find
 *      out from a constraint violation instead of a sentence.
 *
 *  ⚠️  RAIL IS TWO CONTROLS, NOT THREE OPTIONS. "What we pay out by default"
 *      and "may the learner ask for the other one" are separate because the
 *      useful combination — credit by default, cash on request — cannot be
 *      expressed by a single choice.
 */
import { useCallback, useEffect, useState } from "react";
import { rupees } from "@/lib/format/money";

type Scope = "platform" | "mentor" | "mentor_group" | "institution" | "institution_group";

type Grant = {
  id: string;
  scope: Scope;
  subjectId: string | null;
  subjectName: string;
  canInitiate: boolean;
  canSetPolicy: boolean;
  allowedTiers: string[] | null;
  defaultRefundRail: "cash" | "credit" | null;
  allowLearnerRailChoice: boolean | null;
  reason: string;
  updatedAt: string | null;
};

const SCOPE_COPY: Record<Scope, string> = {
  platform: "Everybody, unless overridden below",
  mentor: "One partner",
  mentor_group: "A group of partners",
  institution: "One institution",
  institution_group: "A group of institutions",
};

const MIN_REASON = 10;

export default function RefundMatrix({ metaOn }: { metaOn: boolean }) {
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [scope, setScope] = useState<Scope>("mentor");
  const [subjectId, setSubjectId] = useState("");
  const [canInitiate, setCanInitiate] = useState(true);
  const [canSetPolicy, setCanSetPolicy] = useState(false);
  const [rail, setRail] = useState<"" | "cash" | "credit">("");
  const [learnerChoice, setLearnerChoice] = useState<"" | "yes" | "no">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/refund-grants");
      const json = await res.json();
      setGrants(json.ok ? json.data.grants : []);
    } catch {
      setGrants([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const reasonValid = reason.trim().length >= MIN_REASON;
  const subjectValid = scope === "platform" ? subjectId.trim() === "" : subjectId.trim().length >= 8;

  async function save() {
    setBusy(true); setError(""); setSaved("");
    try {
      const res = await fetch("/api/admin/refund-grants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          subjectId: scope === "platform" ? null : subjectId.trim(),
          canInitiate,
          canSetPolicy,
          defaultRefundRail: rail === "" ? null : rail,
          allowLearnerRailChoice: learnerChoice === "" ? null : learnerChoice === "yes",
          reason: reason.trim(),
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setSaved("Saved. It applies to refunds from now on.");
        setReason("");
        await load();
      } else {
        setError(json.error?.message ?? "Could not save that.");
      }
    } catch {
      setError("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {!metaOn && (
        /* The single most important thing on the page when it is true. */
        <div className="notice-warning p-4 text-sm">
          <strong>Refunds are switched off entirely.</strong> Nothing below has any effect while
          that is the case — no refund control and no rule-setting appears for anybody. A class
          that does not happen is still recorded as owed, and settles when refunds are back on.
        </div>
      )}

      <section className="card p-5">
        <h2 className="font-bold">What this screen cannot change</h2>
        <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
          <li>
            · A class that did not happen is <strong>always</strong> refunded in full, and in
            money unless the learner asks for credit. No row here alters that.
          </li>
          <li>
            · A partner or institution can only <em>choose</em> among the platform&rsquo;s refund
            tiers. They cannot write terms of their own, so they cannot write harmful ones.
          </li>
        </ul>
      </section>

      <section className="card p-5">
        <h2 className="font-bold">Add or replace a rule</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Most specific wins: a subject&rsquo;s own rule, then a group it belongs to, then the
          platform rule. Two groups — the stricter applies.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="grant-scope">Applies to</label>
            <select id="grant-scope" className="input" value={scope}
              onChange={(e) => setScope(e.target.value as Scope)}>
              {(Object.keys(SCOPE_COPY) as Scope[]).map((s) => (
                <option key={s} value={s}>{SCOPE_COPY[s]}</option>
              ))}
            </select>
          </div>
          {scope !== "platform" && (
            <div>
              <label className="label" htmlFor="grant-subject">
                {scope.includes("group") ? "Group id" : scope === "mentor" ? "Partner id" : "Institution id"}
              </label>
              <input id="grant-subject" className="input" value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)} placeholder="uuid" />
            </div>
          )}
        </div>

        <div className="mt-4 space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={canInitiate} onChange={(e) => setCanInitiate(e.target.checked)} />
            May start a refund
            <span className="text-xs text-muted-foreground">
              (off hides every refund control from them)
            </span>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={canSetPolicy} onChange={(e) => setCanSetPolicy(e.target.checked)} />
            May set their own refund terms
            <span className="text-xs text-muted-foreground">
              (choose among the platform tiers, not author new ones)
            </span>
          </label>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="grant-rail">Pays out as</label>
            <select id="grant-rail" className="input" value={rail}
              onChange={(e) => setRail(e.target.value as typeof rail)}>
              <option value="">Inherit</option>
              <option value="cash">Money back</option>
              <option value="credit">Credit on the account</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="grant-choice">Learner may ask for the other</label>
            <select id="grant-choice" className="input" value={learnerChoice}
              onChange={(e) => setLearnerChoice(e.target.value as typeof learnerChoice)}>
              <option value="">Inherit</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
        </div>
        {rail === "credit" && learnerChoice === "no" && (
          <p className="notice-warning mt-3 text-xs">
            Credit only, with no way to ask for money. This still does not apply to a class that
            did not happen — that is always refunded in money unless the learner chooses credit.
          </p>
        )}

        <div className="mt-4">
          <label className="label" htmlFor="grant-reason">Why (recorded, and quoted if they ask)</label>
          <input id="grant-reason" className="input" value={reason} maxLength={1000}
            placeholder="Example: repeated late cancellations under review"
            onChange={(e) => setReason(e.target.value)} />
          {reason.length > 0 && !reasonValid && (
            <p className="mt-1 text-xs text-muted-foreground">
              At least {MIN_REASON} characters.
            </p>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary text-sm"
            disabled={busy || !reasonValid || !subjectValid} onClick={() => void save()}>
            {busy ? "Saving…" : "Save rule"}
          </button>
          {saved && <p className="text-xs font-medium text-success">{saved}</p>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-bold">Rules in force</h2>
        {grants === null ? (
          <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
        ) : grants.length === 0 ? (
          <div className="card mt-3 p-6">
            <p className="text-sm text-muted-foreground">
              No rules yet — everybody follows the platform default.
            </p>
          </div>
        ) : (
          <div className="scroller mt-3 overflow-x-auto">
            <table className="w-full min-w-[46rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-3">Applies to</th>
                  <th className="py-2 pr-3">Refund</th>
                  <th className="py-2 pr-3">Set terms</th>
                  <th className="py-2 pr-3">Rail</th>
                  <th className="py-2">Why</th>
                </tr>
              </thead>
              <tbody>
                {grants.map((g) => (
                  <tr key={g.id} className="border-b border-border last:border-0 align-top">
                    <td className="py-2 pr-3">
                      <span className="font-semibold">{g.subjectName}</span>
                      <span className="block text-xs text-muted-foreground">{g.scope.replace("_", " ")}</span>
                    </td>
                    <td className="py-2 pr-3">{g.canInitiate ? "allowed" : "blocked"}</td>
                    <td className="py-2 pr-3">{g.canSetPolicy ? "delegated" : "no"}</td>
                    <td className="py-2 pr-3">
                      {g.defaultRefundRail ?? "inherit"}
                      {g.allowLearnerRailChoice === false && (
                        <span className="block text-xs text-muted-foreground">no choice</span>
                      )}
                    </td>
                    <td className="py-2 text-xs text-muted-foreground">{g.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
