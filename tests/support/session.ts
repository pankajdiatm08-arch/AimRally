/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SESSION INJECTION
 * ═══════════════════════════════════════════════════════════════════════
 *  Signing in through the UI is not available to this harness: the app sends
 *  a magic link, and there is no /auth/callback route to exchange the code,
 *  so a browser-driven sign-in cannot produce a server-readable session.
 *
 *  Rather than hand-craft the auth cookie — whose name, base64 prefix and
 *  3180-byte chunking are @supabase/ssr implementation details that change
 *  between minor versions — this asks the library to serialise the session
 *  itself, against an in-memory cookie jar, and copies the result into the
 *  browser context.
 *
 *  The app's server client then reads cookies written by the same library at
 *  the same version, so the format cannot drift out from under the suite. If
 *  the contract does change, `issueSessionCookies` throws instead of handing
 *  back a context that silently looks signed out.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { env } from "./env";
import { serviceClient } from "./db";

/** Shape accepted by BrowserContext.addCookies(). */
export type InjectableCookie = {
  name: string;
  value: string;
  url: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Lax" | "Strict" | "None";
};

/**
 * ⚠️  ON A LOCAL DRIVER, "SIGNED IN" IS ONE COOKIE — AND THAT IS THE APP'S
 *     OWN MECHANISM, NOT A FORGERY.
 *
 *     There is no GoTrue offline, so `signInWithPassword` cannot work and
 *     the library threw "Your project's URL and Key are required to create
 *     a Supabase client!" before a single scenario could sign anybody in.
 *
 *     `src/lib/db/mock/client.ts` defines identity as the `mock_uid` cookie
 *     naming a profile id — it is what `/api/dev/mock-signin`,
 *     `/api/admin/test-lab/login` and the persona switcher all set. So the
 *     harness sets the same cookie rather than inventing a parallel
 *     session: if that mechanism changes, these scenarios break loudly
 *     instead of quietly testing something the app no longer does.
 *
 *     The profile id is looked up through the arrangement channel, so a
 *     scenario that signs in as an actor it never created fails on a
 *     missing profile rather than on a cookie that names nobody.
 */
async function localSessionCookies(email: string): Promise<InjectableCookie[]> {
  const { data, error } = await serviceClient()
    .from("profiles")
    .select("id, email")
    .ilike("email", email)
    .maybeSingle();
  if (error) throw new Error(`[session] could not look up ${email}: ${error.message}`);
  const row = data as { id?: string } | null;
  if (!row?.id) {
    throw new Error(
      `[session] no profile for ${email}.\n` +
        "On a local driver a sign-in is the `mock_uid` cookie naming an " +
        "existing profile, so the actor must be created before signing in.",
    );
  }
  /**
   * ⚠️  `mock_boot` IS NOT OPTIONAL. WITHOUT IT EVERY SCENARIO IS SIGNED OUT.
   *
   *     A persona session is scoped to the server process that issued it
   *     (`src/lib/db/bootId.ts`) — that is what stops a dev-server restart
   *     leaving the previous admin logged in, and what stops a `mock_uid`
   *     minted before `/demo/personas` was gated from working forever.
   *
   *     Both identity readers require the pair, so a hand-built `mock_uid`
   *     alone now reads as anonymous. This harness builds it by hand because
   *     it signs in as profiles the scenario just created, not as one of the
   *     fixed personas `/api/dev/mock-signin` knows — so it asks the server
   *     for its boot id instead.
   */
  const health = await fetch(`${env.baseUrl}/api/health`, { cache: "no-store" });
  const bootId = ((await health.json().catch(() => ({}))) as { data?: { bootId?: string } })
    .data?.bootId;
  if (!bootId) {
    throw new Error(
      "[session] /api/health returned no bootId.\n" +
        "A local sign-in needs the `mock_boot` cookie to match the running " +
        "server, and only a local driver reports it. Is the app running on " +
        "DB_DRIVER=mock or pglite?",
    );
  }

  const shared = {
    url: env.baseUrl,
    // Matches how the app sets them (see mock-signin/route.ts).
    httpOnly: true,
    secure: env.baseUrl.startsWith("https://"),
    sameSite: "Lax" as const,
  };

  return [
    { name: "mock_uid", value: row.id, ...shared },
    { name: "mock_boot", value: bootId, ...shared },
  ];
}

export async function issueSessionCookies(
  email: string,
  password: string
): Promise<InjectableCookie[]> {
  if (env.driver !== "supabase") return localSessionCookies(email);

  const jar = new Map<string, string>();

  const sb = createServerClient(env.supabaseUrl, env.anonKey, {
    cookies: {
      get: (name: string) => jar.get(name),
      set: (name: string, value: string, _options: CookieOptions) => {
        jar.set(name, value);
      },
      remove: (name: string, _options: CookieOptions) => {
        jar.delete(name);
      },
    },
  });

  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`[session] sign-in failed for ${email}: ${error.message}`);
  if (!data.session) throw new Error(`[session] sign-in for ${email} returned no session`);

  if (jar.size === 0) {
    throw new Error(
      "[session] @supabase/ssr wrote no cookies during sign-in.\n" +
        "The cookie contract has changed — fix tests/support/session.ts rather " +
        "than working around it, or every authenticated scenario will run as " +
        "an anonymous visitor and still pass some assertions."
    );
  }

  const secure = env.baseUrl.startsWith("https://");
  return [...jar.entries()].map(([name, value]) => ({
    name,
    value,
    url: env.baseUrl,
    // The real browser client stores these readable by client-side JS.
    httpOnly: false,
    secure,
    sameSite: "Lax" as const,
  }));
}
