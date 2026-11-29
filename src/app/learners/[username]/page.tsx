import { notFound } from "next/navigation";
import { AlertTriangle, Award, Link2 } from "lucide-react";
import CredentialBadge from "@/components/credentials/CredentialBadge";
import SectionPanel from "@/components/layout/SectionPanel";
import { store } from "@/lib/db";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";

export const dynamic = "force-dynamic";

const LABELS: Record<string, string> = {
  exam_result: "Exam result", school: "School education", college: "College or university",
  certification: "Certification", employment: "Employment or apprenticeship",
  course: "Course or long-term training", badge: "Badge or micro-credential", other: "Other evidence",
};

/*
 * The stored kind is a key ("linkedin", "researchgate"). It used to be shown
 * through CSS capitals, which hid that; in sentence case it reads as a typo,
 * so it is named in words — the same words the owner's own editor uses
 * (`LearnerProfileLinksPanel`).
 */
const LINK_KIND_LABELS: Record<string, string> = {
  linkedin: "LinkedIn", credly: "Credly or badge profile", institution: "School or college",
  company: "Company profile", github: "GitHub", kaggle: "Kaggle", youtube: "YouTube",
  researchgate: "ResearchGate", portfolio: "Portfolio", other: "Other professional link",
};

function month(value: string | null) {
  return value ? new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : null;
}

export default async function PublicLearnerPage({ params }: { params: Promise<{ username: string }> }) {
  const runtimeTerms = await getRuntimeTerms();
  const { username } = await params;
  const data = store();
  const [profile, credentials, links] = await Promise.all([
    data.learnerCredentials.publicProfile(username), data.learnerCredentials.publicCredentials(username),
    data.learnerCredentials.publicLinks(username),
  ]);
  if (!profile) notFound();

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-6">
      {/*
        8 Oct design-system pass: one white header card instead of the pastel
        gradient band, which the brief names as exactly the decoration the
        system removes. No avatar yet: `PublicLearnerProfile` carries no user
        id, and a lettermark seeded by anything else would give this person a
        different colour here than everywhere else.

        9 Oct colour pass: an entity page keeps its identity card; the
        sections below it carry the colour, on tinted panels.
      */}
      <header className="card p-6 sm:p-8">
        <p className="eyebrow">Public learner credibility profile</p>
        <h1 className="mt-2 text-3xl font-bold leading-tight sm:text-4xl">{profile.fullName || `@${profile.username}`}</h1>
        {profile.headline && <p className="mt-3 text-lg font-semibold text-foreground">{profile.headline}</p>}
        {profile.summary && <p className="text-content mt-3 max-w-3xl leading-relaxed text-muted-foreground">{profile.summary}</p>}
        {/* Coloured by meaning: published evidence is information (indigo
            tint), the verified count is a proof (solid leaf), membership is a
            plain fact. */}
        <div className="mt-5 flex flex-wrap gap-2">
          <span className="chip-brand px-3 py-1 text-sm">{profile.credentialCount} published item{profile.credentialCount === 1 ? "" : "s"}</span>
          <span className="chip-success px-3 py-1 text-sm">{profile.verifiedCount} verified or endorsed</span>
          <span className="chip px-3 py-1 text-sm">Member since {new Date(profile.joinedAt).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</span>
        </div>
      </header>

      <SectionPanel
        tone="brand"
        icon={Award}
        title="Credentials and learning history"
        description={<>Each label says who checked the claim: the platform, DigiLocker, a reviewer or a {runtimeTerms.partnerLower}. A link alone only proves a page exists.</>}
      >
        {credentials.length === 0 ? <div className="card p-6 text-sm text-muted-foreground">No credentials are currently published.</div> : (
          <div className="grid gap-4 sm:grid-cols-2">
            {credentials.map((item) => (
              <article key={item.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-accent-foreground">{LABELS[item.kind] ?? "Credential"}</p>
                    <h3 className="card-title mt-1">{item.title}</h3>
                    <p className="text-sm text-muted-foreground">{item.issuerName}</p>
                  </div>
                  <CredentialBadge evidenceSource={item.evidenceSource} verificationStatus={item.verificationStatus} verificationMethod={item.verificationMethod} />
                </div>
                {item.resultSummary && <p className="mt-3 text-sm leading-6">{item.resultSummary}</p>}
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  {(item.startedOn || item.completedOn) && <span>{month(item.startedOn) ?? ""}{item.startedOn && item.completedOn ? " – " : ""}{month(item.completedOn) ?? ""}</span>}
                  {item.durationMonths && <span>{item.durationMonths} month{item.durationMonths === 1 ? "" : "s"}</span>}
                  {item.instructorName && <span>Instructor: {item.instructorName}</span>}
                  {item.credentialId && <span>ID: {item.credentialId}</span>}
                </div>
                {item.evidenceUrl && <a href={item.evidenceUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex rounded text-sm font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">Open evidence on {item.evidenceHost ?? "issuer site"}</a>}
              </article>
            ))}
          </div>
        )}
      </SectionPanel>

      {links.length > 0 && (
        <SectionPanel tone="brand" icon={Link2} title="Public links">
          <div className="grid gap-3 sm:grid-cols-2">
            {links.map((link) => (
              <a key={link.id} href={link.url} target="_blank" rel="noreferrer" className="card-interactive group p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-accent-foreground">{LINK_KIND_LABELS[link.kind] ?? link.kind.replaceAll("_", " ")}</p>
                    <h3 className="card-title mt-1 group-hover:text-primary">{link.label}</h3>
                    <p className="mt-1 break-all text-sm text-muted-foreground">{link.host}</p>
                  </div>
                  <span className={`shrink-0 ${link.verificationStatus === "verified" ? "chip-success" : "chip"}`}>{link.verificationStatus === "verified" ? "Link reviewed" : "External link"}</span>
                </div>
              </a>
            ))}
          </div>
        </SectionPanel>
      )}

      {/* A caution the reader acts on (reading the labels), so the orange
          panel; the words are the trust boundary and stay whole. */}
      <SectionPanel tone="urgent" icon={AlertTriangle} title="Interpret this profile carefully">
        <p className="text-sm leading-relaxed text-foreground">“Self-declared” and “external evidence” are not the same as verification. Attendance-backed course certificates do not claim competency, licences or employment eligibility unless an authorised issuer explicitly says so.</p>
      </SectionPanel>
    </div>
  );
}
