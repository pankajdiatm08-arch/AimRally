"use client";
import { useCallback, useEffect, useState } from "react";
import { terms } from "@/config/terminology";

type DelegationRequest = {
  id: string;
  institutionName: string | null;
  institutionVerified: boolean;
  mentorName: string | null;
  mentorTitle: string | null;
  requestReason: string;
  requestedByName: string | null;
  mentorCanSetPolicy: boolean;
};

type Escalation = {
  cohortId: string;
  cohortName: string | null;
  institutionName: string | null;
  sessionId: string;
  sessionTitle: string | null;
  mentorName: string | null;
  mentorIsOwnTeacher: boolean;
  proposedTier: string | null;
  proposedByName: string | null;
  mentorAgreed: boolean;
  institutionAgreed: boolean;
  escalatedByName: string | null;
  escalationReason: string | null;
};

const TIERS = ["flexible", "standard", "strict"] as const;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE TWO THINGS STAFF DECIDE ABOUT REFUND AUTHORITY
 * ═══════════════════════════════════════════════════════════════════════
 *  Both queues came with a decide function and no way to see what was
 *  waiting, so neither could ever be worked.
 *
 *  ⚠️  BOTH ARE `finance` SCOPE, NOT `platform` GENERALLY. These are money
 *      capabilities, and the scope split exists so that the people who
 *      approve credentials are not automatically the people who decide who
 *      may keep a learner's money.
 *
 *  ⚠️  EVERY DECISION CARRIES A REASON THAT THE OTHER SIDE READS. Ten
 *      characters minimum, enforced in the database. A silent refusal is how
 *      an institution concludes the platform is arbitrary.
 */
