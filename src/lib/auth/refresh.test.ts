/**
 * ═══════════════════════════════════════════════════════════════════════
 *  KEEPING A SIGNED-IN SESSION ALIVE
 * ═══════════════════════════════════════════════════════════════════════
 *  The refresh has to happen somewhere that can WRITE a cookie. A Server
 *  Component cannot, so `db()` catches and discards the write with a comment
 *  saying middleware handles it — and for a long time no middleware did.
 *  These cases pin the three properties that make the fix real:
 *
 *    · a request with an auth cookie gets its token validated, and anything
 *      rotated is written onto the outgoing response
 *    · a request WITHOUT one costs nothing — no auth round-trip for a
 *      visitor who is not signed in, and nothing at all in offline mock mode
 *    · an auth server having a bad minute does not turn a page into a 500
 *
 *  ⚠️  ASSERTING "DID NOT THROW" ALONE WOULD BE VACUOUS. A function that
 *      returned immediately would satisfy it. So the positive case asserts
 *      the cookie actually landed on the response, and the negative case
 *      asserts the client was never even constructed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");

/** Calls recorded by the fake SDK, so a no-op cannot masquerade as a pass. */
let created = 0;
let getUserCalls = 0;
let behaviour: "rotate" | "quiet" | "throw" = "quiet";

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _anon: string,
    opts: { cookies: { set: (n: string, v: string, o: Record<string, unknown>) => void } },
  ) => {
    created++;
    return {
      auth: {
        getUser: async () => {
          getUserCalls++;
          if (behaviour === "throw") throw new Error("auth server unreachable");
          if (behaviour === "rotate") {
            // What @supabase/ssr does after a refresh: hand the new pair to
            // the `set` hook. In a Server Component this write is the one
            // that used to be thrown away.
            opts.cookies.set("sb-project-auth-token", "rotated-value", { path: "/" });
          }
          return { data: { user: { id: "u1" } }, error: null };
        },
      },
    };
  },
}));

const { refreshSessionCookies, hasSupabaseAuthCookie } = await import("./refresh");

type FakeReq = {
  cookies: {
    getAll: () => { name: string; value: string }[];
    get: (name: string) => { value: string } | undefined;
  };
};
type FakeRes = { cookies: { set: (c: Record<string, unknown>) => void } };

function request(names: string[]): FakeReq {
  const all = names.map((name) => ({ name, value: "v" }));
  return {
    cookies: {
      getAll: () => all,
      get: (name: string) => all.find((c) => c.name === name),
    },
  };
}
function response(): FakeRes & { written: Record<string, unknown>[] } {
  const written: Record<string, unknown>[] = [];
  return { written, cookies: { set: (c) => { written.push(c); } } };
}

// The fakes stand in for NextRequest/NextResponse, whose real constructors
// need a running Next runtime. Only the cookie surface is touched here.
const run = (req: FakeReq, res: FakeRes) =>
  refreshSessionCookies(
    req as unknown as Parameters<typeof refreshSessionCookies>[0],
    res as unknown as Parameters<typeof refreshSessionCookies>[1],
  );

beforeEach(() => { created = 0; getUserCalls = 0; behaviour = "quiet"; });

describe("hasSupabaseAuthCookie", () => {
  it("recognises the session cookie", () => {
    expect(hasSupabaseAuthCookie(request(["sb-project-auth-token"]) as never)).toBe(true);
  });

  it("recognises a chunked session, which is how a large one is stored", () => {
    // Split across `.0`/`.1` once the JWTs exceed a cookie's size limit. An
    // exact-name check would miss these and silently stop refreshing exactly
    // the accounts with the most in them.
    expect(hasSupabaseAuthCookie(request(["sb-project-auth-token.0", "sb-project-auth-token.1"]) as never)).toBe(true);
  });

  it("is false for a visitor who is not signed in", () => {
    expect(hasSupabaseAuthCookie(request([]) as never)).toBe(false);
    expect(hasSupabaseAuthCookie(request(["active_role", "theme"]) as never)).toBe(false);
  });

  it("is false in offline mock mode", () => {
    // `mock_uid` is the offline driver's whole session. Nothing to refresh,
    // and no reason to reach for an auth server that is not configured.
    expect(hasSupabaseAuthCookie(request(["mock_uid", "active_role"]) as never)).toBe(false);
  });
});

describe("refreshSessionCookies", () => {
  it("writes a rotated token onto the outgoing response", async () => {
    behaviour = "rotate";
    const res = response();
    await run(request(["sb-project-auth-token"]), res);

    expect(getUserCalls).toBe(1);
    expect(res.written).toHaveLength(1);
    expect(res.written[0]).toMatchObject({ name: "sb-project-auth-token", value: "rotated-value" });
  });

  it("validates the token with the auth server, not just the cookie", async () => {
    // getUser, never getSession: getSession trusts the cookie's own claims.
    // The fake has no getSession, so calling it would throw here.
    await run(request(["sb-project-auth-token"]), response());
    expect(getUserCalls).toBe(1);
  });

  it("does nothing at all without an auth cookie", async () => {
    const res = response();
    await run(request(["active_role"]), res);

    expect(created).toBe(0);
    expect(getUserCalls).toBe(0);
    expect(res.written).toHaveLength(0);
  });

  it("survives an auth server that is having a bad minute", async () => {
    behaviour = "throw";
    const res = response();
    // A rejected promise here would become a 500 on every page of the site.
    await expect(run(request(["sb-project-auth-token"]), res)).resolves.toBeUndefined();
    expect(getUserCalls).toBe(1);
  });

  it("leaves the response alone when nothing needed rotating", async () => {
    const res = response();
    await run(request(["sb-project-auth-token"]), res);
    expect(res.written).toHaveLength(0);
  });
});
