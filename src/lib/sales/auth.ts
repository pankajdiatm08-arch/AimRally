import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  parseTestLoginCredential,
  verifyTestLoginPassword,
} from "@/lib/auth/testLoginCredential";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE /sales CREDENTIAL — ITS OWN SECRET, AND ONE PER PERSON
 * ═══════════════════════════════════════════════════════════════════════
 *  LeadOps is not part of the product's identity model: it has no role,
 *  no admin scope and no feature flag. What it has is a credential gate.
 *
 *  ⚠️  A SEPARATE PAIR FROM `TEST_LOGIN_*`, AND THAT IS THE POINT.
 *
 *      An earlier revision of this feature reused the lower-environment
 *      credential. It was withdrawn: `/demo/personas` and
 *      `/admin/test-lab/login` are dev doors onto seeded data, and
 *      `/sales` holds real people's names, email addresses and phone
 *      numbers. Sharing one secret across both means a leaked sales
 *      password opens the admin test lab, and a leaked demo password
 *      opens a lead database. Two secrets, two blast radii.
 *
 *  ⚠️  IT REUSES `testLoginCredential.ts` FOR THE SCRYPT WORK, THOUGH.
 *
 *      Two CREDENTIALS is the design. Two password IMPLEMENTATIONS is
 *      the mistake `src/lib/demo/owner.ts` documents at length: a first
 *      version of that file rolled its own and produced plain base64
 *      with no parameter validation and no `maxmem`, which reads as
 *      "wrong password" with nothing pointing at the encoding. So the
 *      parsing, the scrypt parameters (N forced to a power of two in
 *      range, minimum salt length, fixed key length, base64url) and the
 *      constant-time digest compare all come from that one module, and
 *      this file is the thin layer above it.
 *
 * ─── 218: SEVERAL OPERATORS, EACH WITH THEIR OWN PASSWORD ─────────────
 *
 *  Until 218 there was ONE username and ONE password. Two consequences,
 *  and they were the same defect wearing two hats:
 *
 *    · the audit log could not say WHO, because "who" had only one
 *      possible value and it was a shared secret rather than a person;
 *    · revoking one person's access meant changing the password for
 *      everybody and redistributing it.
 *
 *  `SALES_LOGIN_USERS` is a comma-separated list of
 *  `username:scryptHash` pairs. Adding a person is adding an entry;
 *  revoking one is removing an entry, and it takes effect on the next
 *  request — see `signingSecret()` for why it also kills their cookie.
 *
 *  ⚠️  THE ORIGINAL SINGLE PAIR STILL WORKS, AND IS EVALUATED LAST.
 *
 *      `SALES_LOGIN_USERNAME` + `SALES_LOGIN_PASSWORD_SCRYPT` are
 *      appended to the list, so a deployment that has only ever set those
 *      is unchanged. They come LAST so that an entry in
 *      `SALES_LOGIN_USERS` with the same username WINS — otherwise
 *      re-setting an existing person's password would appear to succeed
 *      and silently keep the old one, which is the sort of trap that is
 *      only discovered during an incident.
 *
 *  ⚠️  THE SIGNING SECRET IS DERIVED FROM EVERY CONFIGURED CREDENTIAL.
 *      Changing any password, or adding or removing any operator,
 *      invalidates every outstanding sales cookie and nothing else. That
 *      is what makes removal a real revocation rather than a note for the
 *      next login. It also means a sales cookie and a demo cookie can
 *      never be signed with the same key even if somebody sets both env
 *      vars to the same hash, because this one is hashed with its own
 *      domain-separation string and that one is not.
 * ═══════════════════════════════════════════════════════════════════════
 */

export const SALES_COOKIE = "mp_sales";
export const SALES_TTL_SECONDS = 12 * 60 * 60;

/**
 * A username is an operator NAME, not free text. The charset is narrow on
 * purpose: it is written into `audit_log.actor_label`, rendered in a
 * console, and parsed out of an env var whose separators are `,` and `:`.
 */
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/;

