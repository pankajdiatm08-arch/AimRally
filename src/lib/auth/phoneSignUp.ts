/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  SIGN-UP BY PHONE — the counterpart to `phoneSignIn.ts`, and a new thing.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  UNTIL THIS FILE, THE PRODUCT HAD NO SIGN-UP.
 *
 *     It had five ways to sign IN and none to sign UP. Every route named
 *     "register" or "join" — `/api/register/learner`, `/api/register/mentor`,
 *     `/join/learner`, `/join/mentor` — starts with `getIdentity()`; they add
 *     a role or fill a profile for somebody who already has an account.
 *
 *     Accounts came into existence as a SIDE EFFECT of signing in: Supabase
 *     creates a user for an unknown magic-link email or a first Google
 *     sign-in, and `phoneSignIn.ts` used to create one for any unrecognised
 *     number. Nothing ever owned the question "what do we collect from a
 *     brand-new person?", which is why `profiles.username` has existed since
 *     migration 034, is read by eight features, and was collected by nothing.
 *
 * The split this file establishes, and the reason there are two files:
 *
 *     sign IN  — proves you are someone who already exists. Never creates.
 *     sign UP  — creates. Refuses a number that already has an account.
 *
 * Each refuses exactly what the other handles, so neither can silently become
 * the other. That is the property that regressed before.
 *
 * The phone path is the one that works with no Supabase project, which makes
 * it the only account creation that can be exercised end to end on the local
 * drivers — and therefore the only one a test can actually prove.
 */
import { randomInt, randomUUID } from "crypto";
import { IS_PRODUCTION } from "@/lib/config/env";
import { hashOtpCode } from "@/lib/otp/hash";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { brand } from "@/config/brand";
import { DataError, MOCK_DB, PGLITE_DB, serviceStore } from "@/lib/db";
import { BOOT_COOKIE, BOOT_ID } from "@/lib/db/bootId";
import { MOCK_UID_COOKIE } from "@/lib/db/mock/client";
/**
 * ⚠️  Mock internals, imported directly — the same precedent
 *     `/api/dev/mock-signin` sets. The seam rule restricts the SUPABASE SDK,
 *     not this project's own offline mock. Against real Postgres,
 *     `handle_new_user()` (005) does this work from a trigger.
 */
import { mockStore } from "@/lib/db/mock/store";
import { generateOtp, normalisePhone, OTP_DRY_RUN, smsProvider } from "@/lib/otp/provider";
import { withOriginBoundCode } from "@/lib/otp/code";
import { issueSessionForUserId } from "./session";
import { campaignRequestAuthDestinationForUser } from "./campaignRequestReturn";

const CODE_TTL_SECONDS = 600;

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

/** Never real, never emailed to. Just an anchor Supabase's admin API needs. */
function syntheticEmail(phone: string): string {
  const host = new URL(SUPABASE_URL ?? "https://phone.invalid").hostname;
  return `phone-${phone.replace(/\D/g, "")}@${host}.phone-signin.invalid`;
}

function adminClient() {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    throw new DataError("FEATURE_DISABLED", "Sign-up is not configured on this environment.");
  }
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * The SAME hash as `phoneSignIn.ts`, because both sit on the same challenge
 * table (`request_phone_signin` / `complete_phone_signin` from migration 041).
 * The RPCs manage a challenge keyed by phone number and are indifferent to
 * why it was issued — the decision about what a verified challenge MEANS is
 * made here, not in the database.
 */

/**
 * Sign somebody in on a LOCAL driver, where there is no GoTrue to issue a JWT.
 *
 * ⚠️  TWO COOKIES, NOT ONE. THE PAIR IS THE SESSION.
 *
 *     Both local identity readers (`mock/client.ts` and `pglite/client.ts`)
 *     require `mock_uid` AND `mock_boot`, and reject the pair when the boot id
 *     does not match this process. That is what stops a cookie from a previous
 *     server outliving the in-memory database it pointed into — a signed-in
 *     person holding an id that no longer exists.
 *
 *     Setting only `mock_uid` produced an account that was created correctly
 *     and then answered 401 on `/api/me`: signed up, immediately signed out.
 *     Measured, not theorised — it is what `probe:signup` reported.
 */
function setLocalSession(res: NextResponse, userId: string): void {
  const common = { httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 30 };
  res.cookies.set({ name: MOCK_UID_COOKIE, value: userId, ...common });
  res.cookies.set({ name: BOOT_COOKIE, value: BOOT_ID, ...common });
}

