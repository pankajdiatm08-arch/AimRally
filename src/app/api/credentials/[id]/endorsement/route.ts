import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { credentialEndorsementRequestSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = credentialEndorsementRequestSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await context.params;
  try {
    return ok(await store().learnerCredentials.requestEndorsement({
      credentialId: id, partnerUsername: parsed.data.partnerUsername, note: parsed.data.note || null,
    }));
  } catch (error) { return failFromError(error); }
}
