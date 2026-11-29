"use client";
/**
 * The interactive half of a run report (122): release marks, hand out links,
 * and read the item analysis.
 *
 * ⚠️  SIGNALS ARE SHOWN AS COUNTS AND LABELLED ADVISORY, ON SCREEN. They are
 *     client-reported and spoofable — a browser cannot close another app, see
 *     a second device or stop a phone camera. A creator reading "4 tab
 *     switches" must be told what that is and is not, or the number becomes an
 *     accusation the platform never made.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Copy, Link2, ListChecks, Lock, Unlock, Users } from "lucide-react";
import type { AssessmentRunReport } from "@/lib/db";
import type { ShareLink } from "@/lib/db/repositories/assessmentLinks";
import SkillCredentialIssuer from "@/components/credentials/SkillCredentialIssuer";
import SectionPanel from "@/components/layout/SectionPanel";
import Avatar from "@/components/media/Avatar";
import { copyText } from "@/lib/sharing/copyText";

const pct = (bps: number | null) => (bps == null ? "—" : `${Math.round(bps / 100)}%`);

const SIGNAL_LABEL: Record<string, string> = {
  tab_hidden: "left the tab",
  window_blur: "lost focus",
  fullscreen_exit: "left fullscreen",
  copy_blocked: "copy blocked",
  paste_blocked: "paste blocked",
  context_menu_blocked: "right-click blocked",
  camera_lost: "camera off",
};

export default function RunReportPanels({
  report, links: initialLinks, shareLinksEnabled, skillCredentialsEnabled,
}: {
  report: AssessmentRunReport;
  links: ShareLink[];
  shareLinksEnabled: boolean;
  skillCredentialsEnabled: boolean;
}) {
  const router = useRouter();
  const [links, setLinks] = useState(initialLinks);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [label, setLabel] = useState("");

  const held = report.resultRelease === "on_release" && report.resultsReleasedAt === null;

  async function release() {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/assessments/runs/${report.runId}/release`, { method: "POST" });
      const json = await res.json();
      if (!json.ok) { setError(json.error?.message ?? "Could not release."); return; }
      setConfirmRelease(false);
      router.refresh();
    } finally { setBusy(false); }
  }

  async function createLink() {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/assessments/links", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: report.runId, label: label.trim() || null }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error?.message ?? "Could not create a link."); return; }
      setLabel("");
      router.refresh();
      setLinks((prev) => [
        { ...json.data.link, label: label.trim() || null, enabled: true, expiresAt: null,
          maxUses: null, uses: 0, createdAt: new Date().toISOString() },
        ...prev,
      ]);
    } finally { setBusy(false); }
  }

  async function toggleLink(id: string, enabled: boolean) {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/assessments/links", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, enabled }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error?.message ?? "Could not update the link."); return; }
      setLinks((prev) => prev.map((l) => (l.id === id ? { ...l, enabled } : l)));
    } finally { setBusy(false); }
  }

  async function copy(token: string) {
    const url = `${window.location.origin}/exam/${token}`;
    // A bare `writeText` throws on a non-secure origin or a denied
    // permission, and this button is how a candidate gets their exam link.
    setCopied((await copyText(url)) ? token : `failed:${token}`);
    window.setTimeout(() => setCopied(null), 2400);
  }

  /*
   * 9 Oct colour pass: each section is a tinted SectionPanel, by meaning —
   * held marks are urgent (you have something to do), released ones success,
   * share links forming (an invitation to sit), candidates and questions
   * brand. Their lists and controls are white cards ON the panel.
   */
  return (
    <div className="mt-6 space-y-6">
      {/* ── Releasing marks ── */}
      {report.resultRelease === "on_release" && (
        <SectionPanel
          tone={held ? "urgent" : "success"}
          icon={held ? Lock : Unlock}
          title={held ? "Marks are held" : "Marks released"}
          description={held
            ? <>{report.graded} candidate{report.graded === 1 ? " has" : "s have"} submitted and cannot see their mark yet. Releasing also reveals the answer key.</>
            : "Every candidate can now see their mark and the answer key."}
        >
          {held && (
            !confirmRelease ? (
              <button type="button" className="btn-primary" onClick={() => setConfirmRelease(true)}>
                Release marks
              </button>
            ) : (
              <div className="card border-l-4 border-l-urgent p-4">
                <p className="flex items-start gap-2 text-sm font-semibold text-urgent">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  This cannot be undone.
                </p>
                <div className="mt-3 flex gap-2">
                  <button type="button" className="btn-ghost" onClick={() => setConfirmRelease(false)}>
                    Cancel
                  </button>
                  <button type="button" className="btn-primary" disabled={busy} onClick={() => void release()}>
                    {busy ? "Releasing…" : "Yes, release to everyone"}
                  </button>
                </div>
              </div>
            )
          )}
        </SectionPanel>
      )}

      {/* ── Share links ── */}
      {shareLinksEnabled && (
        <SectionPanel
          tone="forming"
          icon={Link2}
          title="Share links"
          description="Anyone signed in with a link can sit this test. Revoking it stops new starts only."
        >
          <div className="card flex flex-wrap items-end gap-2 p-4">
            <div className="min-w-0 flex-1">
              <label className="label" htmlFor="link-label">Label (optional)</label>
              <input
                id="link-label" className="input" value={label} maxLength={80}
                onChange={(e) => setLabel(e.target.value)} placeholder="Telegram batch"
              />
            </div>
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void createLink()}>
              Create link
            </button>
          </div>

          <ul className="mt-4 space-y-2">
            {links.length === 0 && (
              <li className="rounded-xl border border-border bg-card p-3 text-sm text-foreground">
                No links yet.
              </li>
            )}
            {links.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold">
                    {l.label ?? "Untitled link"}
                    {!l.enabled && <span className="chip ml-2">revoked</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {l.uses} used{l.maxUses != null && ` of ${l.maxUses}`}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className="btn-ghost btn-sm" onClick={() => void copy(l.token)}>
                    {copied === l.token ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                    {copied === l.token
                      ? "Copied"
                      : copied === `failed:${l.token}`
                        ? "Could not copy"
                        : "Copy link"}
                  </button>
                  <button
                    type="button" className="btn-ghost btn-sm" disabled={busy}
                    onClick={() => void toggleLink(l.id, !l.enabled)}
                  >
                    {l.enabled ? "Revoke" : "Re-enable"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      {/* ── Candidates ── */}
      <SectionPanel tone="brand" icon={Users} title="Candidates">
        {report.candidates.length === 0 ? (
          <p className="card p-4 text-sm text-foreground">Nobody has started yet.</p>
        ) : (
          <ul className="card divide-y divide-border px-4">
            {report.candidates.map((c) => (
              <li key={c.attemptId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                {/* A candidate is a person: their lettermark, keyed on their id so
                    they keep one colour everywhere. No seal — learners are not
                    document-verified, and a face never implies one. */}
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={c.name ?? "A learner"} userId={c.learnerId} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{c.name ?? "A learner"}</p>
                    <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      <span>
                        {c.status === "graded"
                          ? `${c.scorePoints}/${c.maxPoints} (${pct(c.scoreBps)})`
                          : "In progress"}
                      </span>
                      {/* Same words as before, now in their colour as well. */}
                      {c.passed === true && <span className="font-semibold text-success">Passed</span>}
                      {c.passed === false && <span className="font-semibold text-urgent">Did not pass</span>}
                    </p>
                    {Object.keys(c.signals).length > 0 && (
                      <p className="mt-1 flex flex-wrap gap-1">
                        {Object.entries(c.signals).map(([kind, count]) => (
                          <span key={kind} className="chip">
                            {SIGNAL_LABEL[kind] ?? kind} ×{count}
                          </span>
                        ))}
                      </p>
                    )}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {c.status === "graded" && (
                    <a href={`/assessments/attempts/${c.attemptId}`} className="btn-ghost btn-sm">
                      Open paper
                    </a>
                  )}
                  {skillCredentialsEnabled && c.status === "graded" && c.passed === true && (
                    <SkillCredentialIssuer attemptId={c.attemptId} candidateName={c.name ?? "Learner"} defaultSkillName={report.title} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {/* Stated ON SCREEN, every time a count is shown (see the header): a
            white card with a solid indigo edge, full-strength text. */}
        {report.candidates.some((c) => Object.keys(c.signals).length > 0) && (
          <p className="mt-3 rounded-xl border border-l-4 border-border border-l-primary bg-card p-3 text-sm text-foreground">
            <strong className="font-bold">These counts are advisory.</strong>{" "}
            A browser cannot see other apps or devices, and a count can be faked.
            They never affect a score and prove nothing on their own.
          </p>
        )}
      </SectionPanel>

      {/* ── Item analysis ── */}
      <SectionPanel
        tone="brand"
        icon={ListChecks}
        title="Your questions"
        description="Out of the candidates who got each question. Papers differ, so that is not everyone."
      >
        <ul className="space-y-2">
          {report.items.map((item) => {
            const hard = item.correctBps != null && item.correctBps < 2500 && item.served >= 3;
            return (
              <li key={item.id} className="rounded-xl border border-border bg-card p-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-sm">
                    <span className="text-muted-foreground">Q{item.sequenceNo}.</span> {item.prompt}
                  </p>
                  <span className={`chip shrink-0 ${hard ? "chip-urgent" : ""}`}>
                    {pct(item.correctBps)}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.correct} of {item.served} correct.
                  {hard && " Worth rereading: it is usually the wording, not the difficulty."}
                </p>
              </li>
            );
          })}
        </ul>
      </SectionPanel>

      {error && (
        <p role="alert" className="card border-destructive/40 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
