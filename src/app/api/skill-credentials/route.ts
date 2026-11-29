import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { issueSkillCredentialSchema, revokeSkillCredentialSchema } from "@/lib/api/validation";
import { getIdentity, requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code")?.trim();
  if (code) return ok({ credential: await store().skillCredentials.verify(code) });
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  try { return ok({ credentials: await store().skillCredentials.mine() }); }
  catch (error) { return failFromError(error); }
}

export async function POST(req: Request) {
  const guard = await requireRole(["mentor", "admin"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  if (!(await isEnabled("enableSkillCredentials"))) return failDisabled();
  const parsed = issueSkillCredentialSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try { return ok({ credential: await store().skillCredentials.issue(parsed.data) }); }
  catch (error) { return failFromError(error); }
}

export async function PATCH(req: Request) {
  const guard = await requireRole(["mentor", "admin"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = revokeSkillCredentialSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try { await store().skillCredentials.revoke(parsed.data.code, parsed.data.reason); return ok({ revoked: true }); }
  catch (error) { return failFromError(error); }
}
