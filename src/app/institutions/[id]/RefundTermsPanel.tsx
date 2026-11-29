"use client";
import { useCallback, useEffect, useState } from "react";
import { ReceiptText } from "lucide-react";
import { terms } from "@/config/terminology";
import Avatar from "@/components/media/Avatar";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";

type Policy = {
  allowedTiers: string[];
  requiredTier: string | null;
  setByName: string | null;
  reason: string | null;
  updatedAt: string | null;
};

type Mentor = {
  userId: string;
  fullName: string | null;
  verifiedTitle: string | null;
  status: "invited" | "active" | "declined" | "removed";
  invitedAt: string | null;
  canSetOwnTerms: boolean;
};

type Request = {
  id: string;
  mentorId: string;
  mentorName: string | null;
  status: "pending" | "approved" | "refused" | "withdrawn";
  requestReason: string;
  decisionReason: string | null;
  decidedAt: string | null;
};

const TIERS = ["flexible", "standard", "strict"] as const;

const TIER_HINT: Record<string, string> = {
  flexible: "Full refund up to shortly before the class",
  standard: "Reducing refund as the class approaches",
  strict: "Little or nothing back close to the class",
};

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO SETS THE REFUND TERMS FOR THIS INSTITUTION'S STUDENTS
 * ═══════════════════════════════════════════════════════════════════════
 *  Three things 157 and 158 built and never gave a screen: the institution's
 *  own policy, its own teachers, and asking staff to let one of them set
 *  their own terms. They are one panel because they are one decision — a
 *  college choosing what its students are sold under — and splitting them
 *  across three pages is how somebody ends up setting a policy without
 *  realising an affiliated teacher can override part of it.
 *
 *  ⚠️  THE PANEL LEADS WITH WHAT IT CANNOT CHANGE. Non-delivery is refunded
 *      in full regardless, and no setting here touches that. Stating it first
 *      is the difference between a college understanding the boundary and a
 *      college discovering it during a complaint.
 */