export type SalesCredential = {
  /** Lower-cased, trimmed. The value that reaches `actor_label`. */
  readonly username: string;
  /** `scrypt$N$r$p$salt$key`. Never the password. */
  readonly encoded: string;
};

/** Warn once per distinct misconfiguration rather than on every request. */
const warned = new Set<string>();
function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

/**
 * Every configured operator, in evaluation order.
 *
 * Entries that do not parse are DROPPED rather than treated as a wildcard
 * — rule 7. A malformed entry is loud (one warning, naming no value) and
 * closed, not open.
 */
export function salesCredentials(): SalesCredential[] {
  const out: SalesCredential[] = [];
  const seen = new Set<string>();

  const push = (rawUser: string, rawHash: string, origin: string): void => {
    const username = rawUser.trim().toLowerCase();
    const encoded = rawHash.trim();
    if (!username || !encoded) return;
    if (!USERNAME_RE.test(username)) {
      warnOnce(
        `bad-username:${origin}:${username.length}`,
        `[sales-login] ignoring a ${origin} entry: the username is not ${USERNAME_RE.source}. ` +
          `Use lower-case letters, digits, dot, underscore or hyphen, 2-40 characters.`,
      );
      return;
    }
    if (!parseTestLoginCredential(encoded)) {
      /**
       * ⚠️  THE ONE FAILURE MODE THAT IS OTHERWISE INVISIBLE. Next loads
       *     env files through `@next/env`, which runs dotenv-expand. An
       *     unescaped `$` starts a VARIABLE REFERENCE, and this encoding
       *     uses `$` as its field separator — so `scrypt$32768$8$1$…`
       *     reaches the process as 21 characters with no fields at all,
       *     and every symptom says "wrong password".
       *
       *     Field count and length only. Never the value.
       */
      warnOnce(
        `bad-hash:${origin}:${username}`,
        `[sales-login] ignoring the credential for one ${origin} operator: the stored hash is ` +
          `MALFORMED (fields=${encoded.split("$").length}, expect 6, length=${encoded.length}). ` +
          `Every \`$\` must be escaped as \`\\$\` in .env.local — re-run: ` +
          `npx tsx scripts/set-sales-login.ts <username> <password>`,
      );
      return;
    }
    if (seen.has(username)) return;
    seen.add(username);
    out.push({ username, encoded });
  };

  // The multi-user list first, so it wins over the legacy pair.
  for (const entry of (process.env.SALES_LOGIN_USERS ?? "").split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf(":");
    if (at <= 0) {
      warnOnce(
        `no-colon:${trimmed.length}`,
        "[sales-login] ignoring a SALES_LOGIN_USERS entry with no `username:hash` separator.",
      );
      continue;
    }
    push(trimmed.slice(0, at), trimmed.slice(at + 1), "SALES_LOGIN_USERS");
  }

  push(
    process.env.SALES_LOGIN_USERNAME ?? "",
    process.env.SALES_LOGIN_PASSWORD_SCRYPT ?? "",
    "SALES_LOGIN_USERNAME",
  );

  /**
   * ⚠️  HETEROGENEOUS SCRYPT PARAMETERS ARE A TIMING ORACLE, SO THEY ARE
   *     REPORTED.
   *
   *     `authenticateSalesOperator` performs exactly ONE derivation per
   *     attempt — against the matched credential, or against the first
   *     one as a decoy when the username is unknown. That is only
   *     constant-cost if every credential costs the same to derive.
   *     `createTestLoginCredential` always writes N=32768, r=8, p=1, so
   *     anything the script produced is uniform; a hand-edited entry with
   *     a different N would make an unknown username measurably faster or
   *     slower than a known one.
   */
  if (out.length > 1) {
    const params = out.map((c) => {
      const p = parseTestLoginCredential(c.encoded);
      return p ? `${p.n}:${p.r}:${p.p}` : "?";
    });
    const distinct = new Set(params);
    if (distinct.size > 1) {
      warnOnce(
        `mixed-params:${[...distinct].sort().join("|")}`,
        "[sales-login] the configured operators do not share scrypt parameters. " +
          "Verification still works, but the cost of one attempt now depends on WHICH " +
          "username was supplied, which leaks whether a username exists. Re-set every " +
          "operator with scripts/set-sales-login.ts so they match.",
      );
    }
  }

  return out;
}

