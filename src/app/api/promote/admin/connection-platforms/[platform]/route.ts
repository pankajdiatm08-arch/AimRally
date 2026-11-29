/**
 * 237 — staff edit one platform's copy. A reason is required and recorded;
 * the audit row names what changed, with the before and after.
 */
import { z } from "zod";
import { fail, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { adminPlatformCopySchema } from "@/lib/promote/connections/schemas";
import { connectionsFail } from "@/lib/promote/connections/server";
import { CONNECTION_PLATFORMS } from "@/lib/promote/connections/vocabulary";

export const dynamic = "force-dynamic";

const platformSchema = z.enum(CONNECTION_PLATFORMS);

export async function PUT(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { platform } = await ctx.params;
  const key = platformSchema.safeParse(platform);
  if (!key.success) return failValidation(key.error);
  const parsed = adminPlatformCopySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { reason, ...input } = parsed.data;

  try {
    return ok({ platform: await store().promoteConnections.adminSavePlatform(key.data, input, reason) });
  } catch (error) {
    return connectionsFail(error);
  }
}
