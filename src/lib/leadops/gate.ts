import { cookies } from "next/headers";
import { SALES_COOKIE, readSalesToken, salesLoginConfigured } from "@/lib/sales/auth";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE SALES GATE — THE ONLY THING GUARDING /sales
 * ═══════════════════════════════════════════════════════════════════════
 *  LeadOps is not part of the product's identity model. It has no role,
 *  no admin scope and no feature flag: the owner's instruction is that
 *  it must not touch any of those. What it has is one cookie, minted
 *  from the `SALES_LOGIN_*` credential, carrying `purpose: "sales"` and
 *  signed with the sales password hash.
 *
 *  ⚠️  EVERY /api/sales ROUTE CALLS THIS ITSELF. Not once in a layout,
 *      not once in middleware. A page guard protects a page; an API
 *      route is its own front door and is reachable directly with curl.
 *      This is the same trap CLAUDE.md records for `/demo/personas`: the
 *      gate went on the PAGE, and 64 callers reached the underlying
 *      route without a browser cookie at all.
 *
 *  ⚠️  UNCONFIGURED MEANS 404, NOT 403 (RULE 7).
 *
 *      `salesLoginConfigured()` is false when `SALES_LOGIN_USERNAME` or
 *      `SALES_LOGIN_PASSWORD_SCRYPT` is unset — the state of any
 *      deployment that has not deliberately opened this door. In that
 *      state the door does not exist. A 403 would confirm the route is
 *      there and invite somebody to go looking for the password.
 *
 *  ⚠️  AND THE GATE IS NOT THE ONLY LAYER. Under migration 217 the nine
 *      LeadOps tables carry RLS with NO POLICY, and EXECUTE on every
 *      LeadOps function is revoked from `authenticated`. A signed-in
 *      product user who reached past this check would still read and
 *      write nothing.
 *
 *  ⚠️  IT NOW RETURNS A NAME, AND EVERY WRITE MUST PASS IT ON (218).
 *
 *      `operator` is the username carried inside the signed cookie
 *      payload, put there by `/api/sales/signin` after the password
 *      check. It reaches `audit_log.actor_label` — never `actor_id`,
 *      which is a uuid FK to `profiles` and means something else.
 *
 *      A route that gates on this and then omits `actorLabel` from its
 *      RPC call writes an unattributed audit row, which is the exact
 *      defect 218 exists to close. The label is a parameter with a
 *      default rather than a hard requirement in the database, because
 *      the inbound webhooks legitimately have no operator at all — so the
 *      compiler cannot catch an omission here and a reviewer has to.
 */

export type SalesGate =
  | {
      ok: true;
      /**
       * The gate-verified operator name. Pass it to every LeadOps write as
       * `actorLabel`.
       */
      operator: string;
    }
  /** The door is not configured at all. Answer 404 and say nothing. */
  | { ok: false; reason: "unconfigured" }
  /** Configured, and this caller has no valid cookie. */
  | { ok: false; reason: "signed_out" };

export async function salesGate(): Promise<SalesGate> {
  if (!salesLoginConfigured()) return { ok: false, reason: "unconfigured" };

  const jar = await cookies();
  const token = jar.get(SALES_COOKIE)?.value ?? null;

  /**
   * ⚠️  A `mp_demo_owner` COOKIE CANNOT PASS THIS, TWICE OVER: it is
   *     signed with a key derived from the sales credentials rather than
   *     `TEST_LOGIN_PASSWORD_SCRYPT`, and its payload says `demo_owner`
   *     rather than `sales`. Asserted in both directions by
   *     `src/lib/sales/auth.test.ts`, because "the doors are separate" is
   *     the kind of claim that stops being true during a refactor nobody
   *     thought touched it.
   *
   *     `readSalesToken` is the ONLY way to obtain the operator name, and
   *     it returns null unless the signature verifies — so a name that
   *     reaches an audit row cannot have come from an unsigned source.
   */
  const session = readSalesToken(token);
  if (!session) return { ok: false, reason: "signed_out" };
  return { ok: true, operator: session.operator };
}
