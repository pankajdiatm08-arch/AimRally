import type { Certificate, LearnerProgress, Referral, SuggestedSession } from "@/lib/db";
import { terms } from "@/config/terminology";

export type LearningAchievement = {
  key: string;
  label: string;
  detail: string;
  earned: boolean;
  progress?: { current: number; target: number };
};

export type SmartNextStep = {
  key: string;
  title: string;
  reason: string;
  href: string;
  priority: number;
};

/**
 * Private achievements derived from facts the learner can already see.
 * No global score or public leaderboard: a career-transition learner and an
 * exam learner should not be compared by one engagement number.
 */
export function deriveAchievements(input: {
  progress: LearnerProgress;
  certificates: Certificate[];
  referrals: Referral[];
}): LearningAchievement[] {
  const attended = input.progress.attendedCount;
  const tracks = input.progress.verticals.length;
  const certified = input.certificates.length;
  const qualifiedReferrals = input.referrals.filter((referral) =>
    referral.status === "qualified" || referral.status === "rewarded"
  ).length;

  return [
    {
      key: "first-class",
      label: "First step",
      detail: "Attend your first live class.",
      earned: attended >= 1,
      progress: { current: Math.min(attended, 1), target: 1 },
    },
    {
      key: "learning-rhythm",
      label: "Learning rhythm",
      detail: "Attend three live classes.",
      earned: attended >= 3,
      progress: { current: Math.min(attended, 3), target: 3 },
    },
    {
      key: "multi-track",
      label: "Cross-skill explorer",
      detail: "Complete learning in two different tracks.",
      earned: tracks >= 2,
      progress: { current: Math.min(tracks, 2), target: 2 },
    },
    {
      key: "certificate",
      label: "Verified completion",
      detail: "Earn an attendance-backed certificate.",
      earned: certified >= 1,
      progress: { current: Math.min(certified, 1), target: 1 },
    },
    {
      key: "community",
      label: "Community connector",
      detail: "Refer someone who then attends a class.",
      earned: qualifiedReferrals >= 1,
      progress: { current: Math.min(qualifiedReferrals, 1), target: 1 },
    },
  ];
}

/**
 * Transparent rule-based next steps. This is deliberately not described as
 * generative AI: every recommendation carries the exact fact that caused it.
 */
export function deriveSmartNextSteps(input: {
  progress: LearnerProgress;
  suggestions: SuggestedSession[];
  certificates: Certificate[];
}): SmartNextStep[] {
  const steps: SmartNextStep[] = [];
  // Only classes that have STARTED can owe anything (9 Oct: "only late is
  // late") — an upcoming class's promises are not outstanding before it runs.
  const startedBy = Date.now();
  const outstanding = [
    ...input.progress.upcoming.filter((s) => !s.scheduledAt || Date.parse(s.scheduledAt) <= startedBy),
    ...input.progress.completed,
  ].reduce((sum, session) => sum + Math.max(session.milestonesTotal - session.milestonesDone, 0), 0);

  if (input.progress.completed.length === 0 && input.progress.upcoming.length === 0) {
    steps.push({
      key: "first-class",
      title: "Choose one concrete outcome",
      reason: "You have not joined a class yet, so the safest next step is a small, outcome-specific session rather than a long programme.",
      href: "/discover",
      priority: 100,
    });
  }

  if (input.progress.upcoming.length > 0) {
    const soonest = [...input.progress.upcoming].sort((a, b) =>
      Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt)
    )[0];
    if (soonest) {
      steps.push({
        key: "prepare-upcoming",
        title: `Prepare for ${soonest.title}`,
        reason: `This is your next scheduled class. Add a focused pre-class question so the ${terms.partner} can address it.`,
        href: `/sessions/${soonest.id}`,
        priority: 90,
      });
    }
  }

  if (outstanding > 0) {
    steps.push({
      key: "outstanding",
      title: "Review outstanding learning items",
      // `session_deliverables`, so "payment stage" (9 Oct: one name per concept).
      reason: `${outstanding} promised payment stage${outstanding === 1 ? " is" : "s are"} not delivered yet across your classes that have run. See which, and ask your partner about them.`,
      href: "/progress",
      priority: 80,
    });
  }

  if (input.certificates.length > 0) {
    steps.push({
      key: "use-certificate",
      title: "Use your verified learning evidence",
      reason: "You have an attendance-backed certificate. Add the public verification link to your portfolio or application only where it is relevant.",
      href: "/certificates",
      priority: 55,
    });
  }

  const suggestion = input.suggestions[0];
  if (suggestion) {
    steps.push({
      key: `suggested:${suggestion.id}`,
      title: `Continue with ${suggestion.title}`,
      reason: `It matches a track you have already studied${suggestion.followingMentor ? ` and is led by a ${terms.partnerLower} you follow` : ""}.`,
      href: `/sessions/${suggestion.id}`,
      priority: 60,
    });
  }

  if (!steps.some((step) => step.key.startsWith("suggested:")) && input.progress.verticals.length > 0) {
    steps.push({
      key: "follow-track",
      title: "Follow an unmet topic",
      reason: `You have completed learning in ${input.progress.verticals.join(", ")}, but nothing is scheduled there yet. Follow the topic to hear when a class appears.`,
      href: "/topics",
      priority: 40,
    });
  }

  return steps.sort((a, b) => b.priority - a.priority).slice(0, 4);
}
