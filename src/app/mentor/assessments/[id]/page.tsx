import Link from "next/link";
import { notFound } from "next/navigation";
import AssessmentBuilder from "./AssessmentBuilder";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { requireRole } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function AssessmentBuilderPage({ params }: { params: Promise<{ id: string }> }) {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return <div className="card mx-auto max-w-lg p-6 text-center"><h1 className="text-xl font-bold">{runtimeTerms.partner} access required</h1><p className="mt-2 text-sm text-muted-foreground">{guard.message}</p><Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link></div>;
  const config = await getConfig();
  if (config.flags.enableAssessments !== true) notFound();
  const { id } = await params;
  let detail;
  try { detail = await store().assessments.detailForCreator(id); } catch { notFound(); }
  const trackLabel = detail.verticalKey ? verticalLabel(config.verticals, detail.verticalKey) : null;
  return (
    <div className="mx-auto max-w-5xl space-y-6 py-3">
      {/* One header card, as on the class page: the track as its thin rule when
          the test has one, the title, then the facts as chips. The status is
          its own chip in words rather than "· draft" tacked onto the eyebrow. */}
      <header className="card overflow-hidden p-0">
        {detail.verticalKey && trackLabel && (
          <DomainArtwork
            verticalKey={detail.verticalKey}
            verticalLabel={trackLabel}
            category={config.verticals.find((v) => v.key === detail.verticalKey)?.category ?? null}
            rule
          />
        )}
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              {/* The track, as the class page's eyebrow is; "Assessment studio"
                  when the test belongs to none. */}
              <p className="eyebrow">{trackLabel || "Assessment studio"}</p>
              <h1 className="mt-2 break-words text-3xl font-bold leading-tight">{detail.title}</h1>
              {detail.description && <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">{detail.description}</p>}
            </div>
            <Link href="/mentor/assessments" className="btn-ghost">All assessments</Link>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <span className={STATUS_CHIP[detail.status] ?? "chip"}>{STATUS_LABEL[detail.status] ?? detail.status}</span>
            <span className="chip-brand">{CADENCE_LABEL[detail.cadence] ?? detail.cadence}</span>
            <span className="chip">{detail.durationMinutes} min</span>
            <span className="chip">Pass {(detail.passBps / 100).toFixed(0)}%</span>
            <span className="chip">Max {detail.maxAttempts} attempt{detail.maxAttempts === 1 ? "" : "s"}</span>
          </div>
        </div>
      </header>
      <AssessmentBuilder detail={detail} />
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = { draft: "Draft", published: "Published", archived: "Archived" };
// By meaning, as on the studio list, and SOLID: published = reaching learners
// (green), draft = still needs you to act (urgent), archived = finished.
const STATUS_CHIP: Record<string, string> = {
  draft: "chip-urgent",
  published: "chip-success",
  archived: "chip",
};
const CADENCE_LABEL: Record<string, string> = { manual: "Manual runs", daily: "Daily", weekly: "Weekly" };
