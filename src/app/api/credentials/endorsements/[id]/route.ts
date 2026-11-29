import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { credentialEndorsementResponseSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = credentialEndorsementResponseSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await context.params;
  try {
    await store().learnerCredentials.respondEndorsement(id, parsed.data.accept, parsed.data.note || null);
    return ok({ responded: true });
  } catch (error) { return failFromError(error); }
}
