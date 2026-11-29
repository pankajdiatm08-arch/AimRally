import Link from "next/link";
import { notFound } from "next/navigation";
import { FlaskConical } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import ResearchStudyForm from "./ResearchStudyForm";

export const metadata = { title: "Create research study" };

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export default async function Page() {
  const g = await requireRole(["learner", "mentor"]);
  if (!g.ok)
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <h1 className="text-2xl font-bold">Sign in required</h1>
        <Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link>
      </div>
    );
  if (!(await isEnabled("enableResearchStudies"))) notFound();
  return (
    <div className="mx-auto max-w-3xl py-6">
      {/* The ethics line is a disclaimer, so it is kept, just shorter. */}
      <PageHeader
        tone="brand"
        icon={FlaskConical}
        eyebrow="Research recruitment"
        title="Create a consent-first study"
        description="Recruit for surveys, interviews and focus groups. Ethics approval, where required, stays your responsibility."
      />
      {/* The form's white sections sit on one indigo panel. */}
      <SectionPanel tone="brand">
        <ResearchStudyForm />
      </SectionPanel>
    </div>
  );
}