export default function AuthorityQueues() {
  const [requests, setRequests] = useState<DelegationRequest[]>([]);
  const [escalations, setEscalations] = useState<Escalation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [tiers, setTiers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const [d, e] = await Promise.all([
      fetch("/api/admin/delegation-requests").then((r) => r.json()).catch(() => null),
      fetch("/api/admin/class-terms").then((r) => r.json()).catch(() => null),
    ]);
    if (d?.ok) setRequests(d.data.requests);
    if (e?.ok) setEscalations(e.data.escalated);
    setLoaded(true);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function send(key: string, path: string, body: unknown, okMsg: string) {
    setBusy(key); setErr(""); setMsg("");
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (json.ok) { setMsg(okMsg); await load(); }
      else setErr(json.error?.message ?? "That did not work.");
    } catch {
      setErr("Could not reach the server. Nothing changed.");
    } finally {
      setBusy("");
    }
  }

  if (!loaded) return <p className="mt-6 text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="mt-6 space-y-8">
      {/* ── Delegation ─────────────────────────────────────────────── */}
      <section>
        <h2 className="text-lg font-bold">
          Institutions asking to hand terms to their own {terms.partnerLower}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          By default a college&rsquo;s terms govern its own teachers. These are
          requests to let one of them decide for their own classes instead.
        </p>

        {requests.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Nothing waiting.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {requests.map((r) => (
              <li key={r.id} className="card p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold">{r.institutionName}</h3>
                  {!r.institutionVerified && (
                    <span className="text-xs text-destructive">institution not verified</span>
                  )}
                </div>
                <p className="mt-1 text-sm">
                  for <strong>{r.mentorName}</strong>
                  {r.mentorTitle ? ` — ${r.mentorTitle}` : ""}
                </p>
                <p className="mt-2 rounded-lg bg-paper-soft p-3 text-sm">{r.requestReason}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  asked by {r.requestedByName ?? "an owner"}
                </p>

                {/* ⚠️  Approving something already granted writes an audit row
                        claiming a change that did not happen. */}
                {r.mentorCanSetPolicy && (
                  <p className="notice-warning mt-3 text-xs">
                    This {terms.partnerLower} can already set their own terms.
                    Approving changes nothing.
                  </p>
                )}

                <label className="label mt-3" htmlFor={`reason-${r.id}`}>
                  Why — the institution reads this
                </label>
                <input
                  id={`reason-${r.id}`}
                  className="input"
                  value={reasons[r.id] ?? ""}
                  maxLength={1000}
                  onChange={(e) => setReasons((s) => ({ ...s, [r.id]: e.target.value }))}
                />

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    className="btn-primary text-sm"
                    disabled={busy === r.id || (reasons[r.id] ?? "").trim().length < 10}
                    onClick={() => void send(
                      r.id, "/api/admin/delegation-requests",
                      { requestId: r.id, approve: true, reason: (reasons[r.id] ?? "").trim() },
                      "Approved. They can set their own terms now."
                    )}
                  >
                    Approve
                  </button>
                  <button
                    className="btn-ghost text-sm"
                    disabled={busy === r.id || (reasons[r.id] ?? "").trim().length < 10}
                    onClick={() => void send(
                      r.id, "/api/admin/delegation-requests",
                      { requestId: r.id, approve: false, reason: (reasons[r.id] ?? "").trim() },
                      "Refused, with your reason."
                    )}
                  >
                    Refuse
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Escalated class terms ──────────────────────────────────── */}
      <section>
        <h2 className="text-lg font-bold">Terms disagreements sent to us</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          A college and an independent {terms.partnerLower} who could not agree
          on one class. <strong>Only what was escalated appears here</strong> —
          we do not settle a disagreement nobody brought us.
        </p>

        {escalations.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Nothing waiting.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {escalations.map((e) => {
              const key = `${e.cohortId}:${e.sessionId}`;
              return (
                <li key={key} className="card p-5">
                  <h3 className="font-semibold">{e.sessionTitle ?? "A class"}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {e.institutionName} · {e.cohortName} · with {e.mentorName}
                    {e.mentorIsOwnTeacher ? " (their own teacher)" : " (independent)"}
                  </p>

                  <dl className="mt-3 space-y-1 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">On the table</dt>
                      <dd className="font-bold capitalize">{e.proposedTier ?? "—"}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Proposed by</dt>
                      <dd>{e.proposedByName ?? "—"}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Agreed</dt>
                      <dd>
                        {terms.partnerLower} {e.mentorAgreed ? "yes" : "no"} ·
                        institution {e.institutionAgreed ? "yes" : "no"}
                      </dd>
                    </div>
                  </dl>

                  {e.escalationReason && (
                    <p className="mt-3 rounded-lg bg-paper-soft p-3 text-sm">
                      {e.escalationReason}
                      <span className="mt-1 block text-xs text-muted-foreground">
                        — {e.escalatedByName ?? "one of the two"}
                      </span>
                    </p>
                  )}

                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label" htmlFor={`tier-${key}`}>Settle on</label>
                      <select
                        id={`tier-${key}`}
                        className="input"
                        value={tiers[key] ?? e.proposedTier ?? "standard"}
                        onChange={(ev) => setTiers((s) => ({ ...s, [key]: ev.target.value }))}
                      >
                        {TIERS.map((t) => (
                          <option key={t} value={t} className="capitalize">{t}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="label" htmlFor={`why-${key}`}>Why — both sides read this</label>
                      <input
                        id={`why-${key}`}
                        className="input"
                        value={reasons[key] ?? ""}
                        maxLength={1000}
                        onChange={(ev) => setReasons((s) => ({ ...s, [key]: ev.target.value }))}
                      />
                    </div>
                  </div>

                  <button
                    className="btn-primary mt-3 text-sm"
                    disabled={busy === key || (reasons[key] ?? "").trim().length < 10}
                    onClick={() => void send(
                      key, "/api/admin/class-terms",
                      {
                        cohortId: e.cohortId, sessionId: e.sessionId,
                        tier: tiers[key] ?? e.proposedTier ?? "standard",
                        reason: (reasons[key] ?? "").trim(),
                      },
                      "Settled. Both sides can see the reason."
                    )}
                  >
                    Settle it
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {msg && <p className="text-sm text-success">{msg}</p>}
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
    </div>
  );
}
