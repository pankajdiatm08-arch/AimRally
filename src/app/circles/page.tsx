import Link from "next/link";
import { notFound } from "next/navigation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import type { LearningCircleCandidate, LearningCircleMatch } from "@/lib/db";
import LearningCirclesClient from "./LearningCirclesClient";

export const metadata = { title: "Nearby learning circles" };
export const dynamic = "force-dynamic";

export default async function LearningCirclesPage() {
  const identity = await getIdentity();
  if (!identity) {
    return (
      <div className="card mx-auto mt-10 max-w-xl p-6 text-center">
        <h1 className="text-2xl font-bold">Sign in to find a learning circle</h1>
        <p className="mt-2 text-sm text-muted-foreground">Matching is private and available only to signed-in adult learners.</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }
  if (!(await isEnabled("enableLearningCircles"))) notFound();
  const hasLearner = identity.memberships.some((membership) => membership.role === "learner" && membership.status === "active");
  if (!hasLearner) return <div className="card mx-auto mt-10 max-w-xl p-6 font-semibold text-foreground">An active learner profile is required.</div>;

  const profile = await store().learningCircles.profile();
  const topics = await store().topics.popular(20);
  let candidates: LearningCircleCandidate[] = [];
  let matches: LearningCircleMatch[] = [];
  if (profile?.enabled) {
    [candidates, matches] = await Promise.all([
      store().learningCircles.candidates(24),
      store().learningCircles.matches(),
    ]);
  }

  return (
    <LearningCirclesClient
      initialProfile={profile}
      initialCandidates={candidates}
      initialMatches={matches}
      topics={topics.map((topic) => ({ slug: topic.slug, label: topic.label }))}
    />
  );
}
