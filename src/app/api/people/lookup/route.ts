import { ok, fail } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Resolve a username to an id and a display name — nothing else.
 *
 * ⚠️  BUILT SO NOBODY HAS TO PASTE A RAW UUID INTO A TEXT BOX. Every invite
 *     flow that named a person by internal id (co-teaching, cohort
 *     membership, institution staff) is exactly the kind of interface a
 *     real user cannot operate — nobody knows another person's database id.
 *     Usernames exist (034) precisely so a person can be found this way.
 *
 * ⚠️  ID AND NAME ONLY, EVER. Never email or phone. This is reachable by
 *     anybody signed in who can guess a username, which is the same
 *     reasoning as `get_public_mentor` and `find_profile_by_username`: RLS
 *     grants whole rows and cannot blank a column, so this stays a narrow
 *     projection rather than a widened read.
 */
export async function GET(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const username = new URL(req.url).searchParams.get("username")?.trim() ?? "";
  if (username.length < 3) {
    return fail("VALIDATION_FAILED", "Type at least 3 characters.", 422, "username");
  }

  const found = await store().cohorts.findByUsername(username);
  if (!found) return fail("NOT_FOUND", "No account with that username.", 404);

  return ok({ userId: found.userId, fullName: found.fullName });
}
