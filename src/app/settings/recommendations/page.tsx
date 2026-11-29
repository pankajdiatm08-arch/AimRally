import { notFound } from "next/navigation";
import { SlidersHorizontal, Sparkles } from "lucide-react";
import Link from "next/link";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import RecommendationSettings from "./RecommendationSettings";
// 227: the learner's own switch. Renders nothing unless the admin switch is on.
import PersonalizationSetting from "@/components/recommendations/PersonalizationSetting";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recommendation preferences" };

export default async function Page() {
  const g = await requireRole(["learner"]);
  if (!g.ok) {
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <h1 className="text-2xl font-bold">Sign in as a learner</h1>
        <Link className="btn-primary mt-5 inline-flex" href="/login">Sign in</Link>
      </div>
    );
  }
  const enabled = (await isEnabled("enableHyperPersonalRecommendations")) && (await isEnabled("enableStrictDomainRecommendations"));
  if (!enabled) notFound();
  const initial = await store().v13.recommendationPreferences();

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/* 9 Oct colour pass: a calm settings band and every control on one
          brand panel (the notifications page's shape). The intro used to
          explain the ranking rules ("constrained to your current field and
          same/next level; explicit search remains unrestricted"); it now
          says what that means for the learner. */}
      <PageHeader
        tone="calm"
        icon={Sparkles}
        eyebrow="Your controls"
        title="Recommendation preferences"
        description="Suggestions stay within your field and level. Search still covers everything."
      />
      <SectionPanel tone="brand" icon={SlidersHorizontal} title="Your suggestions">
        <div className="space-y-5">
          <PersonalizationSetting />
          <RecommendationSettings initial={initial} />
        </div>
      </SectionPanel>
    </div>
  );
}
