import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { saveScratchpadSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

async function requireIdentity() {
  const identity = await getIdentity();
  return identity ? null : fail("UNAUTHENTICATED", "Sign in required.", 401);
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireIdentity();
  if (denied) return denied;
  // Fail closed, like PUT below. Reading was unguarded, so the shared
  // scratchpad's contents were served with the feature switched off — found
  // by the flag ON/OFF matrix (4 Oct 2026). `null` + reason, not an error,
  // so a page that asks still renders.
  if (!(await isEnabled("enableSharedSessionScratchpad"))) return ok({ scratchpad: null, reason: "disabled" });
  const { id } = await ctx.params;
  try { return ok({ scratchpad: await store().learningFlow.scratchpad(id) }); }
  catch (e) { return failFromError(e); }
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireIdentity();
  if (denied) return denied;
  if (!(await isEnabled("enableSharedSessionScratchpad"))) return failDisabled();
  const parsed = saveScratchpadSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await ctx.params;
  try { return ok({ scratchpad: await store().learningFlow.saveScratchpad(id, parsed.data.body, parsed.data.expectedVersion) }); }
  catch (e) { return failFromError(e); }
}
