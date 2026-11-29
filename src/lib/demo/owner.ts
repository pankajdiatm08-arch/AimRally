import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyTestLoginPassword } from "@/lib/auth/testLoginCredential";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE DEMO OWNER — ONE LOGIN IN FRONT OF THE PERSONA PICKER
 * ═══════════════════════════════════════════════════════════════════════
 *  Requested by the product owner: sign in as themselves, then choose which
 *  seeded persona to look at. Before this, `/demo/personas` handed out a
 *  one-click session as any persona — including staff admin — to anyone who
 *  could reach the URL.
 *
 *  ⚠️  IT REUSES THE EXISTING LOWER-ENVIRONMENT CREDENTIAL, DELIBERATELY.
 *
 *      `TEST_LOGIN_USERNAME` + `TEST_LOGIN_PASSWORD_SCRYPT` already exist for
 *      `/admin/test-lab/login`, with a proper credential module behind them
 *      (`src/lib/auth/testLoginCredential.ts`): scrypt parameters validated
 *      rather than trusted, N forced to a power of two in range, a minimum
 *      salt length, a fixed key length, base64url, and `maxmem` set so a
 *      large N cannot fail with an allocation error that reads as a wrong
 *      password.
 *
 *      A first version of this file reimplemented all of that, worse — plain
 *      base64, no parameter validation, no `maxmem`. Two password
 *      implementations in one codebase is how one of them quietly stops being
 *      the one that gets fixed. Set the credential once with
 *      `npm run test-login:hash` and it opens both doors.
 *
 *  ⚠️  THE TWO DOORS ARE STILL DIFFERENT, WHICH IS WHY THIS FILE EXISTS.
 *
 *      `/admin/test-lab/login` signs you in AS the internal admin profile.
 *      This gate proves who is at the keyboard and then lets them CHOOSE a
 *      persona — including ones with no admin rights at all. Same credential,
 *      different outcome, so the cookie and its `purpose` are separate: an
 *      owner cookie can never be replayed as an admin session.
 *
 *  ⚠️  THIS IS NOT THE PRODUCT'S AUTH. It grants no role by itself. Choosing
 *      a persona still goes through `/api/dev/mock-signin`, which is refused
 *      unless a local driver is active, and every role guard still
 *      re-validates against `role_memberships`. Nothing here can create or
 *      elevate a real membership — admin still needs `granted_by` from a
 *      different internal admin, enforced by trigger.
 * ═══════════════════════════════════════════════════════════════════════
 */

export const DEMO_OWNER_COOKIE = "mp_demo_owner";
export const DEMO_OWNER_TTL_SECONDS = 12 * 60 * 60;

/**
 * ⚠️  `/sales` IS NOT A DOOR THIS FILE OPENS, AND THAT IS DELIBERATE.
 *
 *     LeadOps briefly reused this credential. It now has its own pair
 *     (`SALES_LOGIN_USERNAME` / `SALES_LOGIN_PASSWORD_SCRYPT`) in
 *     `src/lib/sales/auth.ts`, because `/sales` holds real people's
 *     contact details and this pair was built for a lower-environment
 *     demo. Separate secrets mean a leaked sales password cannot open
 *     the persona picker or the admin test lab, and vice versa.
 *
 *     What that file DOES reuse is `testLoginCredential.ts` — the scrypt
 *     work, for the reason the header above gives at length. Two
 *     password implementations, not two credentials, is the mistake.
 */

/** Configured at all? Decides whether the gate can be enforced. */
export function demoOwnerConfigured(): boolean {
  return Boolean(
    process.env.TEST_LOGIN_USERNAME?.trim() && process.env.TEST_LOGIN_PASSWORD_SCRYPT?.trim(),
  );
}

function constantTimeEquals(a: string, b: string): boolean {
  // HMAC both sides first: `timingSafeEqual` THROWS on a length mismatch, and
  // that throw is itself a length oracle. Hashing makes both sides 32 bytes.
  const key = "demo-owner-compare";
  return timingSafeEqual(
    createHmac("sha256", key).update(a).digest(),
    createHmac("sha256", key).update(b).digest(),
  );
}

export async function verifyDemoOwner(username: string, password: string): Promise<boolean> {
  const expectedUser = process.env.TEST_LOGIN_USERNAME?.trim().toLowerCase();
  const encoded = process.env.TEST_LOGIN_PASSWORD_SCRYPT?.trim();
  if (!expectedUser || !encoded) return false;

  /**
   * ⚠️  DERIVE THE KEY EVEN WHEN THE USERNAME IS WRONG.
   *
   *      Returning early on a bad username makes that response fast and a
   *      bad-password response slow — scrypt at N=32768 is deliberately
   *      ~100ms — so the username can be enumerated by timing alone. Both
   *      branches pay the same cost, and the two results are combined only
   *      at the end.
   */
  const userOk = constantTimeEquals(username.trim().toLowerCase(), expectedUser);
  const passwordOk = await verifyTestLoginPassword(password, encoded).catch(() => false);

  /**
   * ⚠️  ONE DIAGNOSTIC, BECAUSE THE FAILURE MODE IS OTHERWISE INVISIBLE.
   *
   *      A correct credential was rejected for an hour because Next's env
   *      loader expands `$` — the field separator in this encoding — so
   *      `scrypt$32768$8$1$…` reached the process as `scrypt-9dkAj9J…`: 21
   *      characters, no fields. Every symptom said "wrong password" and
   *      nothing pointed at the env file. Two wrong hypotheses were tried
   *      before instrumenting it.
   *
   *      So when verification fails, say whether the CREDENTIAL is even
   *      well-formed. Field count and length only — never the value, never
   *      the password, and only on failure, so a working setup stays quiet.
   */
  if (!passwordOk) {
    const fields = encoded.split("$").length;
    console.warn(
      `[demo-owner] password rejected. credential fields=${fields} (expect 6), length=${encoded.length}.` +
        (fields < 6
          ? " The stored credential is MALFORMED — every `$` in TEST_LOGIN_PASSWORD_SCRYPT must be escaped as `\\$` in .env.local. Re-run: npx tsx scripts/set-lower-env-login.ts <username> <password>"
          : ""),
    );
  }

  return userOk && passwordOk;
}

/* ── the session cookie ─────────────────────────────────────────────────── */

type OwnerPayload = { exp: number; purpose: "demo_owner" };

/**
 * The password hash doubles as the signing secret: it is already a
 * high-entropy server-side value, it never leaves the process, and using it
 * means changing the password invalidates every outstanding cookie for free.
 */
function signingSecret(): string {
  return process.env.TEST_LOGIN_PASSWORD_SCRYPT?.trim() ?? "";
}

export function mintDemoOwnerToken(ttlSeconds = DEMO_OWNER_TTL_SECONDS): string {
  const payload: OwnerPayload = {
    exp: Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds),
    purpose: "demo_owner",
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", signingSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyDemoOwnerToken(token: string | null | undefined): boolean {
  const secret = signingSecret();
  if (!token || !secret) return false;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra) return false;
  if (!constantTimeEquals(sig, createHmac("sha256", secret).update(body).digest("base64url"))) {
    return false;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<OwnerPayload>;
    return (
      payload.purpose === "demo_owner" &&
      typeof payload.exp === "number" &&
      payload.exp > Math.floor(Date.now() / 1000)
    );
  } catch {
    return false;
  }
}