/**
 * Configured at all?
 *
 * ⚠️  FALSE MEANS THE DOOR DOES NOT EXIST, NOT THAT IT IS OPEN. `/sales`
 *     answers 404 in this state — rule 7, fail closed. A 403 or a login
 *     form would confirm the route is there and invite somebody to go
 *     looking for the password.
 */
export function salesLoginConfigured(): boolean {
  return salesCredentials().length > 0;
}

function constantTimeEquals(a: string, b: string): boolean {
  // HMAC both sides first: `timingSafeEqual` THROWS on a length mismatch,
  // and that throw is itself a length oracle. Hashing makes both 32 bytes.
  // The key is namespaced to this module so a digest computed here can
  // never be compared against one computed for the demo door.
  const key = "sales-login-compare";
  return timingSafeEqual(
    createHmac("sha256", key).update(a).digest(),
    createHmac("sha256", key).update(b).digest(),
  );
}

/**
 * Who is at the keyboard? Returns the CANONICAL username on success, so
 * the caller signs the name this module verified rather than the string
 * the browser sent.
 *
 * ⚠️  THE SAME AMOUNT OF WORK HAPPENS WHATEVER THE ANSWER. Three rules,
 *     and the third only became necessary with more than one operator:
 *
 *      1. **Derive the key even when the username is unknown.** Returning
 *         early on a bad username makes that response fast and a
 *         bad-password response slow — scrypt at N=32768 is deliberately
 *         ~100ms — so a username can be enumerated by timing alone. When
 *         no username matches, the derivation still runs, against the
 *         FIRST configured credential as a decoy, and the result is
 *         discarded.
 *
 *      2. **Compare with HMAC-then-`timingSafeEqual`.** See
 *         `constantTimeEquals`: the naive compare throws on a length
 *         mismatch and the throw is a length oracle.
 *
 *      3. **Do not stop at the first matching username.** The obvious
 *         loop — `for (c of creds) if (match(c)) return verify(c)` —
 *         performs one comparison for the first operator and N for the
 *         last, so the position of a name in the list is measurable, and
 *         the list is ordered by whoever was added first. The loop below
 *         compares EVERY entry with no early exit and records only the
 *         first index that matched, so the comparison cost depends on how
 *         many operators exist and not on which one you named.
 *
 *     What is NOT defended: the number of configured operators is
 *     observable in the aggregate, and a hand-edited credential with
 *     different scrypt parameters reintroduces (1) — reported by
 *     `salesCredentials()` rather than silently tolerated.
 */
