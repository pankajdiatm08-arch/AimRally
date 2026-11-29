import { consume } from "@/lib/api/rateLimit";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { createSessionSchema } from "@/lib/api/validation";
import { getIdentity, requireRole } from "@/lib/auth/guards";
import { DataError, store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { createSession } from "@/lib/sessions/service";

/**
 * The public catalogue, plus `?scope=mine` for a learner's own seats and
 * `?scope=mentor` for a mentor's own sessions.
 */
export async function GET(req: Request) {
  const scope = new URL(req.url).searchParams.get("scope");
  const data = store();

  if (scope === "mine" || scope === "mentor") {
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    return ok({
      sessions:
        scope === "mine"
          ? await data.sessions.listForLearner(identity.userId)
          : await data.sessions.listForMentor(identity.userId),
    });
  }

  return ok({ sessions: await data.sessions.listUpcoming() });
}

/**
 * A verified mentor publishes a session. Usually free — it is how a newly
 * verified mentor with no audience earns their first credibility.
 *
 * Verification is required regardless of price (F29 scenario 2): "free" must
 * not become a way around the trust gate.
 *
 * Rate limited (J1): a bad script publishing dozens of junk listings is a
 * public-catalogue and discovery problem, not a money one, so it gets the
 * shared limiter for the same reason topic creation does — the cost lands
 * on other people's trust in the listings, not just the mentor's own queue.
 */
export async function POST(req: Request) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = createSessionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  const gate = await consumeBoth("sessionCreate", guard.identity.userId, consume);
  if (!gate.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many classes created. Try again in ${Math.ceil(gate.retryAfter / 3600)} hours.`,
      429
    );
  }

  try {
    if (d.experienceType === "workshop" && !(await isEnabled("enableHandsOnWorkshops"))) throw new DataError("FEATURE_DISABLED");
    if (d.experienceType === "webinar" && !(await isEnabled("enableWebinars"))) throw new DataError("FEATURE_DISABLED");
    const session = await createSession({
      mentorId: guard.identity.userId,
      title: d.title,
      verticalKey: d.verticalKey,
      description: d.description ?? null,
      pricePaise: d.pricePaise,
      mode: d.mode,
      language: d.language,
      scheduledAt: d.scheduledAt,
      durationMinutes: d.durationMinutes,
      timezone: d.timezone,
      floorLearners: d.floorLearners,
      capacity: d.capacity,
      experienceType: d.experienceType,
      // Preserve the mentor's explicit public / unlisted / roster choice.
      // The service fails closed if a non-public choice reaches it while the
      // existing visibility feature flag is off.
      visibility: d.visibility,
    });
    if (d.experienceType === "workshop") {
      const w = d.workshop ?? { materials: [], equipment: [], showcase: false, secondCamera: false };
      await store().v13.configureWorkshop({ sessionId: session.id, preparation: w.preparation ?? null, materials: w.materials ?? [], equipment: w.equipment ?? [], safety: w.safety ?? null, showcase: w.showcase ?? false, secondCamera: w.secondCamera ?? false });
    }
    if (d.experienceType === "webinar") {
      const w = d.webinar ?? { presenterLimit: 3, chat: true, qna: true, polls: true };
      await store().v13.configureWebinar({ sessionId: session.id, presenterLimit: w.presenterLimit ?? 3, chat: w.chat ?? true, qna: w.qna ?? true, polls: w.polls ?? true });
    }
    return ok({ session, free: session.free }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
