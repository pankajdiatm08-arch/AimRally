"use client";
import { useTerms } from "@/components/terminology/TerminologyProvider";
/**
 * Verification submission.
 *
 * Documents go up first, one request each, and the form only ever holds
 * the returned PATH — the browser never gets a URL to the private bucket,
 * so there is nothing here to leak.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileText, PenLine } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import FileInput from "@/components/ui/FileInput";
import FormError from "@/components/common/FormError";
import { requestApi } from "@/lib/api/client";
import type { PartnerOnboardingMode } from "@/lib/db/types";
import { verificationDocumentsRefusal, type VerificationDocKind } from "@/lib/verification/documentRules";

type Vertical = { key: string; label: string };

type DocKind = VerificationDocKind;

type Uploaded = { kind: DocKind; storagePath: string; sha256?: string; fileName: string };

const SERVICE_STATUS: { value: string; label: string; hint?: string }[] = [
  { value: "selected_not_joined", label: "Selected, not yet joined" },
  { value: "serving", label: "Serving government employee", hint: "Conduct rules may require prior sanction" },
  { value: "retired", label: "Retired from service" },
  { value: "private", label: "Private sector" },
  { value: "student", label: "Student / aspirant" },
];

export default function VerifyForm({
  verticals,
  initialVerticalKey,
  initialServiceStatus,
  applicationContextPrefilled = false,
  mode = "documents",
}: {
  verticals: Vertical[];
  initialVerticalKey?: string | null;
  initialServiceStatus?: string | null;
  applicationContextPrefilled?: boolean;
  /** 306: how tutors join decides which documents are required. */
  mode?: PartnerOnboardingMode;
}) {
  const terms = useTerms();
  const router = useRouter();
  const [claimedTitle, setClaimedTitle] = useState("");
  const [exam, setExam] = useState("");
  const [stage, setStage] = useState("");
  const [verticalKey, setVerticalKey] = useState(
    initialVerticalKey && verticals.some((vertical) => vertical.key === initialVerticalKey)
      ? initialVerticalKey
      : verticals[0]?.key ?? ""
  );
  const [serviceStatus, setServiceStatus] = useState(
    SERVICE_STATUS.some((status) => status.value === initialServiceStatus)
      ? initialServiceStatus!
      : "selected_not_joined"
  );
  const [docs, setDocs] = useState<Uploaded[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const serving = serviceStatus === "serving";
  const strict = mode === "documents";
  const docsRefusal = verificationDocumentsRefusal(mode, docs.map((d) => d.kind));
  const ready = claimedTitle.length >= 3 && exam && stage && verticalKey && docsRefusal === null;
  const trackLabel = verticals.find((vertical) => vertical.key === verticalKey)?.label ?? "";
  const examTrack = /bpsc|ssc|bank|upsc|gate|jee|neet|cuet|bhu|civil|exam/i.test(`${verticalKey} ${trackLabel}`);
  const titlePlaceholder = examTrack
    ? "BPSC 2024 Mains Qualifier"
    : trackLabel ? `${trackLabel} result or role evidence` : "Your result, role or relevant experience";
  const evidenceLabel = examTrack ? "Exam" : trackLabel ? "Area or skill" : "Exam or area";
  const stageLabel = examTrack ? "Stage cleared" : trackLabel ? "Level or role" : "Stage or level";
  const evidencePlaceholder = examTrack ? "BPSC" : trackLabel ? `${trackLabel} or relevant skill` : "Your field or skill";
  const stagePlaceholder = examTrack ? "Mains" : trackLabel ? "Senior QA, 3 years" : "Level or role";

  async function upload(kind: DocKind, file: File) {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("kind", kind);
      form.set("file", file);
      const res = await fetch("/api/verify/upload", { method: "POST", body: form });
      /**
       * ⚠️  `try`/`finally` WITH NO `catch` MADE A 500 COMPLETELY SILENT.
       *
       *     Two ways this threw instead of reporting:
       *
       *     · `res.json()` on a 500 whose body is an HTML error page — the
       *       upload route answered exactly that on every attempt while the
       *       storage seam was routing `pglite` at Supabase.
       *     · `json.error.message` when `error` is absent.
       *
       *     Either rejected the promise, `finally` cleared `busy`, and
       *     **`setError` was never reached** — so the button quietly
       *     re-enabled, no message appeared anywhere, and the user was left
       *     to conclude that clicking Upload does nothing. A broken feature
       *     that says so is a bug report; a broken feature that says nothing
       *     is a person deciding the product is broken and leaving.
       */
      const json = await res.json().catch(() => null);
      if (!json || !json.ok) {
        setError(
          json?.error?.message ??
          `The upload failed (HTTP ${res.status}). Nothing was saved — try again, and tell us if it keeps happening.`
        );
        return;
      }
      setDocs((prev) => [
        ...prev.filter((d) => d.kind !== kind),
        { kind, storagePath: json.data.storagePath, sha256: json.data.sha256, fileName: file.name },
      ]);
    } catch {
      // Network-level failure: the fetch itself never completed.
      setError("Could not reach the server. Nothing was saved.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await requestApi("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          claimedTitle, exam, stage, verticalKey, serviceStatus,
          documents: docs.map(({ kind, storagePath, sha256 }) => ({ kind, storagePath, sha256 })),
        }),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    /* 8 Oct design-system pass: two sections, each saying what it is for, then
       the one primary action. Field ids and order are unchanged. 9 Oct: each
       heading on a brand panel, the fields in a white card on it. */
    <form onSubmit={submit} className="space-y-6">
      <SectionPanel tone="brand" icon={PenLine} title="Your claim" description="What you cleared, written the way it should appear on your profile.">
       <div className="card space-y-5 p-5 sm:p-6">
      {applicationContextPrefilled && (
        <p className="rounded-xl border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
          We carried over the track and service status from your application. Update either if it has changed.
        </p>
      )}
      <div>
        <label className="label" htmlFor="claimedTitle">Claimed title</label>
        <input
          id="claimedTitle"
          className="input"
          value={claimedTitle}
          onChange={(e) => setClaimedTitle(e.target.value)}
          placeholder={titlePlaceholder}
          maxLength={120}
          required
        />
        <p className="mt-1 text-sm text-muted-foreground">
          Write it exactly as it should appear. If approved, it becomes your
          public title and <strong>cannot be edited afterwards</strong>.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="exam">{evidenceLabel}</label>
          <input id="exam" className="input" value={exam}
            onChange={(e) => setExam(e.target.value)} placeholder={evidencePlaceholder} required />
        </div>
        <div>
          <label className="label" htmlFor="stage">{stageLabel}</label>
          <input id="stage" className="input" value={stage}
            onChange={(e) => setStage(e.target.value)} placeholder={stagePlaceholder} required />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="verticalKey">Track</label>
        {/* A bottom sheet on a phone, native from 640px (9 Oct). */}
        <SheetSelect
          id="verticalKey"
          label="Track"
          value={verticalKey}
          onValueChange={setVerticalKey}
          groups={[{ options: verticals.map((v) => ({ value: v.key, label: v.label })) }]}
          required
        />
      </div>

      <fieldset>
        <legend className="label">Service status</legend>
        <div className="space-y-2">
          {SERVICE_STATUS.map((s) => (
            // Each option is a bordered 44px target, tinted when chosen.
            <label
              key={s.value}
              className={`flex min-h-[2.75rem] cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition ${
                serviceStatus === s.value ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:border-primary"
              }`}
            >
              <input
                type="radio"
                name="serviceStatus"
                value={s.value}
                checked={serviceStatus === s.value}
                onChange={() => setServiceStatus(s.value)}
                className="mt-1 h-4 w-4 accent-brand"
              />
              <span>
                <span className="font-semibold">{s.label}</span>
                {s.hint && <span className="block text-sm text-muted-foreground">{s.hint}</span>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {serving && (
        <div className="notice-warning p-4">
          <p className="font-bold">Conduct rules apply to serving government staff.</p>
          <p className="mt-1">
            Most conduct rules restrict paid outside work without prior
            sanction. Upload your sanction letter if you have one. A reviewer
            must confirm this before you can be approved.
          </p>
        </div>
      )}

      </div>
      </SectionPanel>

      <SectionPanel
        tone="brand"
        icon={FileText}
        title="Documents"
        description={strict
          ? "Your result and an identity proof (government ID or the exam's admit card). Only a reviewer ever opens them."
          : "Optional. Each document we check adds a badge to your profile, such as “✓ Identity checked”. Only a reviewer ever opens them."}
      >
      <div className="card space-y-4 p-5 sm:p-6">
        <DocField kind="result" label="Result or marksheet" required={strict}
          uploaded={docs.find((d) => d.kind === "result")} onPick={upload} busy={busy} />
        <DocField kind="admit_card" label="Exam admit card / hall ticket"
          uploaded={docs.find((d) => d.kind === "admit_card")} onPick={upload} busy={busy} />
        <DocField kind="government_id" label="Government photo ID"
          uploaded={docs.find((d) => d.kind === "government_id")} onPick={upload} busy={busy} />
        <DocField kind="work_proof" label="Work proof (offer letter, employee ID or payslip)"
          uploaded={docs.find((d) => d.kind === "work_proof")} onPick={upload} busy={busy} />
        <DocField kind="certificate" label="Certificate"
          uploaded={docs.find((d) => d.kind === "certificate")} onPick={upload} busy={busy} />
        <DocField kind="degree" label="Degree or registration certificate"
          uploaded={docs.find((d) => d.kind === "degree")} onPick={upload} busy={busy} />
        {serving && (
          <DocField kind="sanction_letter" label="Sanction letter (if issued)"
            uploaded={docs.find((d) => d.kind === "sanction_letter")} onPick={upload} busy={busy} />
        )}
        <p className="text-sm text-muted-foreground">
          PDF, JPEG or PNG, up to 5 MB. Hide ID numbers if you like; we never keep
          ID numbers, PAN or bank details.
        </p>
        {docs.length > 0 && docsRefusal && <p className="text-sm text-destructive">{docsRefusal}</p>}
      </div>
      </SectionPanel>

      {error && <FormError>{error}</FormError>}

      <button type="submit" className="btn-primary w-full" disabled={!ready || busy}>
        {busy ? "Working…" : strict ? "Submit for verification" : "Submit for checking"}
      </button>
      <p className="text-sm text-muted-foreground">
        {strict
          ? `Submitting starts a review; it does not make you a ${terms.partnerLower} yet.`
          : "Submitting starts a review of these documents; badges appear on your profile once they are checked."}{" "}
        Your learner account stays as it is either way.
      </p>
    </form>
  );
}

function DocField({
  kind, label, required, uploaded, onPick, busy,
}: {
  kind: DocKind;
  label: string;
  required?: boolean;
  uploaded?: Uploaded;
  onPick: (kind: DocKind, file: File) => Promise<void>;
  busy: boolean;
}) {
  return (
    <div>
      <label className="label" htmlFor={`doc-${kind}`}>
        {label}{required && " *"}
      </label>
      <FileInput
        id={`doc-${kind}`}
        accept="application/pdf,image/jpeg,image/png"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void onPick(kind, file);
        }}
      />
      {uploaded && (
        <p className="mt-1 text-sm font-medium text-success">
          <span aria-hidden>✓ </span>Uploaded: {uploaded.fileName}
        </p>
      )}
    </div>
  );
}