export type SignupSendResult = {
  phone: string;
  sendsRemaining: number;
  expiresInSeconds: number;
  dryRun: boolean;
  /** Present only when nothing was sent. See `SendResult` in phoneSignIn.ts. */
  devCode?: string;
};

/**
 * Step 1 — send a code to a number that must NOT already have an account.
 *
 * The mirror image of `sendPhoneSignin`, which refuses a number that does
 * not. Between them there is no number for which both succeed and none for
 * which both fail, so a person is always told which door is theirs.
 */
export async function sendPhoneSignup(rawPhone: string): Promise<SignupSendResult> {
  const phone = normalisePhone(rawPhone);
  if (!phone) {
    throw new DataError("VALIDATION_FAILED", "Enter a valid mobile number, for example 9876543210.");
  }

  if (await serviceStore().identity.phoneHasAccount(phone)) {
    /**
     * Not an error — a redirection. Someone who already has an account and
     * lands on sign-up needs the sign-in page, not a complaint. Told "that
     * number is taken" they would reasonably conclude somebody else had it.
     */
    throw new DataError(
      "PHONE_ALREADY_USED",
      "That number already has an account. Sign in instead — we will send you a code."
    );
  }

  const code = generateOtp((max) => randomInt(max));
  const issued = await serviceStore().identity.requestPhoneSignin(
    phone, hashOtpCode(phone, code), CODE_TTL_SECONDS
  );

  const message =
    `${code} is your ${brand.name} verification code. ` +
    `It expires in ${Math.round(CODE_TTL_SECONDS / 60)} minutes. Do not share it with anyone.`;

  // Origin-bound line for one-tap fill on Android — see `lib/otp/code.ts`.
  const sent = await smsProvider().send(phone, withOriginBoundCode(message, code));
  if (!sent.ok && !OTP_DRY_RUN) {
    throw new DataError("SMS_SEND_FAILED", "Could not send the code. Try again shortly.");
  }

  return { phone, ...issued, dryRun: OTP_DRY_RUN, ...(OTP_DRY_RUN && !IS_PRODUCTION ? { devCode: code } : {}) };
}

/**
 * Step 2 — check the code and create the account, with a username.
 *
 * ⚠️  THE USERNAME IS REQUIRED HERE, AND THAT IS THE POINT OF THE FILE.
 *
 *     A null username is not cosmetic. Every person-picker in the product
 *     resolves by username — inviting someone to a batch, adding a
 *     co-teacher, adding institution staff, targeting a flag override — so an
 *     account without one is signed in and findable by no other human.
 *
 *     Collected BEFORE the account exists rather than nagged for afterwards,
 *     because a prompt that can be dismissed is a field that stays empty.
 */
