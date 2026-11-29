import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardPlus } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import AssessmentTemplateForm from "./AssessmentTemplateForm";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { requireRole } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { canTeachAsPartner } from "@/lib/mentors/canTeach";

export const metadata = { title: "Create an assessment" };
export const dynamic = "force-dynamic";

export default async function NewAssessmentPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return <div className="card mx-auto max-w-lg p-6 text-center"><h1 className="text-xl font-bold">{runtimeTerms.partner} access required</h1><p className="mt-2 text-sm text-muted-foreground">{guard.message}</p><Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link></div>;
  const config = await getConfig();
  if (config.flags.enableAssessments !== true) notFound();
  const mentor = await store().identity.getMentorProfile(guard.identity.userId);
  if (!(await canTeachAsPartner(mentor))) return <div className="card mx-auto max-w-xl p-6"><h1 className="text-xl font-bold">Verification required</h1><p className="mt-2 text-sm text-muted-foreground">Only a verified {runtimeTerms.partnerLower} can create assessments.</p><Link href="/mentor/verify" className="btn-primary mt-4 inline-flex">Get verified</Link></div>;

  const [sessions, cohorts] = await Promise.all([
    store().sessions.listForMentor(guard.identity.userId),
    store().cohorts.myCohorts(),
  ]);

  // 9 Oct colour pass: a brand band for the studio, and the form's white step
  // cards sit on ONE brand panel (the notifications-settings shape) rather
  // than straight on the grey canvas.
  return <div className="mx-auto max-w-4xl py-3">
    <PageHeader
      tone="brand"
      icon={ClipboardPlus}
      eyebrow="Assessment studio"
      title="Create a focused knowledge check"
      description={<>Answers stay private, marking is automatic, and each {runtimeTerms.learnerLower} decides whether to share a result.</>}
    />
    <SectionPanel tone="brand">
      <AssessmentTemplateForm verticals={config.verticals.map((item) => ({ id: item.key, label: item.label }))} sessions={sessions.filter((item) => !["cancelled", "completed", "not_held", "mentor_no_show"].includes(item.status)).map((item) => ({ id: item.id, label: item.title }))} cohorts={cohorts.filter((item) => item.isAdmin || item.memberRole === "mentor").map((item) => ({ id: item.cohortId, label: `${item.name ?? "Cohort"}${item.institutionName ? ` - ${item.institutionName}` : ""}` }))} scheduledEnabled={config.flags.enableScheduledAssessments === true} randomizationEnabled={config.flags.enableAssessmentRandomization === true} publicResultsEnabled={config.flags.enableAssessmentPublicResults === true} />
    </SectionPanel>
  </div>;
}
