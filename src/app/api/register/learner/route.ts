import { cookies } from "next/headers";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { learnerRegistrationSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { isEnabled, isVerticalEnabled } from "@/lib/config/flags";

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = learnerRegistrationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;
  for (const i of d.interests) if (!(await isVerticalEnabled(i.verticalKey))) return fail("VERTICAL_DORMANT", `"${i.verticalKey}" is not currently available.`, 422, "interests");

  const adaptive = await isEnabled("enableAdaptiveOnboarding");
  if (adaptive) {
    /**
     * ⚠️  NAME ONLY WHAT IS ACTUALLY MISSING.
     *
     *     This said "Choose your main field, current level and target goal."
     *     whichever of the three was absent — so a learner who had chosen a
     *     field and a level and left one dropdown alone was told, in effect,
     *     that they had filled in nothing. Reported from real use, and it is
     *     the difference between a form that helps and one that scolds.
     *
     *     The client now holds the button until all three are set (see
     *     `JoinLearnerForm`, where they had been hidden behind
     *     `!onboarding.enabled ||` and were therefore not enforced at all),
     *     so reaching this is either a direct API call or a race. It should
     *     still be specific: a generic refusal is what made the client bug
     *     hard to see in the first place.
     */
    const absent = [
      ...(d.primaryVerticalKey ? [] : ["a main field"]),
      ...(d.currentGoalCode ? [] : ["the outcome you want"]),
      ...(d.currentLevel ? [] : ["your current level"]),
    ];
    if (absent.length > 0) {
      const list = absent.length === 1
        ? absent[0]
        : `${absent.slice(0, -1).join(", ")} and ${absent[absent.length - 1]}`;
      return fail("ONBOARDING_REQUIRED", `Choose ${list}.`, 422);
    }
    if (!d.interests.some(i => i.verticalKey === d.primaryVerticalKey)) return fail("VALIDATION_FAILED", "Your main focus must be one of your selected interests.", 422, "primaryVerticalKey");
  }

  try {
    const data = store();
    await data.identity.updateProfile(identity.userId, { fullName: d.fullName, preferredLanguage: d.preferredLanguage, timezone: d.timezone, activeRole: "learner" });
    await data.identity.upsertLearnerProfile(identity.userId, { educationStage: d.educationStage, background: d.background ?? null, goal: d.goal ?? null });
    await data.identity.replaceInterests(identity.userId, d.interests.map(i => ({ verticalKey: i.verticalKey, subVertical: i.subVertical ?? null })));
    if (adaptive && d.primaryVerticalKey && d.currentLevel && d.currentGoalCode) {
      await data.v16.saveLearnerFocus({ primaryVerticalKey:d.primaryVerticalKey,currentLevel:d.currentLevel,currentGoalCode:d.currentGoalCode,institutionName:d.institutionName??null,areaOfStudy:d.areaOfStudy??null,answers:d.onboardingAnswers??{} });
    }

    const jar=await cookies();
    const referral=jar.get("mentorpool_referral")?.value;
    if (referral && await isEnabled("enableReferralDeepLinks") && await isEnabled("enableReferrals")) await data.discovery.claimReferral(referral).catch(()=>false);
    if(referral)jar.delete("mentorpool_referral");
    return ok({ activeRole: "learner", redirectTo: (await isEnabled("enablePersonalizedLearnerHome")) ? "/" : "/discover" }, 201);
  } catch (e) { return failFromError(e); }
}
