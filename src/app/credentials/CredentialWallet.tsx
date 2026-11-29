"use client";

import { FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import type {
  Certificate, LearnerCredential, LearnerCredentialKind, LearnerCredentialProfile,
} from "@/lib/db";
import { Award, BadgeCheck, CirclePlus, IdCard, ShieldCheck, UserRound } from "lucide-react";
import CredentialBadge from "@/components/credentials/CredentialBadge";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import { useTerms } from "@/components/terminology/TerminologyProvider";

const KINDS: Array<{ value: LearnerCredentialKind; label: string }> = [
  { value: "exam_result", label: "Exam result" },
  { value: "school", label: "School education" },
  { value: "college", label: "College or university" },
  { value: "certification", label: "Certification" },
  { value: "employment", label: "Employment or apprenticeship" },
  { value: "course", label: "Course or long-term training" },
  { value: "badge", label: "Badge or micro-credential" },
  { value: "other", label: "Other evidence" },
];
const DIGILOCKER_KINDS = KINDS.filter((item) => ["exam_result", "school", "college", "certification", "badge"].includes(item.value));

type ApiEnvelope<T> = { ok: true; data: T } | { ok: false; error?: { message?: string } };

type Props = {
  initialProfile: LearnerCredentialProfile | null;
  initialCredentials: LearnerCredential[];
  certificates: Certificate[];
  username: string | null;
  publicProfilesEnabled: boolean;
  endorsementsEnabled: boolean;
  digiLockerEnabled: boolean;
  digiLockerConfigured: boolean;
};

function value(form: FormData, key: string): string | null {
  const raw = String(form.get(key) ?? "").trim();
  return raw || null;
}

function formatDate(date: string | null) {
  if (!date) return null;
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

export default function CredentialWallet({
  initialProfile, initialCredentials, certificates, username, publicProfilesEnabled,
  endorsementsEnabled, digiLockerEnabled, digiLockerConfigured,
}: Props) {
  const terms = useTerms();
  const [profile, setProfile] = useState(initialProfile);
  const [credentials, setCredentials] = useState(initialCredentials);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<LearnerCredentialKind>("certification");
  // In state because `formEl.reset()` cannot reach a SheetSelect's own state.
  const [dlKind, setDlKind] = useState<LearnerCredentialKind>(DIGILOCKER_KINDS[0]!.value);
  const publicCount = useMemo(() => credentials.filter((item) => item.publicEnabled).length, [credentials]);

  async function json<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    const body = await response.json() as ApiEnvelope<T>;
    if (!response.ok || !body.ok) throw new Error(!body.ok ? body.error?.message || "Request failed" : "Request failed");
    return body.data;
  }

  async function refresh() {
    const data = await json<{ profile: LearnerCredentialProfile | null; credentials: LearnerCredential[] }>("/api/credentials");
    setProfile(data.profile); setCredentials(data.credentials);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("profile"); setError(null); setNotice(null);
    const form = new FormData(event.currentTarget);
    try {
      await json("/api/credentials/profile", { method: "PUT", body: JSON.stringify({
        headline: value(form, "headline"), summary: value(form, "summary"),
        publicEnabled: form.get("publicEnabled") === "on",
      }) });
      await refresh(); setNotice("Credential profile saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save profile."); }
    finally { setBusy(null); }
  }

  async function addCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("create"); setError(null); setNotice(null);
    const formEl = event.currentTarget; const form = new FormData(formEl);
    try {
      await json("/api/credentials", { method: "POST", body: JSON.stringify({
        kind, title: value(form, "title"), issuerName: value(form, "issuerName"),
        fieldOfStudy: value(form, "fieldOfStudy"), resultSummary: value(form, "resultSummary"),
        credentialId: value(form, "credentialId"), evidenceUrl: value(form, "evidenceUrl"),
        startedOn: value(form, "startedOn"), completedOn: value(form, "completedOn"),
        expiresOn: value(form, "expiresOn"), instructorName: value(form, "instructorName"),
        durationMonths: value(form, "durationMonths") ? Number(value(form, "durationMonths")) : null,
        publicEnabled: form.get("publicEnabled") === "on",
      }) });
      formEl.reset(); setKind("certification"); await refresh();
      setNotice("Credential added. External links remain labelled as evidence until reviewed.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add credential."); }
    finally { setBusy(null); }
  }

  async function togglePublic(item: LearnerCredential) {
    setBusy(item.id); setError(null); setNotice(null);
    try {
      await json(`/api/credentials/${item.id}`, { method: "PATCH", body: JSON.stringify({
        title: item.title, issuerName: item.issuerName, fieldOfStudy: item.fieldOfStudy,
        resultSummary: item.resultSummary, credentialId: item.credentialId,
        evidenceUrl: item.evidenceUrl, startedOn: item.startedOn, completedOn: item.completedOn,
        expiresOn: item.expiresOn, instructorName: item.instructorName,
        durationMonths: item.durationMonths, publicEnabled: !item.publicEnabled,
      }) });
      await refresh(); setNotice(!item.publicEnabled ? "Credential published." : "Credential made private.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not change visibility."); }
    finally { setBusy(null); }
  }

  async function remove(item: LearnerCredential) {
    if (!window.confirm(`Delete “${item.title}”? This cannot be undone.`)) return;
    setBusy(item.id); setError(null);
    try { await json(`/api/credentials/${item.id}`, { method: "DELETE" }); await refresh(); setNotice("Credential deleted."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete credential."); }
    finally { setBusy(null); }
  }

  async function requestEndorsement(item: LearnerCredential, form: HTMLFormElement) {
    const values = new FormData(form); setBusy(`endorse:${item.id}`); setError(null); setNotice(null);
    try {
      await json(`/api/credentials/${item.id}/endorsement`, { method: "POST", body: JSON.stringify({
        partnerUsername: value(values, "partnerUsername"), note: value(values, "note"),
      }) });
      form.reset(); await refresh(); setNotice(`Endorsement request sent to the ${terms.partnerLower}.`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not request endorsement."); }
    finally { setBusy(null); }
  }

  async function submitDigiLocker(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("digilocker"); setError(null); setNotice(null);
    const formEl = event.currentTarget; const form = new FormData(formEl);
    try {
      await json("/api/credentials/digilocker", { method: "POST", body: JSON.stringify({
        kind: value(form, "kind"), title: value(form, "title"), issuerName: value(form, "issuerName"),
        resultSummary: value(form, "resultSummary"), credentialId: value(form, "credentialId"),
        documentUri: value(form, "documentUri"), issuerId: value(form, "issuerId"),
        documentType: value(form, "documentType"), completedOn: value(form, "completedOn"),
        publicEnabled: form.get("publicEnabled") === "on", consented: form.get("consented") === "on",
      }) });
      formEl.reset(); setDlKind(DIGILOCKER_KINDS[0]!.value); await refresh(); setNotice("DigiLocker evidence submitted for verification.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit DigiLocker evidence."); }
    finally { setBusy(null); }
  }

  /*
   * 9 Oct colour pass: every section on a tinted panel, white cards inside.
   * Leaf where the section holds things you have EARNED (your evidence, your
   * certificates) once there is something in it; indigo while it is empty or
   * when it is a working form. Whole class strings only.
   */
  return (
    <div className="space-y-8">
      {(error || notice) && <div aria-live="polite" className={error ? "notice-error" : "notice-success"}>{error || notice}</div>}

      <SectionPanel
        tone="brand"
        icon={UserRound}
        title="Control what other people can verify"
        description="Your email, phone, review notes and private items are never published. You choose the profile and each item separately."
      >
      <div className="grid gap-5 lg:grid-cols-[1fr_0.72fr]">
        <form onSubmit={saveProfile} className="card p-6">
          <h3 className="text-base font-bold">Credibility profile</h3>
          <label className="label mt-4" htmlFor="credential-headline">Headline</label>
          <input id="credential-headline" name="headline" className="input" defaultValue={profile?.headline ?? ""} placeholder="Data analyst preparing for product analytics roles" maxLength={160} />
          <label className="label mt-4" htmlFor="credential-summary">About your learning journey</label>
          <textarea id="credential-summary" name="summary" className="input min-h-28" defaultValue={profile?.summary ?? ""} maxLength={1200} placeholder="Focus on outcomes, domains and publicly shareable experience." />
          <label className={`mt-4 flex items-start gap-3 rounded-xl border p-3 text-sm ${publicProfilesEnabled ? "border-input" : "border-border bg-muted text-muted-foreground"}`}>
            <input type="checkbox" name="publicEnabled" defaultChecked={profile?.publicEnabled === true} disabled={!publicProfilesEnabled} className="mt-1" />
            <span><strong>Publish my credibility profile</strong><br />{publicProfilesEnabled ? "Only credentials you separately mark public will appear." : "Public profiles are not open yet."}</span>
          </label>
          <button className="btn-primary mt-5" disabled={busy === "profile"}>{busy === "profile" ? "Saving…" : "Save profile"}</button>
        </form>

        <aside className="card p-6">
          <h3 className="text-base font-bold">Your public link</h3>
          {profile?.publicEnabled && username ? (
            <>
              <p className="mt-2 text-sm text-muted-foreground">{publicCount} credential{publicCount === 1 ? "" : "s"} currently published.</p>
              <Link href={`/learners/${username}`} className="btn-ghost mt-4 inline-flex">View public profile</Link>
            </>
          ) : <p className="mt-2 text-sm text-muted-foreground">Save a username, then publish your profile when you are ready to share it with a college, employer, client or {terms.partnerLower}.</p>}
          <div className="mt-5 flex items-start gap-3 rounded-xl border border-l-4 border-primary/20 border-l-primary bg-accent p-4 text-sm text-accent-foreground">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><ShieldCheck className="h-5 w-5" /></span>
            <p><strong>Trust labels are never hidden.</strong> A pasted link is marked “external evidence”, not “verified”. Platform certificates, reviewed evidence, DigiLocker and {terms.partnerLower} endorsements each carry their own label.</p>
          </div>
        </aside>
      </div>
      </SectionPanel>

      <SectionPanel tone="brand" icon={CirclePlus} title="Add evidence" description="An exam, education, work, course or certification, one at a time. It stays private until you publish it.">
        <form id="add-credential" onSubmit={addCredential} className="card grid gap-4 p-6 sm:grid-cols-2">
          <div><label className="label" htmlFor="credential-kind">Type</label><SheetSelect id="credential-kind" name="kind" label="Type" value={kind} onValueChange={(next) => setKind(next as LearnerCredentialKind)} groups={[{ options: KINDS }]} /></div>
          <div><label className="label" htmlFor="credential-title">Title</label><input id="credential-title" name="title" required minLength={3} maxLength={180} className="input" placeholder="B.Tech in Electrical Engineering" /></div>
          <div><label className="label" htmlFor="credential-issuer">Issuer, school, college or company</label><input id="credential-issuer" name="issuerName" required minLength={2} maxLength={180} className="input" placeholder="Example University" /></div>
          <div><label className="label" htmlFor="credential-field">Field or domain</label><input id="credential-field" name="fieldOfStudy" maxLength={180} className="input" placeholder="Electrical engineering" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="credential-result">Result or outcome</label><textarea id="credential-result" name="resultSummary" maxLength={500} className="input min-h-20" placeholder="Score, grade, responsibilities or publicly shareable outcome." /></div>
          <div><label className="label" htmlFor="credential-id">Credential ID</label><input id="credential-id" name="credentialId" maxLength={180} className="input" placeholder="Optional certificate or badge ID" /></div>
          <div><label className="label" htmlFor="credential-url">Evidence link</label><input id="credential-url" name="evidenceUrl" type="url" inputMode="url" className="input" placeholder="https://linkedin.com/… or issuer verification link" /></div>
          <div><label className="label" htmlFor="credential-started">Started</label><input id="credential-started" name="startedOn" type="date" className="input" /></div>
          <div><label className="label" htmlFor="credential-completed">Completed</label><input id="credential-completed" name="completedOn" type="date" className="input" /></div>
          <div><label className="label" htmlFor="credential-expiry">Expires</label><input id="credential-expiry" name="expiresOn" type="date" className="input" /></div>
          <div><label className="label" htmlFor="credential-instructor">Instructor or supervisor</label><input id="credential-instructor" name="instructorName" maxLength={180} className="input" placeholder={kind === "course" ? `Name of the ${terms.partnerLower} or instructor` : "Optional"} /></div>
          <div><label className="label" htmlFor="credential-duration">Duration in months</label><input id="credential-duration" name="durationMonths" type="number" min={1} max={240} className="input" placeholder="6" /></div>
          <label className={`flex items-center gap-2 rounded-xl border p-3 text-sm ${publicProfilesEnabled ? "border-input" : "border-border bg-muted text-muted-foreground"}`}><input name="publicEnabled" type="checkbox" disabled={!publicProfilesEnabled} /> Publish this item</label>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3"><button className="btn-primary" disabled={busy === "create"}>{busy === "create" ? "Adding…" : "Add credential"}</button><span className="text-sm text-muted-foreground">Do not add confidential employer or client material.</span></div>
        </form>
      </SectionPanel>

      <SectionPanel
        tone={credentials.length === 0 ? "brand" : "success"}
        icon={BadgeCheck}
        title="Your evidence and trust status"
        actions={<Link href="/certificates" className="btn-ghost btn-sm">Verify a platform certificate</Link>}
      >
        {credentials.length === 0 ? (
          <div className="card p-6 text-sm">
            <p className="text-foreground">No credentials yet. Start with one item that helps another person understand your background.</p>
            <p className="mt-1 text-muted-foreground">For example, your Class 12 result or a course you finished.</p>
            {/* The form, not `#credential-kind`: below 640px that select is
                `display:none` (a SheetSelect), and a fragment cannot scroll to
                an element with no box. */}
            <a href="#add-credential" className="btn-ghost btn-sm mt-4 inline-flex">Add your first item</a>
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {credentials.map((item) => (
              <article key={item.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-semibold text-accent-foreground">{KINDS.find((kindItem) => kindItem.value === item.kind)?.label}</p><h3 className="card-title mt-1">{item.title}</h3><p className="text-sm text-muted-foreground">{item.issuerName}</p></div><CredentialBadge evidenceSource={item.evidenceSource} verificationStatus={item.verificationStatus} verificationMethod={item.verificationMethod} /></div>
                {item.resultSummary && <p className="mt-3 text-sm">{item.resultSummary}</p>}
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">{(item.startedOn || item.completedOn) && <span>{formatDate(item.startedOn) ?? ""}{item.startedOn && item.completedOn ? " – " : ""}{formatDate(item.completedOn) ?? ""}</span>}{item.durationMonths && <span>{item.durationMonths} month{item.durationMonths === 1 ? "" : "s"}</span>}{item.credentialId && <span>ID: {item.credentialId}</span>}</div>
                {item.evidenceUrl && <a href={item.evidenceUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex rounded text-sm font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">Open evidence on {item.evidenceHost ?? "external site"}</a>}
                {item.reviewerNote && <p className="notice-info mt-3"><strong>Private review note:</strong> {item.reviewerNote}</p>}
                <div className="mt-4 flex flex-wrap gap-2"><button type="button" className="btn-ghost btn-sm" disabled={busy === item.id || !publicProfilesEnabled} onClick={() => togglePublic(item)}>{item.publicEnabled ? "Make private" : "Publish"}</button><button type="button" className="btn-danger btn-sm" disabled={busy === item.id} onClick={() => remove(item)}>Delete</button></div>
                {item.kind === "course" && endorsementsEnabled && item.verificationMethod !== "partner_endorsement" && (
                  <form className="mt-4 rounded-xl border border-l-4 border-primary/20 border-l-primary bg-accent p-4" onSubmit={(event) => { event.preventDefault(); void requestEndorsement(item, event.currentTarget); }}>
                    <p className="text-sm font-bold text-accent-foreground">Ask the instructor to endorse this course</p><p className="mt-1 text-sm text-foreground">This confirms only that this {terms.partnerLower} taught the named course. It does not verify other qualifications or employment.</p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2"><label className="sr-only" htmlFor={`endorsement-partner-${item.id}`}>{terms.partner} username</label><input id={`endorsement-partner-${item.id}`} name="partnerUsername" required className="input" placeholder={`${terms.partner} username`} /><label className="sr-only" htmlFor={`endorsement-note-${item.id}`}>Optional endorsement context</label><input id={`endorsement-note-${item.id}`} name="note" maxLength={500} className="input" placeholder="Optional context" /></div>
                    <button className="btn-secondary btn-sm mt-3" disabled={busy === `endorse:${item.id}`}>Request endorsement</button>
                  </form>
                )}
              </article>
            ))}
          </div>
        )}
      </SectionPanel>

      <SectionPanel
        tone={certificates.length === 0 ? "brand" : "success"}
        icon={Award}
        title="Attendance-backed certificates"
        description="Issued from recorded attendance, and anyone can check them. They certify attendance, not ability."
      >
        {certificates.length === 0 ? (
          <div className="card p-5 text-sm">
            <p className="text-foreground">No platform certificates yet. Attend a class and its attendance certificate appears here, ready to share.</p>
            <Link href="/discover" className="btn-ghost btn-sm mt-3 inline-flex">Find a class</Link>
          </div>
        ) : <ul className="grid gap-3 sm:grid-cols-2">{certificates.map((certificate) => <li key={certificate.id} data-domain={inferDomainFamily({ key: certificate.verticalKey })} style={domainStyle(inferDomainFamily({ key: certificate.verticalKey }), certificate.verticalKey)} className="card-domain p-4"><p className="card-title">{certificate.sessionTitle}</p><p className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted-foreground"><span>{certificate.mentorName}</span><span>{new Date(certificate.sessionDate).toLocaleDateString("en-IN")}</span></p><p className="mt-2 text-sm">Verification code <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{certificate.code}</code></p></li>)}</ul>}
      </SectionPanel>

      <SectionPanel
        tone="brand"
        icon={IdCard}
        title="DigiLocker"
        description={!digiLockerEnabled
          ? "Checking documents through DigiLocker is not open yet."
          : digiLockerConfigured
            ? "Share a DigiLocker document to have it verified. It stays private until you publish it."
            : "A reviewer checks the DigiLocker reference you share. It is not an automatic DigiLocker check."}
      >
        {digiLockerEnabled && (
          <form onSubmit={submitDigiLocker} className="card grid gap-4 p-6 sm:grid-cols-2">
            <div><label className="label" htmlFor="dl-kind">Type</label><SheetSelect id="dl-kind" name="kind" label="Type" value={dlKind} onValueChange={(next) => setDlKind(next as LearnerCredentialKind)} groups={[{ options: DIGILOCKER_KINDS }]} /></div>
            <div><label className="label" htmlFor="dl-title">Title</label><input id="dl-title" name="title" required className="input" /></div>
            <div><label className="label" htmlFor="dl-issuer">Issuer</label><input id="dl-issuer" name="issuerName" required className="input" /></div>
            <div><label className="label" htmlFor="dl-uri">DigiLocker document URI/reference</label><input id="dl-uri" name="documentUri" required className="input" autoComplete="off" /></div>
            <div><label className="label" htmlFor="dl-issuer-id">Issuer ID</label><input id="dl-issuer-id" name="issuerId" className="input" /></div>
            <div><label className="label" htmlFor="dl-type">Document type</label><input id="dl-type" name="documentType" className="input" /></div>
            <div><label className="label" htmlFor="dl-completed">Issue/completion date</label><input id="dl-completed" name="completedOn" type="date" className="input" /></div>
            <div><label className="label" htmlFor="dl-result">Result summary</label><input id="dl-result" name="resultSummary" className="input" /></div>
            <label className="flex items-start gap-2 rounded-xl border border-input p-3 text-sm sm:col-span-2"><input type="checkbox" name="consented" required className="mt-1" /><span>I consent to the platform using this reference only to verify the named credential. It remains private until I separately publish the credential.</span></label>
            <button className="btn-primary sm:col-span-2 sm:w-fit" disabled={busy === "digilocker"}>Submit for review</button>
          </form>
        )}
      </SectionPanel>
    </div>
  );
}
