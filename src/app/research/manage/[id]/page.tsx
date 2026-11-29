import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import ParticipantReview from "./ParticipantReview";

/**
 * ⚠️  THIS PAGE HAD NO `enableResearchStudies` GATE AT ALL.
 *
 *     It was reported as "a dead link to /research", and the Back link IS
 *     dead with the flag off — `/research/page.tsx` calls `notFound()`.
 *     But the link was the symptom. The researcher WORKSPACE, listing
 *     participant codes and consented responses, stayed reachable while
 *     the feature it belongs to was switched off.
 *
 *     Gating here fixes both: the page goes when the feature goes, so
 *     there is no longer a screen from which to click the dead link.
 *     `enableResearchDataExport` below gates the export button only, and
 *     is a different question from whether the workspace exists.
 */
export const dynamic = "force-dynamic";
export const metadata = { title: "Manage research study" };

/** `pending_review` -> "Pending review": a stored status, in sentence case. */
function statusLabel(status: string): string {
  const words = status.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/* The study's status as a SOLID chip, by meaning (9 Oct). Whole class
   strings, never built — Tailwind cannot see a template literal. */
const STATUS_CHIP: Record<string, string> = {
  recruiting: "chip-success",
  approved: "chip-success",
  pending_review: "chip-brand-solid",
  draft: "chip-brand-solid",
  paused: "chip-urgent",
  rejected: "chip-urgent",
  closed: "chip",
};

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isEnabled("enableResearchStudies"))) notFound();
  const g = await requireRole(["learner", "mentor"]);
  if (!g.ok) return <div className="card mx-auto mt-10 max-w-md p-6 text-center font-semibold">Sign in required.</div>;
  const { id } = await params;
  const mine = (await store().v13.myResearch()).find((x) => x.id === id && x.researcherId === g.identity.userId);
  if (!mine)
    return (
      <div className="card mx-auto mt-10 max-w-xl p-6">
        <h1 className="text-2xl font-bold">Study not found or not owned by you</h1>
        <Link href="/research" className="btn-ghost mt-4 inline-flex">Back</Link>
      </div>
    );
  const [participants, questions, exportEnabled] = await Promise.all([
    store().v13.researchParticipants(id),
    store().v13.researchQuestions(id),
    isEnabled("enableResearchDataExport"),
  ]);
  return (
    <div className="mx-auto max-w-5xl space-y-6 py-6">
      {/* The study's own header card stays (an entity page); the screening
          below sits on an indigo panel. */}
      <header className="card border-l-4 border-l-primary p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <p className="eyebrow">Researcher workspace</p>
          <span className={STATUS_CHIP[mine.status] ?? "chip"}>{statusLabel(mine.status)}</span>
        </div>
        <h1 className="mt-2 text-3xl font-bold leading-tight">{mine.title}</h1>
        <p className="mt-2 text-content text-muted-foreground">You see participant codes and consented answers only, never names.</p>
      </header>
      <ParticipantReview studyId={id} initial={participants} questions={questions} exportEnabled={exportEnabled} />
    </div>
  );
}
