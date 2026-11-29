/**
 * Identity repository — profiles, role memberships, learner and mentor
 * role-specific data.
 *
 * ONE HUMAN = ONE PROFILE. Roles are memberships, never a column, so
 * nothing here ever replaces a role: granting mentor ADDS a row and leaves
 * the learner membership, interests and history exactly as they were.
 */
import type {
  LearnerInterestRow, LearnerProfileRow, MembershipRow, MentorProfileRow, ProfileRow,
} from "../rows";
import type {
  LearnerInterest, LearnerProfile, Language, Membership, MentorProfile, Profile, Role,
} from "../types";
import { asRow, asRows, assertOk, assertVerdict, DataError, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toProfile = (r: ProfileRow): Profile => ({
  id: r.id,
  username: r.username ?? null,
  fullName: r.full_name,
  email: r.email,
  phone: r.phone,
  phoneVerified: r.phone_verified,
  preferredLanguage: r.preferred_language,
  timezone: r.timezone,
  activeRole: r.active_role,
  isInternal: r.is_internal,
});

const toMentorProfile = (r: MentorProfileRow): MentorProfile => ({
  userId: r.user_id,
  verifiedTitle: r.verified_title,
  displayTitle: r.display_title,
  domain: r.domain,
  bio: r.bio,
  serviceStatus: r.service_status,
  kycStatus: r.kyc_status,
  ratingAvg: r.rating_avg,
  ratingCount: r.rating_count,
  sessionsCompleted: r.sessions_completed,
  learnersTaught: r.learners_taught ?? 0,
});

export function identityRepo(client: ClientGetter) {
  return {
    /** The signed-in user, straight from the auth seam. Null when signed out. */
    async currentUser(): Promise<{ id: string; email: string | null } | null> {
      const sb = await client();
      const { data } = await sb.auth.getUser();
      if (!data.user) return null;
      return { id: data.user.id, email: data.user.email ?? null };
    },

    async getProfile(userId: string): Promise<Profile | null> {
      const sb = await client();
      const { data } = await sb.from("profiles").select("*").eq("id", userId).maybeSingle();
      const row = asRow<ProfileRow>(data);
      return row ? toProfile(row) : null;
    },

    async updateProfile(
      userId: string,
      patch: Partial<Pick<Profile, "username" | "fullName" | "preferredLanguage" | "timezone" | "activeRole">>
    ): Promise<string[]> {
      const set: Record<string, string | Language | Role | null> = {};
      if (patch.username !== undefined) set.username = patch.username;
      if (patch.fullName !== undefined) set.full_name = patch.fullName;
      if (patch.preferredLanguage !== undefined) set.preferred_language = patch.preferredLanguage;
      if (patch.timezone !== undefined) set.timezone = patch.timezone;
      if (patch.activeRole !== undefined) set.active_role = patch.activeRole;
      if (Object.keys(set).length === 0) return [];

      const sb = await client();
      const { error } = await sb.from("profiles").update(set).eq("id", userId);
      assertOk(error);
      return Object.keys(set);
    },

    // ── Phone sign-in (041) ──────────────────────────────────────────────
    // No session exists yet when either of these is called — that is the
    // entire feature. Called via `serviceStore()`, the same convention
    // `beginPhoneRecovery`/`completePhoneRecovery` already established for
    // this exact class of pre-session operation.
    /**
     * Does this number already belong to an account?
     *
     * ⚠️  THE CONDITION MIRRORS `complete_phone_signin` (041) EXACTLY:
     *     `phone = <normalised> and phone_verified = true`.
     *
     *     If the two ever disagree, the product either sends a code to a
     *     number that cannot then sign in, or refuses a number that could —
     *     both of which look like a broken login and neither of which would
     *     show up as an error anywhere.
     *
     *     A direct table read rather than an RPC, for the same reason
     *     `setVerifiedPhone` is: it runs through `serviceStore()`, which
     *     bypasses RLS, and there is no public RPC name for an anon-key
     *     caller to point at an arbitrary number.
     */
    async phoneHasAccount(phone: string): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb
        .from("profiles")
        .select("id")
        .eq("phone", phone)
        .eq("phone_verified", true)
        .limit(1);
      assertOk(error);
      return asRows<{ id: string }>(data).length > 0;
    },

    /**
     * Is this username already held?
     *
     * ⚠️  ADVISORY ONLY. The authority is `idx_profiles_username_ci`, the
     *     case-insensitive unique index — this read races with any other
     *     signup in flight. It exists so that a person who picks a taken
     *     handle during sign-up is told BEFORE their one-time code is
     *     consumed, rather than losing the code as well and having to start
     *     over. The insert still has to handle the collision.
     *
     * ⚠️  `find_profile_by_username` (037), NOT A TABLE READ.
     *
     *     The first version filtered the table with a case-insensitive LIKE
     *     and threw "is not a function" on every call — the PGlite bridge
     *     implements eq/neq/is/gt/gte/lt/lte/in and no pattern operators. It
     *     applied cleanly, typechecked, linted, and 500'd the moment anything
     *     ran it. (`mock/query.test.ts` scans this file's TEXT for builder
     *     calls, so naming that operator literally here would fail the build
     *     from inside a comment — which it duly did.)
     *
     *     The RPC is the better answer anyway. It is `lower(username) =
     *     lower(trim(p_username))`, which is EXACTLY the semantics of
     *     `idx_profiles_username_ci` — so this cannot report a handle free
     *     that the index will then reject — and it is `security definer`, so
     *     it works with no session, which is the only situation sign-up has.
     */
    /**
     * Create a phone-only account on the LOCAL PGlite driver, where there is
     * no GoTrue to call `admin.createUser` on.
     *
     * ⚠️  `pglite_create_phone_account` IS DEFINED IN THE PGLITE SHIM
     *     (`src/lib/db/pglite/instance.ts`), NOT IN A MIGRATION, so it does
     *     not exist on Supabase and this method must never be reached there.
     *     `phoneSignUp.ts` guards it with `PGLITE_DB`. A security-definer
     *     function that mints accounts has no business in a production
     *     schema.
     */
    async createPhoneAccountLocally(
      phone: string, fullName: string, username: string
    ): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("pglite_create_phone_account", {
        p_phone: phone, p_full_name: fullName, p_username: username,
      });
      assertOk(error);
      /**
       * ⚠️  A SCALAR RPC COMES BACK AS A BARE STRING, NOT AS ONE ROW OF ONE
       *     COLUMN. TREATING IT AS ROWS SILENTLY YIELDS ITS FIRST CHARACTER.
       *
       *     The first version did `asRows(data)[0]` then took the first
       *     value of that "row". `asRows` is a cast, not a conversion — so
       *     for the string "6f2a…" it produced the string itself, `[0]`
       *     indexed a CHARACTER, and the account was created with
       *     `mock_uid=6`. Everything reported success: the row existed, the
       *     response was 200, a cookie was set. Only `/api/me` failed,
       *     afterwards, on an id that was one character long.
       *
       *     Handled for all three shapes rather than the one this driver
       *     happens to return today, because that shape is the bridge's
       *     choice and not a contract.
       */
      const raw: unknown = typeof data === "string"
        ? data
        : Array.isArray(data)
          ? (() => {
              const first: unknown = data[0];
              return first && typeof first === "object"
                ? Object.values(first as Record<string, unknown>)[0]
                : first;
            })()
          : data && typeof data === "object"
            ? Object.values(data as Record<string, unknown>)[0]
            : data;

      const id = raw == null ? "" : String(raw);
      /**
       * A uuid or nothing. Without this the one-character id above would have
       * been accepted as a user id and written into a session cookie.
       */
      if (!/^[0-9a-f-]{36}$/i.test(id)) {
        throw new DataError("INTERNAL_ERROR", `Account creation returned an unusable id: ${id}`);
      }
      return id;
    },

    async usernameExists(username: string): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("find_profile_by_username", {
        p_username: username,
      });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).length > 0;
    },

    async requestPhoneSignin(phone: string, codeHash: string, ttlSecs: number): Promise<{
      sendsRemaining: number; expiresInSeconds: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_phone_signin", {
        p_phone: phone, p_code_hash: codeHash, p_ttl_secs: ttlSecs,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        sendsRemaining: Number(r.sends_remaining ?? 0),
        expiresInSeconds: Number(r.expires_in_seconds ?? ttlSecs),
      };
    },

    /**
     * Throws OTP_INCORRECT / OTP_EXPIRED / OTP_TOO_MANY_ATTEMPTS / OTP_NOT_FOUND.
     * OTP_INCORRECT arrives as a returned verdict since 272, so that the
     * wrong guess is counted; `assertVerdict` throws it as before.
     */
    async completePhoneSignin(phone: string, codeHash: string): Promise<{
      matched: boolean; existingUserId: string | null;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("complete_phone_signin", {
        p_phone: phone, p_code_hash: codeHash,
      });
      assertOk(error);
      assertVerdict(data);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        matched: r.matched === true,
        existingUserId: r.existing_user_id == null ? null : String(r.existing_user_id),
      };
    },

    /**
     * Phone sign-in (041), Supabase path only, via `serviceStore()`. A
     * direct table write rather than an RPC — the operation is safe ONLY
     * because the service-role client bypasses RLS and no public RPC name
     * exists for an anon-key caller to invoke against an arbitrary user id.
     * `verify_phone_otp` (013) does the equivalent write for an
     * already-authenticated caller; this is its pre-session counterpart.
     */
    async setVerifiedPhone(userId: string, phone: string, fullName: string | null): Promise<void> {
      const sb = await client();
      const patch: Record<string, unknown> = { phone, phone_verified: true, updated_at: new Date().toISOString() };
      if (fullName) patch.full_name = fullName;
      const { error } = await sb.from("profiles").update(patch).eq("id", userId);
      assertOk(error);
    },

    async getMemberships(userId: string): Promise<Membership[]> {
      const sb = await client();
      const { data } = await sb
        .from("role_memberships")
        .select("user_id, role, status, onboarded_at")
        .eq("user_id", userId);
      return asRows<MembershipRow>(data).map((r) => ({
        role: r.role,
        status: r.status,
        onboardedAt: r.onboarded_at,
      }));
    },

    /**
     * The caller's admin scopes (migration 023). Empty for a non-admin.
     *
     * Read through the RPC rather than the table so the mock and Postgres
     * answer the same way: `my_scopes()` is security-definer and resolves
     * `auth.uid()` itself, which a direct table read under RLS would not.
     */
    async myScopes(): Promise<string[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_scopes", {});
      if (error) return [];
      return Array.isArray(data) ? (data as string[]) : [];
    },

    async scopesOf(userId: string): Promise<string[]> {
      const sb = await client();
      const { data } = await sb
        .from("admin_profiles").select("scopes").eq("user_id", userId).maybeSingle();
      const row = asRow<{ scopes: string[] | null }>(data);
      return row?.scopes ?? [];
    },

    async setScopes(userId: string, scopes: string[], reason: string): Promise<string[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_scopes", {
        p_user_id: userId, p_scopes: scopes, p_reason: reason,
      });
      assertOk(error);
      const r = (data ?? {}) as { scopes?: string[] };
      return r.scopes ?? scopes;
    },

    // ── Role mutations. All go through security-definer RPCs so no client
    //    can ever write a membership row directly. ──────────────────────
    async requestMentorRole(): Promise<{ role: Role; status: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_mentor_role");
      assertOk(error);
      return (data ?? { role: "mentor", status: "pending" }) as { role: Role; status: string };
    },

    async switchActiveRole(role: Role): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("switch_active_role", { p_role: role });
      assertOk(error);
    },

    async grantRole(userId: string, role: Role, reason: string): Promise<{ userId: string; role: Role }> {
      const sb = await client();
      const { error } = await sb.rpc("admin_grant_role", {
        p_user_id: userId, p_role: role, p_reason: reason,
      });
      assertOk(error);
      return { userId, role };
    },

    // ── Learner ────────────────────────────────────────────────────────
    async getLearnerProfile(userId: string): Promise<LearnerProfile | null> {
      const sb = await client();
      const { data } = await sb.from("learner_profiles").select("*").eq("user_id", userId).maybeSingle();
      const row = asRow<LearnerProfileRow>(data);
      return row
        ? { educationStage: row.education_stage, background: row.background, goal: row.goal }
        : null;
    },

    async upsertLearnerProfile(userId: string, p: LearnerProfile): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("learner_profiles").upsert({
        user_id: userId,
        education_stage: p.educationStage,
        background: p.background,
        goal: p.goal,
      }, { onConflict: "user_id" });
      assertOk(error);
    },

    async getInterests(userId: string): Promise<LearnerInterest[]> {
      const sb = await client();
      const { data } = await sb
        .from("learner_interests")
        .select("user_id, vertical_key, sub_vertical, priority")
        .eq("user_id", userId)
        .order("priority");
      return asRows<LearnerInterestRow>(data).map((r) => ({
        verticalKey: r.vertical_key,
        subVertical: r.sub_vertical,
      }));
    },

    /** Idempotent: replaces the set rather than accumulating duplicates. */
    async replaceInterests(userId: string, interests: LearnerInterest[]): Promise<void> {
      const sb = await client();
      await sb.from("learner_interests").delete().eq("user_id", userId);
      if (interests.length === 0) return;
      const { error } = await sb.from("learner_interests").insert(
        interests.map((i, idx) => ({
          user_id: userId,
          vertical_key: i.verticalKey,
          sub_vertical: i.subVertical,
          priority: idx,
        }))
      );
      assertOk(error);
    },

    // ── Mentor ─────────────────────────────────────────────────────────
    async getMentorProfile(userId: string): Promise<MentorProfile | null> {
      const sb = await client();
      const { data } = await sb.from("mentor_profiles").select("*").eq("user_id", userId).maybeSingle();
      const row = asRow<MentorProfileRow>(data);
      return row ? toMentorProfile(row) : null;
    },

    async upsertMentorProfile(
      userId: string,
      patch: Partial<Pick<MentorProfile, "domain" | "bio" | "serviceStatus">>
    ): Promise<void> {
      const set: Record<string, string | null> = { user_id: userId };
      if (patch.domain !== undefined) set.domain = patch.domain;
      if (patch.bio !== undefined) set.bio = patch.bio;
      if (patch.serviceStatus !== undefined) set.service_status = patch.serviceStatus;

      const sb = await client();
      const { error } = await sb.from("mentor_profiles").upsert(set, { onConflict: "user_id" });
      assertOk(error);
    },
  };
}

export type IdentityRepo = ReturnType<typeof identityRepo>;
