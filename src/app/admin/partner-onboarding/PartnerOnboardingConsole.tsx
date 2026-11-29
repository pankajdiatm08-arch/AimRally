"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { PartnerCheckKind, PartnerOnboardingMode } from "@/lib/db/types";
import type { PartnerCheckEvidence, PendingPartnerApplication } from "@/lib/db/repositories/partnerOnboarding";
import {
  PARTNER_CHECK_KINDS, PARTNER_CHECK_LABEL, PARTNER_EVIDENCE, PARTNER_EVIDENCE_LABEL, PARTNER_ONBOARDING_LABEL,
} from "@/lib/mentors/partnerChecks";

type Envelope = { ok: boolean; error?: { message?: string } };

async function send(url: string, method: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as Envelope;
    return res.ok && json.ok ? null : json.error?.message ?? "That did not save. Nothing was changed.";
  } catch {
    return "Could not reach the server. Nothing was changed.";
  }
}

export default function PartnerOnboardingConsole({
  initialMode, pending, tracks,
}: {
  initialMode: PartnerOnboardingMode;
  pending: PendingPartnerApplication[];
  tracks: Array<{ key: string; label: string; proofRequired: boolean }>;
}) {
  const router = useRouter();
  const [mode, setMode] = useState(initialMode);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [check, setCheck] = useState<{ userId: string; kind: PartnerCheckKind; evidence: PartnerCheckEvidence; note: string }>({
    userId: "", kind: "identity", evidence: "admit_card", note: "",
  });

  async function run(action: () => Promise<string | null>, done: string) {
    setBusy(true);
    setMessage(null);
    const error = await action();
    setBusy(false);
    setMessage(error ? { tone: "error", text: error } : { tone: "ok", text: done });
    if (!error) router.refresh();
  }

  const reasonOk = reason.trim().length >= 3;

  return (
    <div className="space-y-5">
      <section className="card p-5" data-partner-onboarding-mode>
        <h2 className="font-bold">How do new tutors join?</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Takes effect on the next sign-up. Tutors already teaching are not affected.
        </p>
        <fieldset className="mt-4 space-y-2">
          <legend className="sr-only">Joining mode</legend>
          {(Object.keys(PARTNER_ONBOARDING_LABEL) as PartnerOnboardingMode[]).map((m) => (
            <label key={m} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${mode === m ? "border-primary bg-primary/5" : "border-border"}`}>
              <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="mt-1 h-4 w-4 accent-brand" />
              <span className="text-sm">{PARTNER_ONBOARDING_LABEL[m]}</span>
            </label>
          ))}
        </fieldset>
        <label className="label mt-4" htmlFor="po-reason">Reason (kept in the audit log)</label>
        <input id="po-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. launch: let tutors start straight away" maxLength={500} />
        <button
          type="button"
          className="btn-primary mt-3"
          disabled={busy || mode === initialMode || !reasonOk}
          onClick={() => void run(() => send("/api/admin/partner-onboarding", "PATCH", { mode, reason }), "Saved. New sign-ups follow the new rule.")}
        >
          Save joining rule
        </button>
      </section>

      <section className="card p-5" data-partner-onboarding-tracks>
        <h2 className="font-bold">Proof required to teach, per track</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Off: anyone who joined can teach here, and learners see only the badges that were checked.
          On: teaching here needs a checked credential for this track. (In &ldquo;Documents&rdquo; mode every track needs one.)
          Uses the reason above.
        </p>
        <ul className="mt-3 divide-y divide-border">
          {tracks.map((t) => (
            <li key={t.key} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="text-sm font-semibold">{t.label}</span>
              {t.key === "general" ? (
                <span className="chip">Always open</span>
              ) : (
                <button
                  type="button"
                  className={t.proofRequired ? "btn-secondary btn-sm" : "btn-ghost btn-sm"}
                  disabled={busy || !reasonOk}
                  aria-pressed={t.proofRequired}
                  onClick={() => void run(
                    () => send("/api/admin/partner-onboarding", "PATCH", { trackKey: t.key, required: !t.proofRequired, reason }),
                    `${t.label}: proof ${t.proofRequired ? "no longer required" : "now required"}.`,
                  )}
                >
                  {t.proofRequired ? "Proof required — turn off" : "No proof needed — require it"}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card p-5" data-partner-onboarding-pending>
        <h2 className="font-bold">Waiting for approval ({pending.length})</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          In &ldquo;Approval&rdquo; mode, tap Approve to let a phone-verified person teach. Someone who sent documents is approved from their submission instead.
        </p>
        {pending.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Nobody is waiting.</p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {pending.map((p) => (
              <li key={p.userId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="min-w-0 text-sm">
                  <span className="font-semibold">{p.fullName ?? "Unnamed"}</span>
                  {p.username && <span className="text-muted-foreground"> · @{p.username}</span>}
                  {!p.phoneVerified && <span className="chip-urgent ml-2">Phone not verified</span>}
                  {p.hasSubmission && <span className="chip ml-2">Sent documents</span>}
                </span>
                <span className="flex gap-2">
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setCheck((c) => ({ ...c, userId: p.userId }))}>
                    Record a check
                  </button>
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    disabled={busy || !p.phoneVerified || mode === "documents"}
                    onClick={() => void run(() => send("/api/admin/partner-onboarding", "POST", { userId: p.userId }), `${p.fullName ?? "Applicant"} can now teach.`)}
                  >
                    Approve
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-5" data-partner-checks-form>
        <h2 className="font-bold">Record what you checked</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Shows on the tutor&apos;s profile as a badge, for example &ldquo;✓ Identity checked&rdquo;. The document itself is never shown.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold sm:col-span-2">
            Tutor&apos;s user ID
            <input className="input mt-1" value={check.userId} onChange={(e) => setCheck({ ...check, userId: e.target.value.trim() })} placeholder="Pick from the list above, or paste their ID" />
          </label>
          <label className="block text-sm font-semibold">
            What you checked
            <select className="input mt-1" value={check.kind} onChange={(e) => setCheck({ ...check, kind: e.target.value as PartnerCheckKind })}>
              {PARTNER_CHECK_KINDS.map((k) => <option key={k} value={k}>{PARTNER_CHECK_LABEL[k]}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold">
            How
            <select className="input mt-1" value={check.evidence} onChange={(e) => setCheck({ ...check, evidence: e.target.value as PartnerCheckEvidence })}>
              {PARTNER_EVIDENCE.map((k) => <option key={k} value={k}>{PARTNER_EVIDENCE_LABEL[k]}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold sm:col-span-2">
            Note for the record (optional, never shown publicly)
            <input className="input mt-1" value={check.note} maxLength={500} onChange={(e) => setCheck({ ...check, note: e.target.value })} placeholder="e.g. roll number matched the official BPSC result list" />
          </label>
        </div>
        <button
          type="button"
          className="btn-primary mt-3"
          disabled={busy || !/^[0-9a-f-]{36}$/i.test(check.userId)}
          onClick={() => void run(
            () => send("/api/admin/partner-checks", "POST", { ...check, note: check.note || undefined }),
            `${PARTNER_CHECK_LABEL[check.kind]} — recorded.`,
          )}
        >
          Record check
        </button>
      </section>

      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={message.tone === "error" ? "notice-error text-sm" : "notice-success text-sm"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
