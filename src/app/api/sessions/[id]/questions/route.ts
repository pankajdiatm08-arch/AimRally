import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { answerQuestionSchema, askQuestionSchema, voteQuestionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * F38 — questions asked before a session.
 *
 * Read is open to participants and the mentor; the projection blanks the
 * asker on an anonymous question, so this route never sees `asked_by` for
 * one and cannot leak it by accident.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  if (!(await isEnabled("enableSessionQuestions"))) return ok({ questions: [], enabled: false });

  try {
    return ok({ questions: await store().discovery.questions(id), enabled: true });
  } catch (e) {
    return failFromError(e);
  }
}

/** Ask. Participants only — the database re-checks, this is not the gate. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableSessionQuestions"))) {
    return failDisabled();
  }

  const parsed = askQuestionSchema.safeParse({
    ...(await req.json().catch(() => ({}))),
    sessionId: id,
  });
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const questionId = await store().discovery.ask(
      id, parsed.data.body, parsed.data.anonymous
    );
    return ok({ questionId }, 201);
  } catch (e) {
    return failFromError(e);
  }
}

/** Answer. The mentor who runs the session, and nobody else. */
export async function PUT(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = answerQuestionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().discovery.answer(parsed.data.questionId, parsed.data.answer);
    return ok({ answered: true });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Toggle an upvote.
 *
 * PATCH rather than POST because it is idempotent in intent: the caller
 * wants their vote in a state, and a double click must not produce two.
 */
export async function PATCH(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = voteQuestionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok({ voted: await store().discovery.vote(parsed.data.questionId, parsed.data.voted) });
  } catch (e) {
    return failFromError(e);
  }
}
