import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { hideContentSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/** The RPC itself decides who may act: the comment's own author, or a safety-scoped admin. */
export async function POST(request: Request, { params }: { params: Promise<{ commentId: string }> }) {
  const { commentId } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = hideContentSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().notes.hideComment(commentId, parsed.data.reason);
    return ok(null);
  } catch (error) { return failFromError(error); }
}
