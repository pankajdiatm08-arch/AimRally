/**
 * Service-role database access for arrangement and assertion.
 *
 * This client BYPASSES RLS by design: a test must be able to arrange state the
 * application deliberately forbids (an unverified phone, a dormant vertical, a
 * pending mentor) and then assert on rows the caller under test cannot read.
 *
 * Two rules:
 *   1. Every call throws on error. A test harness that swallows a database
 *      error reports a green run over a broken arrangement.
 *   2. Nothing here goes through the application. When a step needs to prove
 *      the app's own behaviour it calls the HTTP API instead.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";
import { arrangeClient } from "./arrangeClient";
import type {
  AuditRow,
  FlagAuditRow,
  FlagRow,
  LearnerInterestRow,
  LearnerProfileRow,
  MembershipRow,
  MembershipStatus,
  MentorProfileRow,
  ProfileRow,
  Role,
  VerticalRow,
} from "./types";

let cached: SupabaseClient | undefined;

/**
 * ⚠️  ONE SEAM, TWO BACKENDS — AND EVERY HELPER BELOW IS UNCHANGED.
 *
 *     On `DB_DRIVER=supabase` this is the real service-role client, exactly
 *     as before. On a LOCAL driver it is an HTTP client that speaks the same
 *     builder surface to `/api/dev/arrange`, because the database is not
 *     reachable from this process: `mock` keeps its store in memory inside
 *     the SERVER, and `pglite` runs a WASM Postgres in that same server.
 *
 *     Swapping the CLIENT rather than rewriting the helpers is deliberate.
 *     The alternative — a bespoke `fetch` per helper — is 27 chances to
 *     change behaviour, and it would mean the suite exercises different
 *     code depending on which driver it runs against. This way there is one
 *     code path and the driver is the only variable.
 *
 *     The cast is at this single point, matching how `src/lib/db/client.ts`
 *     hands back the mock: every caller keeps type-checking against
 *     `SupabaseClient` and never learns what is underneath.
 */
export function serviceClient(): SupabaseClient {
  if (!cached) {
    if (env.driver !== "supabase") {
      cached = arrangeClient() as unknown as SupabaseClient;
    } else {
      cached = createClient(env.supabaseUrl, env.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    }
  }
  return cached;
}

type Result = { data: unknown; error: { message: string } | null };

function unwrap<T>(result: Result, what: string): T {
  if (result.error) throw new Error(`[db] ${what}: ${result.error.message}`);
  return result.data as T;
}

/* ── auth users ──────────────────────────────────────────────────────── */

export async function createAuthUser(email: string, password: string): Promise<string> {
  const { data, error } = await serviceClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw new Error(`[db] createUser(${email}): ${error.message}`);
  if (!data.user) throw new Error(`[db] createUser(${email}) returned no user`);
  return data.user.id;
}

export async function deleteAuthUser(userId: string): Promise<void> {
  const { error } = await serviceClient().auth.admin.deleteUser(userId);
  if (error) throw new Error(`[db] deleteUser(${userId}): ${error.message}`);
}

/**
 * Count auth users with this address, to prove "I have only one login".
 *
 * The admin API has no email filter, so this pages. Bounded deliberately: an
 * unbounded loop against a large QA project would hang the suite.
 */
export async function countAuthUsersWithEmail(email: string): Promise<number> {
  const target = email.toLowerCase();
  const perPage = 1000;
  let found = 0;

  for (let page = 1; page <= 10; page++) {
    const { data, error } = await serviceClient().auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`[db] listUsers(page ${page}): ${error.message}`);
    const users = data.users;
    found += users.filter((u) => (u.email ?? "").toLowerCase() === target).length;
    if (users.length < perPage) return found;
  }
  throw new Error(
    `[db] listUsers exceeded 10 pages looking for ${email}. ` +
      `Clean the QA project or narrow the search.`
  );
}

/* ── profiles ────────────────────────────────────────────────────────── */

export async function findProfileByEmail(email: string): Promise<ProfileRow | null> {
  const result = await serviceClient()
    .from("profiles")
    .select("*")
    .ilike("email", email)
    .maybeSingle();
  return unwrap<ProfileRow | null>(result, `findProfileByEmail(${email})`);
}

export async function getProfile(userId: string): Promise<ProfileRow | null> {
  const result = await serviceClient()
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  return unwrap<ProfileRow | null>(result, `getProfile(${userId})`);
}

