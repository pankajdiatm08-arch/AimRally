import { ok, fail } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";

export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  return ok({
    memberships: identity.memberships,
    activeRole: identity.activeRole,
    canSwitch: identity.canSwitch,
  });
}
