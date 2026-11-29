/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SERVER-SIDE SIGN-IN COMPLETION — PORTABILITY SEAM #2, THIRD PART
 * ═══════════════════════════════════════════════════════════════════════
 *  `browser.ts` starts a sign-in (sends the link). `guards.ts` reads the
 *  resulting identity. This file is the step in between that was missing:
 *  turning what the email link carries into an actual session cookie.
 *
 *  ⚠️  WHY THIS EXISTS AT ALL.
 *
 *      `sendMagicLink` used `emailRedirectTo: <origin>/discover`, and
 *      /discover is an ordinary page. `@supabase/ssr` uses the PKCE flow,
 *      so the emailed link comes back as `?code=<auth code>` which has to
 *      be exchanged server-side for a session. Nothing did that exchange.
 *
 *      The visible result would have been: click the link, land on
 *      /discover with a code in the URL, and still be signed out — with no
 *      error anywhere. Nobody caught it because the mock sign-in panel is
 *      what everyone actually used, and it bypasses this path entirely.
 *      **Real sign-in has never worked.**
 *
 *  Two link formats are handled, because Supabase emits either depending
 *  on the project's email template version:
 *
 *    · `?code=...`                  PKCE, exchanged for a session
 *    · `?token_hash=...&type=...`   the newer verifyOtp form
 *
 *  Supporting both costs a dozen lines and removes an entire class of
 *  "it works on my project but not yours".
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export type SignInOutcome =
  | { ok: true; userId: string; provider: string }
  | { ok: false; reason: string };

/** Anything Supabase might send back on an email link. */
export type CallbackParams = {
  code: string | null;
  tokenHash: string | null;
  type: string | null;
  /** Supabase's own error passthrough, e.g. an expired link. */
  error: string | null;
  errorDescription: string | null;
};

/**
 * Exchange whatever the link carried for a session cookie.
 *
 * Returns a plain reason string rather than a vendor error, so no vendor
 * type crosses the seam — same rule as browser.ts.
 */
export async function completeSignIn(params: CallbackParams): Promise<SignInOutcome> {
  // Supabase reports expired or already-used links this way rather than by
  // failing the exchange, so check it first or the message is unhelpful.
  if (params.error) {
    return {
      ok: false,
      reason: params.errorDescription ?? params.error,
    };
  }

  if (!URL || !ANON || URL.includes("YOUR")) {
    return { ok: false, reason: "Sign-in is not configured on this environment." };
  }
  if (!params.code && !params.tokenHash) {
    return { ok: false, reason: "That sign-in link is incomplete. Request a new one." };
  }

  const store = await cookies();
  const sb = createServerClient(URL, ANON, {
    cookies: {
      get: (name: string) => store.get(name)?.value,
      set: (name: string, value: string, options: CookieOptions) => {
        store.set({ name, value, ...options });
      },
      remove: (name: string, options: CookieOptions) => {
        store.set({ name, value: "", ...options });
      },
    },
  });

  const { error } = params.code
    ? await sb.auth.exchangeCodeForSession(params.code)
    : await sb.auth.verifyOtp({
        token_hash: params.tokenHash!,
        // `email` covers magic links and email OTP; `recovery` and `invite`
        // arrive with their own type and must be passed through unchanged.
        type: (params.type ?? "email") as "email" | "recovery" | "invite" | "magiclink",
      });

  if (error) {
    // Almost always an expired or already-consumed link. Say that, rather
    // than leaking the vendor's wording.
    return {
      ok: false,
      reason: "That sign-in link has expired or was already used. Request a new one.",
    };
  }

  const { data: verified, error: userError } = await sb.auth.getUser();
  if (userError || !verified.user) {
    await sb.auth.signOut();
    return { ok: false, reason: "The sign-in completed but the account could not be verified." };
  }
  const metadata = verified.user.app_metadata as Record<string, unknown> | undefined;
  const providers = Array.isArray(metadata?.providers) ? metadata.providers.map(String) : [];
  const provider = String(metadata?.provider ?? providers[0] ?? "email").toLowerCase();
  return { ok: true, userId: verified.user.id, provider };
}

/**
 * Validate the `?next=` a sign-in link carries.
 *
 * ⚠️  OPEN-REDIRECT GUARD. Redirecting to an attacker-supplied absolute URL
 *     straight after authenticating is the classic phishing assist: the
 *     victim clicks a genuine link from a genuine email, authenticates
 *     genuinely, and is then handed to `evil.example` — which now looks
 *     like part of the sign-in flow.
 *
 *     Only a single-slash-rooted RELATIVE path is accepted. `//evil.example`
 *     is protocol-relative and therefore absolute; both it and a full URL
 *     are discarded in favour of the default.
 *
 * Lives here rather than in the route so it can be unit tested — a
 * security control nobody can test is a security control nobody can trust.
 */
export function safeNext(raw: string | null, fallback = "/discover"): string {
  if (!raw) return fallback;
  if (!raw.startsWith("/")) return fallback;
  if (raw.startsWith("//")) return fallback;
  // `/\evil.example` is treated as protocol-relative by some browsers.
  if (raw.startsWith("/\\")) return fallback;
  return raw;
}

/**
 * Mint a real session for an EXISTING user id, with no password and no
 * email link for them to click — used where identity has already been
 * proven some other way (a phone OTP, an admin's evidence review) and the
 * only thing left to do is hand over a session.
 *
 * ⚠️  THE PIECE THAT WAS MISSING FOR ACCOUNT RECOVERY (025), NOW SHARED.
 *     `auth.admin.generateLink` mints a link for an EMAIL identity; there is
 *     no equivalent for a bare user id. So this reads the user's own email
 *     back from Supabase first, generates a magic link for it, and feeds
 *     the link's `hashed_token` into `completeSignIn` — the SAME exchange
 *     `/auth/callback` already performs for an emailed magic link. One
 *     place a session cookie is ever set, not two.
 *
 * ⚠️  NOT PROVEN OFFLINE. `auth.admin.getUserById` / `generateLink` are real
 *     Admin API calls, correct per Supabase's documented shape, and have
 *     never executed against a live project — the same caveat J4 carries
 *     for every trigger and policy in this codebase.
 */
export async function issueSessionForUserId(userId: string): Promise<SignInOutcome> {
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!URL || !ANON || !service || URL.includes("YOUR")) {
    return { ok: false, reason: "Sign-in is not configured on this environment." };
  }

  const admin = createClient(URL, service, { auth: { autoRefreshToken: false, persistSession: false } });

  const { data: got, error: getErr } = await admin.auth.admin.getUserById(userId);
  if (getErr || !got.user?.email) {
    return { ok: false, reason: "Could not resolve that account." };
  }

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink", email: got.user.email,
  });
  if (linkErr || !link?.properties?.hashed_token) {
    return { ok: false, reason: "Could not issue a session for that account." };
  }

  return completeSignIn({
    code: null, tokenHash: link.properties.hashed_token, type: "magiclink",
    error: null, errorDescription: null,
  });
}

/** Sign out on the server, clearing the session cookies. */
export async function endSession(): Promise<void> {
  if (!URL || !ANON || URL.includes("YOUR")) return;

  const store = await cookies();
  const sb = createServerClient(URL, ANON, {
    cookies: {
      get: (name: string) => store.get(name)?.value,
      set: (name: string, value: string, options: CookieOptions) => {
        store.set({ name, value, ...options });
      },
      remove: (name: string, options: CookieOptions) => {
        store.set({ name, value: "", ...options });
      },
    },
  });

  await sb.auth.signOut();
}
