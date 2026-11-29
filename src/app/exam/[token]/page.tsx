import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardCheck, Clock3 } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { INSTRUCTION_LABEL, languageLabel } from "@/config/instruction";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import StartFromLink from "./StartFromLink";

export const dynamic = "force-dynamic";

/**
 * The page a link opens (121). Whoever holds the link sees what they are being
 * asked to sit — title, how long, how many questions, when it closes — before
 * anything asks them to sign in.
 *
 * ⚠️  NOT ONE QUESTION IS ON THIS PAGE. The preview projection returns
 *     metadata only; prompts, options and keys are unreachable until an
 *     attempt exists. A public token must never be a way to read a paper.
 *
 * ⚠️  A BAD, REVOKED, EXPIRED OR EXHAUSTED TOKEN ALL 404 IDENTICALLY. A
 *     distinct message would confirm which tokens exist.
 */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const preview = await store().assessmentLinks.preview(token).catch(() => null);
  return {
    title: preview ? preview.title : "Test link",
    // Never indexed: a shared token is not public content, and a search engine
    // holding it would outlive the creator's ability to revoke it.
    robots: { index: false, follow: false },
  };
}

export default async function ExamLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  if (!(await isEnabled("enableAssessmentShareLinks"))) notFound();

  const [preview, identity] = await Promise.all([
    store().assessmentLinks.preview(token).catch(() => null),
    getIdentity(),
  ]);
  if (!preview) notFound();

  const holdsLearner = identity?.activeRoles.includes("learner") ?? false;

  /*
   * 9 Oct colour pass: a CALM band and nothing louder. This is the last
   * screen before a timed test, so the only strong colour on it is the start
   * button; the facts sit as white cards on one quiet brand panel.
   */
  return (
    <div className="mx-auto max-w-lg py-6">
      <PageHeader
        tone="calm"
        icon={ClipboardCheck}
        eyebrow="Test invitation"
        title={preview.title}
        description={preview.description ?? undefined}
      />

      <SectionPanel tone="brand" icon={Clock3} title="Before you start">
        <dl className="grid grid-cols-2 gap-3">
          <Fact label="Questions" value={String(preview.questionCount)} />
          <Fact label="Time allowed" value={`${preview.durationMinutes} min`} />
          <Fact label="Attempts" value={String(preview.maxAttempts)} />
          {/* The readable name, not the stored code: "EN" is a database value. */}
          <Fact label={INSTRUCTION_LABEL} value={languageLabel(preview.language)} />
        </dl>

        <div className="card mt-3 p-4 text-sm">
          <p className="eyebrow">Closes</p>
          <div className="mt-1">
            {/* The only component that renders an instant — the test's own zone
                AND the candidate's, because a link travels across zones. */}
            <SessionTime utc={preview.closesAt} canonicalTz="Asia/Kolkata" />
          </div>
        </div>
      </SectionPanel>

      {!preview.openNow ? (
        <p className="notice-warning mt-5 font-semibold">
          This test is not open right now.
        </p>
      ) : !identity ? (
        <div className="mt-5">
          <p className="text-sm text-foreground">
            Sign in to start, so your answers and result are saved to your account.
          </p>
          <Link
            href={`/login?next=${encodeURIComponent(`/exam/${token}`)}`}
            className="btn-primary mt-3 inline-flex"
          >
            Sign in to start
          </Link>
        </div>
      ) : !holdsLearner ? (
        <p className="notice-info mt-5">
          This account cannot sit tests. Switch to a learner account to take it.
        </p>
      ) : (
        <StartFromLink token={token} durationMinutes={preview.durationMinutes} />
      )}

      <p className="mt-6 text-sm text-muted-foreground">
        Once you start, the clock runs for {preview.durationMinutes} minutes
        without pausing. Your answers save as you go.
      </p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    // Calm, but not grey: the label in the brand ink (`.eyebrow`), the fact
    // itself in full-strength ink.
    <div className="card p-3">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-0.5 text-lg font-bold">{value}</dd>
    </div>
  );
}
