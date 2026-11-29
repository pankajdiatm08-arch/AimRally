import Link from "next/link";
import { notFound } from "next/navigation";
import { Award, CheckCircle2, ExternalLink, ShieldCheck, XCircle } from "lucide-react";
import { brand } from "@/config/brand";
import { getConfig } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function SkillCredentialPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const claim = await store().skillCredentials.verify(code);
  if (!claim) notFound();
  const config = await getConfig();
  const pct = `${Math.round(claim.scoreBps / 100)}%`;
  const pass = `${Math.round(claim.passBps / 100)}%`;

  return (
    <div className="mx-auto max-w-3xl py-6">
      <div className={`card overflow-hidden ${claim.valid ? "border-success/30" : "border-destructive/30"}`}>
        <div className={`border-b p-6 ${claim.valid ? "border-success/30 bg-success/10" : "border-destructive/30 bg-destructive/10"}`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="eyebrow">Assessed skill credential</p>
              <h1 className="mt-2 text-3xl font-bold leading-tight">{claim.skillName}</h1>
              {/* Spaced items, not a "·" run (8 Oct). The code is data, so it
                  keeps its capitals. */}
              <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                <span>Credential <span className="font-mono text-foreground">{code.toUpperCase()}</span></span>
                <span>Issued {new Date(claim.issuedAt).toLocaleDateString("en-IN", { day:"numeric", month:"long", year:"numeric" })}</span>
              </p>
            </div>
            <div className={`px-3 py-1 text-sm ${claim.valid ? "chip-success" : "chip border-transparent bg-destructive text-destructive-foreground"}`}>
              {claim.valid ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <XCircle className="h-4 w-4" aria-hidden />}
              {claim.valid ? "Verified" : "Revoked"}
            </div>
          </div>
        </div>

        <div className="space-y-6 p-6">
          <dl className="grid gap-3 sm:grid-cols-3">
            <Stat label="Awarded to" value={claim.learnerName} />
            <Stat label="Assessment score" value={pct} note={`pass mark ${pass}`} />
            {/* The track's label, not its database key ("bpsc"). */}
            <Stat label="Track" value={verticalLabel(config.verticals, claim.verticalKey)} />
          </dl>

          <section>
            <h2 className="flex items-center gap-3 font-bold"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-success text-success-foreground" aria-hidden><Award className="h-5 w-5" /></span> What was demonstrated</h2>
            <p className="mt-2 text-sm text-muted-foreground">{claim.criteriaText}</p>
            <dl className="mt-4 space-y-3 text-sm">
              <Row label="Class" value={claim.sessionTitle} />
              <Row label="Assessment" value={claim.assessmentTitle} />
              <Row label="Project / evidence" value={<a href={claim.evidenceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded font-bold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">{claim.projectTitle}<ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>} />
            </dl>
          </section>

          <section className="rounded-xl border border-l-4 border-primary/20 border-l-primary bg-accent p-4">
            <h2 className="flex items-center gap-3 font-bold text-accent-foreground"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><ShieldCheck className="h-5 w-5" /></span> Learning Partner endorsement</h2>
            <p className="mt-3 text-sm">“{claim.mentorEndorsement}”</p>
            <p className="mt-2 flex flex-wrap gap-x-3 text-sm">
              <span className="font-semibold">{claim.mentorName}</span>
              <span className="text-accent-foreground">{claim.mentorTitle}</span>
            </p>
          </section>

          <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">
            {brand.name} verifies the attendance, assessment result, evidence link and Learning Partner endorsement recorded for this credential. It does not imply endorsement, certification or sponsorship by the Learning Partner&apos;s employer unless that organisation is separately named as an issuer.
          </p>

          {claim.valid && config.flags.enableSkillCredentialOpenBadgePreview === true && (
            <a href={`/api/skill-credentials/${encodeURIComponent(code)}/open-badge`} className="btn-ghost inline-flex" target="_blank" rel="noreferrer">
              Open Badges 3.0 metadata preview
            </a>
          )}
        </div>
      </div>
      <Link href="/certificates" className="btn-ghost mt-5 inline-flex">Certificates & credentials</Link>
    </div>
  );
}

/* 9 Oct colour pass: the three facts on the indigo tint, so the card body is
   not white on white; the outcome header above keeps its own colour. */
function Stat({label,value,note}:{label:string;value:string;note?:string}){return <div className="rounded-xl border border-primary/20 bg-accent p-4"><dt className="eyebrow">{label}</dt><dd className="mt-1 font-bold">{value}</dd>{note&&<p className="text-sm text-muted-foreground">{note}</p>}</div>}
function Row({label,value}:{label:string;value:React.ReactNode}){return <div className="grid gap-1 sm:grid-cols-[150px_1fr]"><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold">{value}</dd></div>}
