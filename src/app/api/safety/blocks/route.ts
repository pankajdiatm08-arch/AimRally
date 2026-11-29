import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { blockUserSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Block and unblock.
 *
 * A block here is real: the database refuses enrolment between a blocked
 * pair even by direct URL, and the feed filters at the repository layer.
 * A block that only hides cards is not a block.
 */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  return ok({ blocks: await store().safety.myBlocks(identity.userId) });
}

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = blockUserSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  if (parsed.data.userId === identity.userId) {
    return fail("INVALID_REPORT", "You cannot block yourself.", 422, "userId");
  }

  try {
    await store().safety.block(parsed.data.userId, identity.userId, parsed.data.reason ?? null);
    return ok({ blocked: true }, 201);
  } catch (e) {
    return failFromError(e);
  }
}

export async function DELETE(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = blockUserSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().safety.unblock(parsed.data.userId, identity.userId);
    return ok({ blocked: false });
  } catch (e) {
    return failFromError(e);
  }
}
