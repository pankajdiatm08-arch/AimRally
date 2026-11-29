"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock, Trash2 } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";

/**
 * G3 / F47 — request erasure.
 *
 * ⚠️  A QUEUED DELETION IS NOT A REFUSED ONE, and the whole point of this
 *     component is that the difference is visible. If money is still in
 *     flight the request is ACCEPTED and held until the financial
 *     retention period lapses — it is not rejected, and the person is not
 *     asked to come back later and try again.
 *
 *     Saying "you cannot delete your account" when the truthful answer is
 *     "we have accepted it and it completes on this date" is the version
 *     that generates a complaint to a regulator.
 *
 * Two-step confirm by typing, not a checkbox: this is irreversible, and a
 * checkbox is one mis-click.
 */
export default function DeleteAccount({
  blockers,
  earliestCompletion,
}: {
  /** `detail` is the human sentence; `kind` is the machine reason. */
  blockers: { kind: string; detail: string; until: string | null }[];
  earliestCompletion: string | null;
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{ status: string; earliest: string | null } | null>(null);

  async function request() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/me/deletion", { method: "POST" });
      const json = await res.json();
      if (json.ok) {
        setResult({
          status: json.data.status,
          earliest: json.data.earliestCompletion ?? null,
        });
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not submit that request.");
      }
    } catch {
      setErr("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  const fmt = (d: string | null) =>
    d
      ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })
      : null;

  /* 9 Oct colour pass: the request itself sits on an URGENT panel (it needs
     a deliberate action and cannot be undone); an accepted request turns
     into a SUCCESS panel, because accepted — even queued — is done. */
  if (result) {
    return (
      <SectionPanel
        tone="success"
        icon={CheckCircle2}
        title={result.status === "queued"
          ? "Your deletion request is accepted and queued."
          : "Your deletion request is accepted."}
      >
        <p className="card p-5 text-sm text-foreground">
          {result.earliest
            ? `It completes automatically on or after ${fmt(result.earliest)}. You do not need to ask again.`
            : "It will be processed shortly. You do not need to ask again."}
        </p>
      </SectionPanel>
    );
  }

  return (
    <SectionPanel
      tone="urgent"
      icon={Trash2}
      title="Delete your account"
      description="This erases your profile and personal data. It cannot be undone."
    >
    <div className="card border-l-4 border-l-destructive bg-card p-5">
      {blockers.length > 0 && (
        <div className="notice-warning mb-4 p-4">
          <p className="flex items-start gap-2 font-bold">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            We can accept this now, but it will not complete immediately.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {/*
              ⚠️  `b.kind` IS NOT UNIQUE. A learner with two unfinished
                  classes has two blockers of the same kind, and React
                  warned "Encountered two children with the same key" —
                  which also means it may reuse the wrong <li> when the
                  list changes, so somebody could read the wrong date
                  against the wrong blocker on the screen where they are
                  trying to delete their account.

                  Never photographed until shot 51 existed, because this
                  page had no screenshot. The kind plus its position is
                  unique, and the list is rendered once and never
                  reordered.
            */}
            {blockers.map((b, i) => (
              <li key={`${b.kind}-${i}`}>
                {b.detail}
                {b.until ? ` — held until ${fmt(b.until)}` : ""}
              </li>
            ))}
          </ul>
          <p className="mt-2">
            Law requires us to keep financial records for a period. Your
            request is <strong>queued, not refused</strong>, and completes on
            its own
            {earliestCompletion ? ` from ${fmt(earliestCompletion)}` : ""}.
          </p>
        </div>
      )}

      <label className="label" htmlFor="confirm">
        Type DELETE to confirm
      </label>
      <input
        id="confirm"
        className="input"
        value={confirm}
        autoComplete="off"
        onChange={(e) => setConfirm(e.target.value)}
      />

      <button
        className="btn-danger mt-4"
        onClick={() => void request()}
        disabled={busy || confirm.trim().toUpperCase() !== "DELETE"}
      >
        {busy ? "Submitting…" : "Delete my account"}
      </button>

      {err && <p role="alert" className="notice-error mt-3">{err}</p>}
    </div>
    </SectionPanel>
  );
}
