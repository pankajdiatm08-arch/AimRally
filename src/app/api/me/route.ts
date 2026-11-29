import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { patchMeSchema } from "@/lib/api/validation";
import { store } from "@/lib/db";

export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const data = store();
  const [profile, learner, interests, mentor] = await Promise.all([
    data.identity.getProfile(identity.userId),
    data.identity.getLearnerProfile(identity.userId),
    data.identity.getInterests(identity.userId),
    data.identity.getMentorProfile(identity.userId),
  ]);

  return ok({
    user: {
      id: identity.userId,
      fullName: profile?.fullName ?? null,
      /**
       * ⚠️  ABSENT UNTIL NOW, WHICH MADE THE USERNAME UNEDITABLE IN PRACTICE.
       *
       *     `patchMeSchema` has always accepted `username` and PATCH has
       *     always written it — but GET never returned it, so no screen could
       *     show a person their current handle, let alone let them change it.
       *     Meanwhile `phoneSignIn.ts` writes `username: null` on sign-up, so
       *     everyone who joins by OTP starts without one.
       *
       *     A null username is not cosmetic: every person-picker in the
       *     product resolves by username, so without one you cannot be
       *     invited to a cohort, added as institution staff, added as a
       *     co-teacher, targeted by a flag override, or given a public
       *     profile.
       */
      username: profile?.username ?? null,
      email: profile?.email ?? identity.email,
      phone: profile?.phone ?? null,
      phoneVerified: profile?.phoneVerified ?? false,
      preferredLanguage: profile?.preferredLanguage ?? "en",
      timezone: profile?.timezone ?? "Asia/Kolkata",
      isInternal: profile?.isInternal ?? false,
    },
    roles: identity.memberships.map((m) => ({
      role: m.role, status: m.status, onboardedAt: m.onboardedAt,
    })),
    activeRole: identity.activeRole,
    canSwitch: identity.canSwitch,
    learner: learner
      ? { ...learner, interests: interests.map((i) => i.verticalKey) }
      : null,
    mentor: mentor
      ? {
          verifiedTitle: mentor.verifiedTitle,
          displayTitle: mentor.displayTitle,
          domain: mentor.domain,
          serviceStatus: mentor.serviceStatus,
          kycStatus: mentor.kycStatus,
          ratingAvg: mentor.ratingAvg,
          ratingCount: mentor.ratingCount,
          sessionsCompleted: mentor.sessionsCompleted,
        }
      : null,
  });
}

export async function PATCH(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = patchMeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const updated = await store().identity.updateProfile(identity.userId, parsed.data);
    return ok({ updated });
  } catch (e) {
    return failFromError(e);
  }
}