export async function completePhoneSignupAndRespond(
  rawPhone: string,
  code: string,
  fullName: string,
  username: string,
  redirectTo: string,
  options: { firebaseVerified?: boolean } = {}
): Promise<NextResponse> {
  const phone = normalisePhone(rawPhone);
  if (!phone) throw new DataError("VALIDATION_FAILED", "Enter a valid mobile number.");

  /**
   * ⚠️  CHECKED BEFORE THE CODE IS CONSUMED.
   *
   *     `complete_phone_signin` consumes the challenge. If the username were
   *     checked after, a person who picked a taken handle would lose their
   *     code as well and have to start again — punished twice for one
   *     recoverable mistake. The unique index is still the authority (this
   *     check races), which is why the insert below is also handled.
   */
  const taken = await serviceStore().identity.usernameExists(username);
  if (taken) {
    throw new DataError("CONFLICT", `"${username}" is already taken. Choose another username.`);
  }

  const verdict = options.firebaseVerified
    ? (await serviceStore().identity.phoneHasAccount(phone)
      ? { existingUserId: "already-used" }
      : { existingUserId: null })
    : await serviceStore().identity.completePhoneSignin(
      phone, hashOtpCode(phone, (code ?? "").trim())
    );

  if (verdict.existingUserId) {
    /**
     * The number acquired an account between step 1 and step 2 — a second
     * tab, or two devices. Creating a second account for one verified number
     * would split a person's history in half silently.
     */
    throw new DataError(
      "PHONE_ALREADY_USED",
      "That number already has an account. Sign in instead."
    );
  }

  // ── Mock / PGlite: a real, fully testable signup with no Supabase. ──
  if (MOCK_DB) {
    /**
     * Mirrors `handle_new_user()` (005) exactly — a profile, an ACTIVE
     * learner membership, and a bare `learner_profiles` row. That trigger
     * grants the learner role immediately on signup; `/join/learner` fills in
     * the rest of the profile afterwards, it does not grant the role.
     *
     * This is the code that used to live in `phoneSignIn.ts`, where it made
     * signing IN create accounts. Same rows, correct file, and now with a
     * username.
     */
    const userId = randomUUID();
    const now = new Date().toISOString();
    mockStore.rows("profiles").push({
      id: userId, username, full_name: fullName, email: null,
      phone, phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata",
      active_role: "learner", is_internal: false, created_at: now, updated_at: now,
    });
    mockStore.rows("role_memberships").push({
      user_id: userId, role: "learner", status: "active", onboarded_at: now,
      granted_by: null, status_reason: null, created_at: now, updated_at: now,
    });
    mockStore.rows("learner_profiles").push({
      user_id: userId, education_stage: null, background: null, goal: null,
      created_at: now, updated_at: now, upheld_chargebacks: 0, enrolment_requires_approval: false,
    });
    mockStore.persist("profiles");
    mockStore.persist("role_memberships");
    mockStore.persist("learner_profiles");

    const destination = await campaignRequestAuthDestinationForUser(redirectTo, userId);

    const res = NextResponse.json({
      ok: true,
      data: { userId, signedIn: true, redirectTo: destination, isNewAccount: true },
    });
    setLocalSession(res, userId);
    return res;
  }

  /**
   * ── PGlite: real Postgres, real triggers, no GoTrue ────────────────────
   *
   * ⚠️  `MOCK_DB` IS NOT "THE LOCAL DRIVER". THERE ARE THREE, NOT TWO.
   *
   *     The first version of this file had `if (MOCK_DB) … else <Supabase>`,
   *     copied from `phoneSignIn.ts` — and on `pglite` that falls through to
   *     the Supabase branch, which has no service-role key, so signing up
   *     answered `403 FEATURE_DISABLED` on the one driver that can actually
   *     prove the flow works. Worth remembering: the old code had the same
   *     shape, so phone signup had probably never worked on pglite either.
   *
   *     `profiles.id references auth.users(id)` (002), so the account must
   *     begin as an auth user; `handle_new_user()` (005) then creates the
   *     profile, an ACTIVE learner membership and the bare
   *     `learner_profiles` row. `pglite_create_phone_account` does that
   *     insert and fills in what only this form knows. It lives in the PGlite
   *     shim, never in a migration — see the note there.
   */
  if (PGLITE_DB) {
    const userId = await serviceStore().identity.createPhoneAccountLocally(
      phone, fullName, username
    );
    const destination = await campaignRequestAuthDestinationForUser(redirectTo, userId);
    const res = NextResponse.json({
      ok: true,
      data: { userId, signedIn: true, redirectTo: destination, isNewAccount: true },
    });
    setLocalSession(res, userId);
    return res;
  }

  /**
   * ── Supabase ──────────────────────────────────────────────────────────
   *
   * ⚠️  THE SDK STAYS IN THE AUTH SEAM. `adminClient` and `syntheticEmail`
   *     live here rather than in a repository because `src/lib/auth/*` is one
   *     of the four directories permitted to import the Supabase SDK; a
   *     repository is not. They moved here from `phoneSignIn.ts` along with
   *     the account creation they exist to serve.
   *
   * ⚠️  THIS PATH CANNOT BE PROVEN OFFLINE. `auth.admin.createUser` needs a
   *     real project. Everything above it — the refusals, the username check,
   *     the challenge — is exercised on the local drivers; this branch is
   *     not, and will not be until a Supabase QA project is connected.
   */
  const admin = adminClient();
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: syntheticEmail(phone), email_confirm: true, phone, phone_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (createErr || !created.user) {
    throw new DataError(
      "INTERNAL_ERROR", `Could not create the account: ${createErr?.message ?? "unknown error"}`
    );
  }
  const finalUserId = created.user.id;

  /**
   * `handle_new_user()` (005) fires from the `auth.users` insert and creates
   * the bare `profiles` row — with `username` null, since the trigger has no
   * way to know one. Both are set here, on the id `createUser` just returned:
   * the phone exactly as `verify_phone_otp` (013) would for an authenticated
   * caller, and the username that this whole file exists to guarantee.
   */
  await serviceStore().identity.setVerifiedPhone(finalUserId, phone, fullName);
  await serviceStore().identity.updateProfile(finalUserId, { username });

  const destination = await campaignRequestAuthDestinationForUser(redirectTo, finalUserId);

  const outcome = await issueSessionForUserId(finalUserId);
  if (!outcome.ok) throw new DataError("INTERNAL_ERROR", outcome.reason);

  return NextResponse.json({
    ok: true,
    data: { userId: finalUserId, signedIn: true, redirectTo: destination, isNewAccount: true },
  });
}
