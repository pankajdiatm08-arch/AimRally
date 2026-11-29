import Link from "next/link";
import { notFound } from "next/navigation";
import { ChartColumn } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import SectionPanel from "@/components/layout/SectionPanel";
import RunReportPanels from "@/components/assessments/RunReportPanels";
import { requireRole } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const metadata = { title: "Test report" };
export const dynamic = "force-dynamic";

/**
 * The creator's report for one run (122): how it went, who sat it, and which
 * of their own questions did not work.
 *
 * ⚠️  ITEM ANALYSIS IS THE PART THEY LEARN FROM. A question 8% of candidates
 *     got right is usually badly worded rather than hard, and no per-candidate
 *     score tells them that.
 */
export default async function RunReportPage({ params }: { params: Promise<{ runId: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) notFound();

  const config = await getConfig();
  if (config.flags.enableAssessments !== true) notFound();

  const { runId } = await params;
  let report;
  // Creator-only is enforced inside the RPC, so a stranger's runId 404s here
  // rather than rendering an empty shell.
  try { report = await store().assessments.runReport(runId); } catch { notFound(); }

  const links = config.flags.enableAssessmentShareLinks === true
    ? await store().assessmentLinks.forRun(runId).catch(() => [])
    : [];

  const pct = (bps: number) => `${Math.round(bps / 100)}%`;

  return (
    <div className="mx-auto max-w-4xl px-4 py-4">
      <header className="card p-5 sm:p-6">
        <p className="eyebrow">Test report</p>
        <h1 className="mt-2 break-words text-2xl font-bold leading-tight sm:text-3xl">{report.title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Closes <SessionTime utc={report.closesAt} canonicalTz="Asia/Kolkata" />
        </p>
      </header>

      {/* 9 Oct colour pass: the entity header above stays a card; the counts
          sit as white cards on a brand panel, not on the grey canvas. */}
      <SectionPanel tone="brand" icon={ChartColumn} title="How it went" className="mt-5">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Assigned" value={String(report.assigned)} />
          <Stat label="Submitted" value={String(report.graded)} note={`${report.inProgress} still going`} />
          <Stat label="Passed" value={String(report.passed)} note={`pass mark ${pct(report.passBps)}`} tone="success" />
          <Stat label="Average" value={pct(report.averageBps)} />
        </dl>
      </SectionPanel>

      <RunReportPanels
        report={report}
        links={links}
        shareLinksEnabled={config.flags.enableAssessmentShareLinks === true}
        skillCredentialsEnabled={config.flags.enableSkillCredentials === true}
      />

      <Link href="/mentor/assessments" className="btn-ghost mt-6 inline-flex">
        Back to your tests
      </Link>
    </div>
  );
}

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "success" }) {
  // "Passed" is a white card with a solid leaf edge (its label says what it
  // counts); the other counts are plain white cards on the panel.
  return (
    <div className={tone === "success" ? STAT_CLASS.success : STAT_CLASS.plain}>
      <dt className="eyebrow">{label}</dt>
      <dd className="amount mt-1 text-2xl">{value}</dd>
      {note && <p className="mt-0.5 text-sm text-muted-foreground">{note}</p>}
    </div>
  );
}

const STAT_CLASS = {
  plain: "card min-w-0 p-3 sm:p-4",
  success: "card min-w-0 border-l-4 border-l-success p-3 sm:p-4",
} as const;