export async function setPhoneVerified(
  userId: string,
  verified: boolean,
  phone: string | null
): Promise<void> {
  const result = await serviceClient()
    .from("profiles")
    .update({ phone, phone_verified: verified })
    .eq("id", userId);
  unwrap<unknown>(result, `setPhoneVerified(${userId})`);
}

export async function setInternal(userId: string, isInternal: boolean): Promise<void> {
  const result = await serviceClient()
    .from("profiles")
    .update({ is_internal: isInternal })
    .eq("id", userId);
  unwrap<unknown>(result, `setInternal(${userId})`);
}

/**
 * ⚠️  AN ADMIN MEMBERSHIP IS NOT AN ADMIN. THE SCOPES LIVE ELSEWHERE.
 *
 *     `requireScope` reads `my_scopes()`, which reads `admin_profiles.scopes`
 *     — a separate row from the `role_memberships` entry. The product's own
 *     `admin_grant_role` RPC (007) inserts both; `createAdmin` in the harness
 *     arranges state directly and inserted only the membership.
 *
 *     So every scenario that signed in as an arranged admin held the role and
 *     no scopes, and the first scope-gated call failed:
 *
 *         SCOPE_REQUIRED: This action needs the platform scope.
 *
 *     Which reads as a permissions bug in the product rather than a missing
 *     row in the fixture. Same shape as the `createUser` gap that produced
 *     "no learner membership. Found: []".
 *
 *     `scopes` is deliberately NOT passed: migration 023 sets the column
 *     default to `{verification,finance,safety,platform}`, which is what a
 *     bootstrap admin gets and what `npm run bootstrap:admin` relies on.
 *     Naming them here would be a second copy of that list to drift.
 */
export async function upsertAdminProfile(userId: string, grantedBy: string): Promise<void> {
  const result = await serviceClient()
    .from("admin_profiles")
    .upsert({ user_id: userId, granted_by: grantedBy }, { onConflict: "user_id" });
  unwrap<unknown>(result, `upsertAdminProfile(${userId})`);
}

export async function setTimezone(userId: string, timezone: string): Promise<void> {
  const result = await serviceClient().from("profiles").update({ timezone }).eq("id", userId);
  unwrap<unknown>(result, `setTimezone(${userId})`);
}

/* ── role memberships ───────────────────────────────────────────────── */

export async function getMemberships(userId: string): Promise<MembershipRow[]> {
  const result = await serviceClient()
    .from("role_memberships")
    .select("*")
    .eq("user_id", userId)
    .order("role");
  return unwrap<MembershipRow[]>(result, `getMemberships(${userId})`);
}

export async function upsertMembership(row: {
  userId: string;
  role: Role;
  status: MembershipStatus;
  grantedBy?: string | null;
  reason?: string | null;
}): Promise<void> {
  const result = await serviceClient()
    .from("role_memberships")
    .upsert(
      {
        user_id: row.userId,
        role: row.role,
        status: row.status,
        granted_by: row.grantedBy ?? null,
        status_reason: row.reason ?? null,
        onboarded_at: row.status === "active" ? new Date().toISOString() : null,
      },
      { onConflict: "user_id,role" }
    );
  unwrap<unknown>(result, `upsertMembership(${row.userId}, ${row.role})`);
}

/** Breaks the granted_by FK so the granting user can be deleted in cleanup. */
export async function deleteMembershipsGrantedBy(userIds: string[]): Promise<void> {
  if (userIds.length === 0) return;
  const result = await serviceClient()
    .from("role_memberships")
    .delete()
    .in("granted_by", userIds);
  unwrap<unknown>(result, "deleteMembershipsGrantedBy");
}

export async function deleteAdminProfiles(userIds: string[]): Promise<void> {
  if (userIds.length === 0) return;
  const byUser = await serviceClient().from("admin_profiles").delete().in("user_id", userIds);
  unwrap<unknown>(byUser, "deleteAdminProfiles(user_id)");
  const byGranter = await serviceClient()
    .from("admin_profiles")
    .delete()
    .in("granted_by", userIds);
  unwrap<unknown>(byGranter, "deleteAdminProfiles(granted_by)");
}

/* ── learner data ───────────────────────────────────────────────────── */

