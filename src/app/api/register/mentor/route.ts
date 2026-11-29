import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { mentorRegistrationSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { isVerticalEnabled } from "@/lib/config/flags";

/**
 * Mentor registration. ADDS the mentor role — the learner identity,
 * interests and history are untouched. 306: whether it starts PENDING (a
 * reviewer approves, with or without documents) or ACTIVE (instant joining)
 * is the admin's "how new tutors join" setting, decided in
 * `request_mentor_role`; this route reports what the database decided.
 *
 * Phone verification is mandatory before an application can be created or
 * approved: mentors take money and stand in front of learners, so the
 * identity bar is higher.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = mentorRegistrationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  const data = store();
  const profile = await data.identity.getProfile(identity.userId);

  if (!profile?.phoneVerified) {
    return fail("PHONE_VERIFICATION_REQUIRED", "Verify your phone number before applying as a mentor.", 403, "phone");
  }

  if (!(await isVerticalEnabled(d.domain))) {
    return fail("VERTICAL_DORMANT", `"${d.domain}" is not currently available.`, 422, "domain");
  }

  let status = "pending";
  try {
    status = (await data.identity.requestMentorRole()).status;
    await data.identity.upsertMentorProfile(identity.userId, {
      domain: d.domain,
      bio: d.bio ?? null,
      serviceStatus: d.serviceStatus,
    });
    await data.identity.updateProfile(identity.userId, {
      fullName: d.fullName,
      preferredLanguage: d.preferredLanguage,
      timezone: d.timezone,
    });
  } catch (e) {
    return failFromError(e);
  }

  const active = status === "active";
  return ok({
    role: "mentor",
    status: active ? "active" : "pending",
    // Active: straight to teaching (documents only add badges, from there).
    nextStep: active ? "/mentor" : "/mentor/verify",
    // Conduct rules may require prior sanction for serving government staff.
    requiresSanctionLetter: d.serviceStatus === "serving",
  }, 201);
}