export async function authenticateSalesOperator(
  username: string,
  password: string,
): Promise<string | null> {
  const creds = salesCredentials();
  if (creds.length === 0) return null;

  const candidate = username.trim().toLowerCase();

  let matchIndex = -1;
  for (let i = 0; i < creds.length; i += 1) {
    // No `break`, and the assignment is guarded rather than the loop: the
    // work must not depend on where the answer is.
    const hit = constantTimeEquals(candidate, creds[i]!.username);
    if (hit && matchIndex === -1) matchIndex = i;
  }

  // Exactly one derivation, always. `creds[0]` is the decoy.
  const target = creds[matchIndex === -1 ? 0 : matchIndex]!;
  const passwordOk = await verifyTestLoginPassword(password, target.encoded).catch(() => false);

  if (matchIndex === -1 || !passwordOk) {
    /**
     * ⚠️  ONE DIAGNOSTIC, AND IT NAMES NOTHING.
     *
     *     Counts and lengths only — never the username, never the
     *     password, never the hash, and not even WHICH half was wrong.
     *     Logs get shipped somewhere, and "the username existed" is a
     *     fact about a person's credential even though it is not a value.
     *     `salesCredentials()` separately warns when a STORED credential
     *     is malformed, which is the failure that used to be
     *     indistinguishable from a wrong password and cost an hour.
     *
     *     ⚠️  IT NOW FIRES ON A WRONG USERNAME TOO. The version before
     *         218 logged only when `passwordOk` was false, so an attempt
     *         with a bad username and a GOOD password — the shape a
     *         person produces on their first day — failed in complete
     *         silence.
     */
    console.warn(
      `[sales-login] rejected. operators configured=${creds.length}, ` +
        `credential fields=${target.encoded.split("$").length} (expect 6), ` +
        `length=${target.encoded.length}.`,
    );
  }

  return matchIndex !== -1 && passwordOk ? creds[matchIndex]!.username : null;
}

/**
 * Kept as a boolean for the callers and tests that only ask "may this
 * person in?". Anything that needs to RECORD who they are wants
 * `authenticateSalesOperator`, because only that returns the canonical
 * name this module verified.
 */
export async function verifySalesLogin(username: string, password: string): Promise<boolean> {
  return (await authenticateSalesOperator(username, password)) !== null;
}

/* ── the session cookie ─────────────────────────────────────────────────── */

/**
 * ⚠️  `purpose` PLUS A DIFFERENT SIGNING KEY. Either alone would be
 *     enough; both together mean a demo-owner cookie fails the signature
 *     check here AND would fail the purpose check if it somehow passed.
 *     `owner.ts` insists on `"demo_owner"` for the same reason in the
 *     other direction. Widening either check to accept the other's
 *     tokens would silently merge two doors that exist to be separate.
 *
 * ⚠️  `operator` IS NOT A CLIENT CLAIM, AND THAT DISTINCTION IS THE WHOLE
 *     REASON IT MAY BE WRITTEN TO AN AUDIT LOG.
 *
 *     An earlier revision refused to record the username, reasoning that
 *     a name in an audit log reads as proof and this one would be a
 *     claim. The premise was right and the conclusion was wrong: at that
 *     time the payload held only `{exp, purpose}`, so a username would
 *     have had to come from somewhere unauthenticated — a header, a form
 *     field, a second cookie. It is now INSIDE the signed payload, put
 *     there by `/api/sales/signin` only after
 *     `authenticateSalesOperator` returned it. Forging it requires the
 *     signing secret, which is a hash of every configured password and
 *     never leaves the process.
 *
 *     What it still is not: a platform identity. Migration 218 writes it
 *     to `audit_log.actor_label`, never `actor_id`, and the column
 *     comment says so.
 */
type SalesPayload = { exp: number; purpose: "sales"; operator: string };

/** What a valid cookie proves. */
export type SalesSession = { readonly operator: string };

/**
 * A hash of every configured credential, domain-separated.
 *
 * Three properties, all load-bearing:
 *
 *  · it is high-entropy and server-side, and never leaves the process;
 *  · changing ANY password — or adding or removing ANY operator —
 *    invalidates every outstanding sales cookie, which is what turns
 *    "remove the entry" into a real revocation rather than a note for
 *    next time;
 *  · it can never collide with the demo door's secret, which is the raw
 *    `TEST_LOGIN_PASSWORD_SCRYPT`, because this one is a SHA-256 over a
 *    prefixed, sorted list. Before 218 an operator who set both env vars
 *    to the same hash left `purpose` as the only separation.
 *
 * Empty when nothing is configured, so `verifySalesToken` refuses
 * everything in that state including a token it minted itself.
 */