export async function getLearnerProfile(userId: string): Promise<LearnerProfileRow | null> {
  const result = await serviceClient()
    .from("learner_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return unwrap<LearnerProfileRow | null>(result, `getLearnerProfile(${userId})`);
}

export async function upsertLearnerProfile(
  userId: string,
  educationStage: string
): Promise<void> {
  const result = await serviceClient()
    .from("learner_profiles")
    .upsert({ user_id: userId, education_stage: educationStage }, { onConflict: "user_id" });
  unwrap<unknown>(result, `upsertLearnerProfile(${userId})`);
}

export async function getLearnerInterests(userId: string): Promise<LearnerInterestRow[]> {
  const result = await serviceClient()
    .from("learner_interests")
    .select("*")
    .eq("user_id", userId)
    .order("priority");
  return unwrap<LearnerInterestRow[]>(result, `getLearnerInterests(${userId})`);
}

export async function setLearnerInterests(userId: string, keys: string[]): Promise<void> {
  const cleared = await serviceClient().from("learner_interests").delete().eq("user_id", userId);
  unwrap<unknown>(cleared, `clearLearnerInterests(${userId})`);
  if (keys.length === 0) return;
  const inserted = await serviceClient()
    .from("learner_interests")
    .insert(keys.map((key, index) => ({ user_id: userId, vertical_key: key, priority: index })));
  unwrap<unknown>(inserted, `setLearnerInterests(${userId})`);
}

export async function getMentorProfile(userId: string): Promise<MentorProfileRow | null> {
  const result = await serviceClient()
    .from("mentor_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return unwrap<MentorProfileRow | null>(result, `getMentorProfile(${userId})`);
}

/* ── configuration ──────────────────────────────────────────────────── */

export async function getVertical(key: string): Promise<VerticalRow | null> {
  const result = await serviceClient()
    .from("verticals")
    .select("*")
    .eq("key", key)
    .maybeSingle();
  return unwrap<VerticalRow | null>(result, `getVertical(${key})`);
}

export async function setVerticalEnabled(key: string, enabled: boolean): Promise<void> {
  const result = await serviceClient().from("verticals").update({ enabled }).eq("key", key);
  unwrap<unknown>(result, `setVerticalEnabled(${key})`);
}

export async function getFlag(key: string): Promise<FlagRow | null> {
  const result = await serviceClient()
    .from("feature_flags")
    .select("key, enabled, description")
    .eq("key", key)
    .maybeSingle();
  return unwrap<FlagRow | null>(result, `getFlag(${key})`);
}

/**
 * Restore a flag AND clear updated_by.
 *
 * feature_flags.updated_by references profiles(id) with no ON DELETE clause,
 * so leaving it set would make the admin actor undeletable in cleanup.
 */
export async function restoreFlag(key: string, enabled: boolean): Promise<void> {
  const result = await serviceClient()
    .from("feature_flags")
    .update({ enabled, updated_by: null })
    .eq("key", key);
  unwrap<unknown>(result, `restoreFlag(${key})`);
}

export async function upsertAdminEmailDomain(domain: string): Promise<void> {
  const result = await serviceClient()
    .from("admin_email_domains")
    .upsert({ domain, note: "e2e harness" }, { onConflict: "domain" });
  unwrap<unknown>(result, `upsertAdminEmailDomain(${domain})`);
}

export async function deleteAdminEmailDomain(domain: string): Promise<void> {
  const result = await serviceClient()
    .from("admin_email_domains")
    .delete()
    .eq("domain", domain);
  unwrap<unknown>(result, `deleteAdminEmailDomain(${domain})`);
}

/* ── audit ──────────────────────────────────────────────────────────── */

export async function findAuditRows(filter: {
  action?: string;
  entityId?: string;
  actorId?: string;
}): Promise<AuditRow[]> {
  let query = serviceClient()
    .from("audit_log")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (filter.action) query = query.eq("action", filter.action);
  if (filter.entityId) query = query.eq("entity_id", filter.entityId);
  if (filter.actorId) query = query.eq("actor_id", filter.actorId);

  return unwrap<AuditRow[]>(await query, "findAuditRows");
}

export async function findFlagAuditRows(targetKey: string): Promise<FlagAuditRow[]> {
  const result = await serviceClient()
    .from("flag_audit")
    .select("*")
    .eq("target_key", targetKey)
    .order("changed_at", { ascending: false })
    .limit(50);
  return unwrap<FlagAuditRow[]>(result, `findFlagAuditRows(${targetKey})`);
}

/** flag_audit has no append-only trigger, so harness rows are removable. */
export async function deleteFlagAuditFor(userIds: string[]): Promise<void> {
  if (userIds.length === 0) return;
  const result = await serviceClient().from("flag_audit").delete().in("changed_by", userIds);
  unwrap<unknown>(result, "deleteFlagAuditFor");
}