export default function RefundTermsPanel({
  institutionId,
  isOwner,
}: {
  institutionId: string;
  /** Only an owner may claim a teacher or ask for a delegation. */
  isOwner: boolean;
}) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [mentors, setMentors] = useState<Mentor[]>([]);
  const [requests, setRequests] = useState<Request[]>([]);
  const [loaded, setLoaded] = useState(false);

  const [allowed, setAllowed] = useState<string[]>([]);
  const [required, setRequired] = useState<string>("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [username, setUsername] = useState("");
  const [askFor, setAskFor] = useState<string | null>(null);
  const [askReason, setAskReason] = useState("");

  const load = useCallback(async () => {
    const [p, m, r] = await Promise.all([
      fetch(`/api/institutions/${institutionId}/refund-policy`).then((x) => x.json()).catch(() => null),
      fetch(`/api/institutions/${institutionId}/mentors`).then((x) => x.json()).catch(() => null),
      fetch(`/api/institutions/${institutionId}/delegation`).then((x) => x.json()).catch(() => null),
    ]);
    if (p?.ok) {
      setPolicy(p.data.policy);
      // Seed the form from what is in force, so "save" without touching
      // anything is a no-op rather than a silent narrowing to nothing.
      // No policy saved yet: start from the two learner-friendly tiers, never
      // with "Strict" ticked (outside review, 9 Oct) — an institution that
      // saves without reading must not have opted its own students into the
      // harshest terms. Choosing Strict is a deliberate tick.
      setAllowed(p.data.policy?.allowedTiers ?? TIERS.filter((t) => t !== "strict"));
      setRequired(p.data.policy?.requiredTier ?? "");
    }
    if (m?.ok) setMentors(m.data.mentors);
    if (r?.ok) setRequests(r.data.requests);
    setLoaded(true);
  }, [institutionId]);

  useEffect(() => { void load(); }, [load]);

  async function send(path: string, init: RequestInit, okMsg: string) {
    setBusy(true); setErr(""); setMsg("");
    try {
      const res = await fetch(path, {
        headers: { "Content-Type": "application/json" }, ...init,
      });
      const json = await res.json();
      if (json.ok) { setMsg(okMsg); await load(); return true; }
      setErr(json.error?.message ?? "That did not work.");
      return false;
    } catch {
      setErr("Could not reach the server. Nothing changed.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Unticking the REQUIRED tier clears the requirement too (found 9 Oct): the
  // select fell back to showing "Any" while `required` kept the hidden tier,
  // and Save sent a requirement the screen no longer displayed.
  const toggleTier = (t: string) => {
    const removing = allowed.includes(t);
    setAllowed((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
    if (removing && required === t) setRequired("");
  };

  /*
   * 9 Oct colour pass: refund terms are money, so this is the CALM treatment
   * — the brand tint with a solid 6px indigo edge, as the calm page band is —
   * with white cards on it. No track decoration on a money surface.
   */
  if (!loaded) {
    return (
      <SectionPanel tone="brand" icon={ReceiptText} title="Refund terms for your students" className={CALM_PANEL}>
        <p className="card p-4 text-sm text-foreground">Loading refund terms…</p>
      </SectionPanel>
    );
  }

  const activeMentors = mentors.filter((m) => m.status === "active");
  const pendingMentors = mentors.filter((m) => m.status === "invited");
  const openRequests = requests.filter((r) => r.status === "pending");

  return (
    <SectionPanel tone="brand" icon={ReceiptText} title="Refund terms for your students" className={CALM_PANEL}>
      {/* The boundary, before any control that might look like it moves it. */}
      <p className="notice-warning text-sm">
        If a class does not happen, students get the full amount back. Nothing
        here changes that.
      </p>

      {/* ── The institution's own policy ─────────────────────────────── */}
      <div className="card mt-4 p-5">
        <h3 className="font-semibold">What your students may be sold under</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Only classes with these refund terms are shown to your cohorts. You
          can be stricter than the platform, never looser.
        </p>

        <div className="mt-4 space-y-2">
          {TIERS.map((t) => (
            <label key={t} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-[:checked]:border-primary">
              <input
                type="checkbox"
                className="mt-1"
                checked={allowed.includes(t)}
                onChange={() => toggleTier(t)}
              />
              <span>
                <span className="block text-sm font-bold capitalize">{t}</span>
                <span className="block text-xs text-muted-foreground">{TIER_HINT[t]}</span>
              </span>
            </label>
          ))}
        </div>

        <label className="label mt-4" htmlFor="required-tier">
          Require one specifically (optional)
        </label>
        {/* A bottom sheet on a phone, the native select from 640px up
            (SheetSelect). The tier is capitalised in its label, since the old
            option's `capitalize` class cannot reach the sheet. */}
        <SheetSelect
          id="required-tier"
          label="Require one specifically (optional)"
          value={required}
          onValueChange={setRequired}
          groups={[{ options: [
            { value: "", label: "Any of the above is fine" },
            ...allowed.map((t) => ({ value: t, label: `${t.charAt(0).toUpperCase()}${t.slice(1)} only` })),
          ] }]}
        />

        <label className="label mt-4" htmlFor="policy-reason">Why — kept on the record</label>
        <input
          id="policy-reason"
          className="input"
          value={reason}
          maxLength={1000}
          placeholder="Matches the refund rules in our published fee schedule"
          onChange={(e) => setReason(e.target.value)}
        />

        <button
          className="btn-primary mt-4"
          disabled={busy || allowed.length === 0 || reason.trim().length < 10}
          onClick={() => void send(
            `/api/institutions/${institutionId}/refund-policy`,
            {
              method: "PUT",
              body: JSON.stringify({
                allowedTiers: allowed,
                requiredTier: required === "" ? null : required,
                reason: reason.trim(),
              }),
            },
            "Saved. It applies to classes attached from now on."
          )}
        >
          {busy ? "Saving…" : "Save these terms"}
        </button>

        {allowed.length === 0 && (
          <p className="mt-2 text-xs text-destructive">
            Allow at least one — with none, no class could be shown to your
            students at all.
          </p>
        )}

        {policy && (
          <p className="mt-3 text-xs text-muted-foreground">
            In force: {policy.allowedTiers.join(", ")}
            {policy.requiredTier ? ` · ${policy.requiredTier} required` : ""}
            {policy.setByName ? ` · set by ${policy.setByName}` : ""}
          </p>
        )}
      </div>

      {/* ── The institution's own teachers ───────────────────────────── */}
      <div className="card mt-4 p-5">
        <h3 className="font-semibold">Your own {terms.partnersLower}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Your terms then apply to their classes for your cohorts.{" "}
          <strong>They have to agree.</strong>
        </p>

        {activeMentors.length === 0 && pendingMentors.length === 0 && (
          <p className="mt-3 text-sm text-muted-foreground">
            Nobody yet. An independent {terms.partnerLower} keeps their own
            terms, agreed per class.
          </p>
        )}

        {mentors.filter((m) => m.status !== "removed" && m.status !== "declined").length > 0 && (
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border">
            {mentors.filter((m) => m.status !== "removed" && m.status !== "declined").map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 p-3">
                {/* The teacher as a face: the seal only from a document review
                    (`verifiedTitle`), never from having a photograph. */}
                <span className="flex min-w-0 items-center gap-3">
                  <Avatar
                    name={m.fullName ?? "A partner"}
                    userId={m.userId}
                    size="sm"
                    verified={Boolean(m.verifiedTitle)}
                    verifiedTitle={m.verifiedTitle}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold">{m.fullName ?? "A partner"}</span>
                    {m.verifiedTitle && (
                      <span className="block text-xs text-muted-foreground">{m.verifiedTitle}</span>
                    )}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <span className={`text-xs ${m.status === "active" ? "text-success" : "text-muted-foreground"}`}>
                    {m.status === "active" ? "agreed" : "waiting for their answer"}
                  </span>
                  {m.canSetOwnTerms && (
                    <span className="text-xs text-muted-foreground">· sets their own terms</span>
                  )}
                  {isOwner && (
                    <button
                      className="btn-ghost text-xs"
                      disabled={busy}
                      onClick={() => void send(
                        `/api/institutions/${institutionId}/mentors?userId=${m.userId}`,
                        { method: "DELETE" },
                        "Removed. Their past classes keep the terms they were sold under."
                      )}
                    >
                      Remove
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}

        {isOwner && (
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <div className="min-w-[200px] flex-1">
              <label className="label" htmlFor="mentor-username">Their username</label>
              <input
                id="mentor-username"
                className="input"
                value={username}
                maxLength={40}
                placeholder="anita"
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>
            <button
              className="btn-ghost"
              disabled={busy || username.trim().length < 3}
              onClick={async () => {
                const okay = await send(
                  `/api/institutions/${institutionId}/mentors`,
                  { method: "POST", body: JSON.stringify({ username: username.trim() }) },
                  "Asked. They decide whether to accept."
                );
                if (okay) setUsername("");
              }}
            >
              Ask them
            </button>
          </div>
        )}
      </div>

      {/* ── Delegation ───────────────────────────────────────────────── */}
      {isOwner && activeMentors.length > 0 && (
        <div className="card mt-4 p-5">
          <h3 className="font-semibold">Let one of them set their own terms</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Your terms apply to your own {terms.partnersLower} by default. Ask
            us to let one set their own; we always give a reason.
          </p>

          {openRequests.length > 0 && (
            <ul className="mt-3 space-y-2">
              {openRequests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-dashed border-border p-3">
                  <span className="text-sm">
                    <strong>{r.mentorName}</strong> — waiting for an answer
                  </span>
                  <button
                    className="btn-ghost text-xs"
                    disabled={busy}
                    onClick={() => void send(
                      `/api/institutions/${institutionId}/delegation?requestId=${r.id}`,
                      { method: "DELETE" },
                      "Withdrawn."
                    )}
                  >
                    Withdraw
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4">
            <label className="label" htmlFor="delegate-who">Who</label>
            <SheetSelect
              id="delegate-who"
              label="Who"
              value={askFor ?? ""}
              onValueChange={(next) => setAskFor(next || null)}
              groups={[{ options: [
                { value: "", label: `Choose one of your own ${terms.partnersLower}` },
                ...activeMentors
                  .filter((m) => !m.canSetOwnTerms && !openRequests.some((r) => r.mentorId === m.userId))
                  .map((m) => ({ value: m.userId, label: m.fullName ?? "A partner" })),
              ] }]}
            />

            <label className="label mt-3" htmlFor="delegate-why">Why — we read this</label>
            <input
              id="delegate-why"
              className="input"
              value={askReason}
              maxLength={1000}
              placeholder="She runs her own evening batch alongside ours and prices it separately"
              onChange={(e) => setAskReason(e.target.value)}
            />

            <button
              className="btn-ghost mt-3"
              disabled={busy || !askFor || askReason.trim().length < 10}
              onClick={async () => {
                const okay = await send(
                  `/api/institutions/${institutionId}/delegation`,
                  { method: "POST", body: JSON.stringify({ mentorId: askFor, reason: askReason.trim() }) },
                  "Asked. You will see the answer here."
                );
                if (okay) { setAskFor(null); setAskReason(""); }
              }}
            >
              Ask
            </button>
          </div>

          {/* Decided requests, with the reason we gave. 158 requires ten
              characters of it precisely because the college reads it. */}
          {requests.filter((r) => r.status !== "pending").length > 0 && (
            <ul className="mt-4 space-y-2 border-t border-border pt-4">
              {requests.filter((r) => r.status !== "pending").map((r) => (
                <li key={r.id} className="text-sm">
                  <strong>{r.mentorName}</strong> —{" "}
                  <span className={r.status === "approved" ? "text-success" : "text-muted-foreground"}>
                    {r.status}
                  </span>
                  {r.decisionReason && (
                    <span className="block text-xs text-muted-foreground">{r.decisionReason}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {msg && <p className="notice-success mt-3">{msg}</p>}
      {err && <p role="alert" className="notice-error mt-3">{err}</p>}
    </SectionPanel>
  );
}

// The calm treatment as whole utility strings (never assembled): a solid
// 6px indigo left edge over the brand panel's tint, matching `.page-head-calm`.
const CALM_PANEL = "border-l-[6px] border-l-primary";
