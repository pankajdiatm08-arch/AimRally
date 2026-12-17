"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  BROWSER AUTH — PORTABILITY SEAM #2, CLIENT HALF
 * ═══════════════════════════════════════════════════════════════════════
 *  guards.ts is the server half. This is the only place the auth vendor is
 *  allowed to appear in browser code.
 *
 *  Pages must not import @supabase/ssr themselves — enforced by
 *  no-restricted-imports, which exempts src/lib/auth only. Swapping the
 *  auth provider therefore touches this file and guards.ts, nothing else.
 *
 *  These functions return a plain error string rather than a vendor error
 *  object, so no vendor type leaks across the seam into a component.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createBrowserClient } from "@supabase/ssr";

// NOT named `URL`: that shadows the global URL constructor, and this file
// now builds a callback URL. The compiler caught it, but only because the
// construction happens in the same module.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const AUTH_CONFIGURED = Boolean(
  SUPABASE_URL && ANON && !SUPABASE_URL.includes("YOUR")
);

/**
 * Send a passwordless sign-in link.
 * Resolves to null on success, or a message safe to show the user.
 *
 * ⚠️  `emailRedirectTo` MUST point at /auth/callback, not at the page you
 *     want the user to end up on. `@supabase/ssr` uses the PKCE flow, so
 *     the link comes back carrying a `?code=` that has to be exchanged for
 *     a session server-side. Pointing it at an ordinary page — which is
 *     what this did — means the user lands there still signed out, with no
 *     error shown anywhere.
 *
 *     Where they actually end up is carried in `?next=`, which the
 *     callback validates as a relative path before redirecting.
 *
 * @param next Relative path to land on after signing in.
 */
export async function sendMagicLink(
  email: string,
  next = "/discover"
): Promise<string | null> {
  if (!AUTH_CONFIGURED) {
    return "Add Supabase keys to .env.local to enable sign-in.";
  }

  const callback = new URL("/auth/callback", window.location.origin);
  callback.searchParams.set("next", next);

  const sb = createBrowserClient(SUPABASE_URL!, ANON!);
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: callback.toString() },
  });
  return error?.message ?? null;
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EMAIL + PASSWORD
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  RULE 9 SAYS "NEVER STORE ... PASSWORDS", AND THIS DOES NOT.
 *
 *      The password goes from this form to Supabase Auth over TLS and is
 *      salted and hashed there. MentorPool stores nothing — no plaintext,
 *      no hash, no reset token. It is the same boundary rule 9 already
 *      draws for payout details: they "live at the gateway; we keep an
 *      opaque reference". Here we do not even keep the reference.
 *
 *  ⚠️  NOTHING IN THIS FILE MAY LOG A PASSWORD. Not on failure, not in a
 *      correlation id, not in a thrown error. Supabase's own error is
 *      returned as a string and never carries the credential, which is why
 *      these return `error.message` rather than the error object.
 *
 *  ⚠️  MINIMUM LENGTH IS ENFORCED HERE AS WELL AS AT THE PROVIDER.
 *      Supabase's default floor is 6, which is too low to state as a
 *      promise to anybody. Checking locally also means the user is told
 *      before a round trip.
 */
export const MIN_PASSWORD_LENGTH = 10;