function signingSecret(): string {
  const creds = salesCredentials();
  if (creds.length === 0) return "";
  // Sorted, so the order entries happen to appear in the env var cannot
  // change the secret and log everybody out after a cosmetic edit.
  const canonical = creds
    .map((c) => `${c.username}:${c.encoded}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(`mp-sales-cookie-v1\n${canonical}`).digest("base64url");
}

/**
 * Mint a cookie for an operator whose password was just verified.
 *
 * `operator` is required. There is no overload that mints an anonymous
 * sales cookie: one would be indistinguishable from a real session at the
 * gate and would put a NULL back in the audit log, which is the defect
 * this whole change exists to remove.
 */
export function mintSalesToken(operator: string, ttlSeconds = SALES_TTL_SECONDS): string {
  const name = operator.trim().toLowerCase();
  if (!USERNAME_RE.test(name)) {
    throw new Error("mintSalesToken: refusing to sign a token with no verified operator name");
  }
  const payload: SalesPayload = {
    exp: Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds),
    purpose: "sales",
    operator: name,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", signingSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

/**
 * The only way to learn who a cookie belongs to.
 *
 * Returns null unless the signature verifies, the purpose is `sales`, the
 * expiry is in the future AND the operator name is well-formed. There is
 * no path through this function that yields a name without a valid
 * signature — which is the property that lets the caller write that name
 * into an audit row.
 *
 * ⚠️  IT ALSO REFUSES A VALID SIGNATURE OVER AN OPERATOR WHO IS NO LONGER
 *     CONFIGURED — but not by checking the list. Removing an operator
 *     changes `signingSecret()`, so their cookie fails the signature
 *     check along with everybody else's. That is deliberate: a per-name
 *     check would leave the OTHER operators signed in while the removed
 *     one's cookie was merely rejected, and "everyone signs in again" is
 *     the honest cost of a revocation.
 */
export function readSalesToken(token: string | null | undefined): SalesSession | null {
  const secret = signingSecret();
  if (!token || !secret) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra) return null;
  if (!constantTimeEquals(sig, createHmac("sha256", secret).update(body).digest("base64url"))) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as Partial<SalesPayload>;
    if (payload.purpose !== "sales") return null;
    if (typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (typeof payload.operator !== "string" || !USERNAME_RE.test(payload.operator)) return null;
    return { operator: payload.operator };
  } catch {
    return null;
  }
}

/** "Is this cookie valid?" — the same question, without the name. */
export function verifySalesToken(token: string | null | undefined): boolean {
  return readSalesToken(token) !== null;
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  WHAT THIS CREDENTIAL STILL DOES NOT GIVE YOU
 * ═══════════════════════════════════════════════════════════════════════
 *  Both of the risks this file used to record here are now closed:
 *  `audit_log.actor_label` carries the gate-verified operator name (218),
 *  and `SALES_LOGIN_USERS` makes revocation the removal of one entry.
 *  What remains:
 *
 *   1. **It is still not an account.** There is no password reset, no
 *      second factor, no session list and no lockout that survives a
 *      restart or a second instance — `/api/sales/signin` keeps its
 *      attempt counter in process memory and says so. scrypt at N=32768
 *      costing ~100ms a guess is doing most of the work.
 *   2. **A shared entry is still possible.** Nothing stops two people
 *      using one operator name; the audit log would then name a
 *      credential rather than a person. That is a process problem and
 *      this module cannot detect it.
 *   3. **Revocation logs everybody out.** Removing one operator changes
 *      the signing secret, so every outstanding cookie is refused. That
 *      is the right trade for a revocation and the wrong one for routine
 *      churn.
 *
 *  It fails closed when unset, so the exposure exists only where
 *  `SALES_LOGIN_*` is deliberately configured. If this is ever pointed at
 *  a production lead database, it should be replaced by real accounts.
 * ═══════════════════════════════════════════════════════════════════════
 */
