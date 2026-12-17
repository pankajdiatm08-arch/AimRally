import Link from "next/link";
import { redirect } from "next/navigation";
import { Compass, GraduationCap } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose how to get started" };

/**
 * First-time OAuth/email sign-ins arrive here before profile setup. The
 * account remains a learner underneath; this choice only selects the first
 * setup path. A learner can add the Learning Partner role later.
 */
export default async function RoleChoicePage() {
  if (!(await getIdentity())) redirect("/login");

  return (
    <div className="mx-auto max-w-3xl py-8 sm:py-10">
      <PageHeader
        tone="brand"
        icon={Compass}
        eyebrow="One account, two ways to participate"
        title="How would you like to get started?"
        description="Choose the setup that fits today. You can learn and become a Learning Partner from the same account later."
      />
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <SectionPanel tone="brand" icon={GraduationCap} title="I want to learn" description="Set your learning focus and find classes or pools that fit it.">
          <Link href="/settings/profile?setup=username&next=%2Fjoin%2Flearner" className="btn-primary mt-4 inline-flex">
            Set up learning
          </Link>
        </SectionPanel>
        <SectionPanel tone="forming" icon={Compass} title="I want to teach" description="Set up your Learning Partner profile. Phone verification is required before applying.">
          <Link href="/settings/profile?setup=username&next=%2Fjoin%2Fmentor" className="btn-primary mt-4 inline-flex">
            Set up teaching
          </Link>
        </SectionPanel>
      </div>
    </div>
  );
}