/** Shared, so the sign-in and sign-up paths cannot drift apart. */
function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters. Length matters far more than punctuation.`;
  }
  return null;
}

/**
 * ⚠️  `enabled` MUST BE THE CALLER'S OWN SERVER-CHECKED `enableEmailPasswordLogin`
 *     VALUE, NOT ASSUMED. This module is `"use client"` and cannot call
 *     `isEnabled()` itself (that needs `next/headers`), so every one of the
 *     four functions below takes the flag as a parameter and refuses before
 *     ever reaching Supabase — found in review: the flag previously only
 *     hid the password FIELD in `LoginForm`, so the exported function
 *     itself would still happily sign someone in if called directly
 *     (devtools, or a future caller that forgets to check first). That is
 *     now closed for every call this app makes.
 *
 *     ⚠️  IT DOES NOT CLOSE THE OTHER DOOR. Supabase Auth has no idea this
 *     app's `feature_flags` table exists — if the Supabase PROJECT's own
 *     Email provider is switched on, `signInWithPassword`/`signUp` succeed
 *     against Supabase's REST API directly, with or without this check, for
 *     anyone holding the public anon key. The only true kill switch for
 *     that is the Supabase dashboard's own provider toggle, which is why
 *     this flag ships off and the provider is not yet enabled there either
 *     (see docs/STATUS.md's own caveat).
 */
const PASSWORD_LOGIN_DISABLED = "Signing in with a password is not available right now.";

/**
 * Sign in with an existing email and password.
 *
 * No PKCE callback: `signInWithPassword` returns a session directly, and
 * `@supabase/ssr`'s browser client writes the cookies. The caller
 * navigates itself.
 */
export async function signInWithPassword(
  identifier: string,
  password: string,
  enabled: boolean
): Promise<string | null> {
  if (!enabled) return PASSWORD_LOGIN_DISABLED;
  if (!AUTH_CONFIGURED) {
    return "Add Supabase keys to .env.local to enable sign-in.";
  }
  if (!identifier.includes("@")) {
    const response = await fetch("/api/auth/password-signin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ identifier, password }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: unknown } | null;
      return typeof body?.error === "string" ? body.error : "That email or username and password do not match an account.";
    }
    return null;
  }

  const sb = createBrowserClient(SUPABASE_URL!, ANON!);
  const { error } = await sb.auth.signInWithPassword({ email: identifier, password });

  // ⚠️  ONE MESSAGE FOR "NO SUCH ACCOUNT" AND "WRONG PASSWORD". Supabase
  //     already answers both with `invalid_credentials`; keep it that way
  //     rather than helpfully distinguishing them, which would turn this
  //     form into a way to test whether an address has an account here.
  if (error) {
    return error.status === 400
      ? "That email and password do not match an account."
      : error.message;
  }
  return null;
}

/**
 * Create an account with a password.
 *
 * Whether the user must confirm by email first is a Supabase project
 * setting, not ours — so this reports what happened rather than assuming a
 * session now exists.
 */
export async function signUpWithPassword(
  email: string,
  password: string,
  enabled: boolean,
  next = "/discover"
): Promise<{ error: string | null; needsEmailConfirmation: boolean }> {
  if (!enabled) return { error: PASSWORD_LOGIN_DISABLED, needsEmailConfirmation: false };
  if (!AUTH_CONFIGURED) {
    return { error: "Add Supabase keys to .env.local to enable sign-up.", needsEmailConfirmation: false };
  }
  const problem = passwordProblem(password);
  if (problem) return { error: problem, needsEmailConfirmation: false };

  const callback = new URL("/auth/callback", window.location.origin);
  callback.searchParams.set("next", next);

  const sb = createBrowserClient(SUPABASE_URL!, ANON!);
  const { data, error } = await sb.auth.signUp({
    email, password, options: { emailRedirectTo: callback.toString() },
  });
  if (error) return { error: error.message, needsEmailConfirmation: false };

  // A user row with no session means the project requires confirmation.
  return { error: null, needsEmailConfirmation: !data.session };
}

/**
 * Start a password reset.
 *
 * ⚠️  ALWAYS REPORTS SUCCESS. Telling somebody "no account with that
 *     email" turns the reset form into an account-existence oracle — the
 *     same leak the sign-in message above avoids. The email either arrives
 *     or it does not.
 */
export async function sendPasswordReset(email: string, enabled: boolean): Promise<string | null> {
  if (!enabled) return PASSWORD_LOGIN_DISABLED;
  if (!AUTH_CONFIGURED) {
    return "Add Supabase keys to .env.local to enable password reset.";
  }
  const callback = new URL("/auth/callback", window.location.origin);
  callback.searchParams.set("next", "/login/new-password");

  const sb = createBrowserClient(SUPABASE_URL!, ANON!);
  await sb.auth.resetPasswordForEmail(email, { redirectTo: callback.toString() });
  return null;
}

/** Set a new password for the session the reset link just established. */
export async function updatePassword(password: string, enabled: boolean): Promise<string | null> {
  if (!enabled) return PASSWORD_LOGIN_DISABLED;
  if (!AUTH_CONFIGURED) return "Password updates are not available here.";
  const problem = passwordProblem(password);
  if (problem) return problem;

  const sb = createBrowserClient(SUPABASE_URL!, ANON!);
  const { error } = await sb.auth.updateUser({ password });
  return error?.message ?? null;
}

/** Start a configured OAuth provider through the shared PKCE callback. */
async function signInWithOAuthProvider(
  provider: "google" | "azure",
  next = "/discover"
): Promise<string | null> {
  if (!AUTH_CONFIGURED) {
    return "Add Supabase keys to .env.local to enable sign-in.";
  }

  const callback = new URL("/auth/callback", window.location.origin);
  callback.searchParams.set("next", next);

  const sb = createBrowserClient(SUPABASE_URL!, ANON!);
  const { error } = await sb.auth.signInWithOAuth({
    provider,
    options: { redirectTo: callback.toString() },
  });
  return error?.message ?? null;
}

/** Start Google sign-in. Enable the Google provider in Supabase first. */
export function signInWithGoogle(next = "/discover"): Promise<string | null> {
  return signInWithOAuthProvider("google", next);
}

/** Start Microsoft/Outlook sign-in through Supabase's Azure provider. */
export function signInWithMicrosoft(next = "/discover"): Promise<string | null> {
  return signInWithOAuthProvider("azure", next);
}

/**
 * Sign out and land on the home page.
 *
 * No vendor code — `/api/auth/signout` clears the session server-side for
 * either driver. A hard navigation, not `router.push`: signing out has to
 * clear every cached server-component render, and a soft push keeps them.
 */
export async function signOutAndReload(): Promise<void> {
  await fetch("/api/auth/signout", { method: "POST" });
  window.location.href = "/";
}
