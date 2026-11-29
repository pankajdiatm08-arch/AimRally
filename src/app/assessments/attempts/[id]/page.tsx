import { notFound } from "next/navigation";
import AssessmentAttemptClient from "@/components/assessments/AssessmentAttemptClient";
import AttemptReport from "@/components/assessments/AttemptReport";
import ExamRunner from "@/components/assessments/ExamRunner";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import type { AssessmentPrivateResult } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function AssessmentAttemptPage({ params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) notFound();
  const config = await getConfig();
  if (config.flags.enableAssessments !== true) notFound();

  const { id } = await params;
  let payload;
  try { payload = await store().assessments.payload(id); } catch { notFound(); }

  let initialResult: AssessmentPrivateResult | null = null;
  if (payload.status === "graded") {
    try { initialResult = await store().assessments.resultForAttempt(id); } catch { notFound(); }
  }

  // ── Sitting it and reading the result are different screens ──
  // `ExamRunner` (120) has the clock, the palette and save-as-you-go;
  // `AssessmentAttemptClient` keeps the graded view and the publish controls.
  // Splitting them means the exam screen carries none of the sharing UI a
  // candidate must not see mid-attempt.
  if (payload.status === "in_progress") {
    return (
      <div className="mx-auto max-w-4xl px-4 py-3">
        <ExamRunner
          payload={payload}
          // Resolved server-side: the flag can be on globally, for a role, or
          // for named users, and the client never decides this for itself.
          cameraRequired={config.flags.enableProctoringCamera === true}
          roomScanRequired={config.flags.enableProctoringCamera === true}
        />
      </div>
    );
  }

  // The per-question breakdown (122). Withheld marks render as "not out yet"
  // rather than an error, and the answer key appears only if the server let it.
  const report = await store().assessments.attemptReport(id).catch(() => null);

  return (
    <div className="mx-auto max-w-4xl px-4 py-3">
      <AssessmentAttemptClient
        payload={payload}
        initialResult={initialResult}
        publicResultsEnabled={config.flags.enableAssessmentPublicResults === true && payload.publicResultsAllowed}
        socialSharingEnabled={config.flags.enableAssessmentSocialSharing === true}
      />
      {report && (
        <div className="mt-6">
          <AttemptReport report={report} />
        </div>
      )}
    </div>
  );
}
