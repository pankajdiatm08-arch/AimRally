/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirror of migration 265's `trg_a_campaign_state_is_rpc_only` — a
 *  client never writes a pool's state, money or identity directly.
 * ═══════════════════════════════════════════════════════════════════════
 *  `campaigns_owner_update` (010:173) lets an originator UPDATE every column
 *  of their pool, so without this an originator could PATCH `status` and
 *  `mentor_id` straight onto the row and name any partner past every check.
 *  The same shape as `sessionWrites.ts` (256): a CLIENT write is any
 *  `MockQuery` whose caller is not the service context, and the RPC mirrors
 *  in rpc.ts, which mutate `store.rows()` directly, are untouched.
 *
 *  `campaignWrites.test.ts` pins the column list to migration 265's SQL.
 */
import type { MockStore, Row } from "./store";

export const CAMPAIGN_PROTECTED_COLUMNS = [
  "status", "mentor_id", "mentor_outline",
  "origin", "originator_id",
  "per_learner_paise", "viability_paise", "floor_learners",
  "vertical_key", "expires_at", "visibility",
] as const;

const empty = (v: unknown): boolean => v === null || v === undefined || v === "";
const same = (a: unknown, b: unknown): boolean => (empty(a) && empty(b)) || a === b;

/** Protected columns `patch` would change on `row`, sorted — like the SQL. */
export function campaignProtectedChanges(row: Row, patch: Row): string[] {
  return CAMPAIGN_PROTECTED_COLUMNS
    .filter((c) => Object.prototype.hasOwnProperty.call(patch, c) && !same(row[c], patch[c]))
    .sort();
}

/**
 * Protected columns a client-inserted pool sets, sorted. A new pool is a
 * request still gathering, naming nobody to teach it, publicly visible — and
 * it may claim to be started by a partner only if its creator is one.
 */
export function campaignInsertProtected(store: MockStore, uid: string | null, row: Row): string[] {
  const out: string[] = [];
  if (!empty(row.status) && row.status !== "gathering_learners") out.push("status");
  if (!empty(row.mentor_id)) out.push("mentor_id");
  if (!empty(row.mentor_outline)) out.push("mentor_outline");
  if (!empty(row.visibility) && row.visibility !== "public") out.push("visibility");
  if (row.origin === "mentor") {
    const partner = Boolean(uid) && store.rows("role_memberships").some(
      (r) => r.user_id === uid && r.role === "mentor" && r.status === "active");
    if (!partner) out.push("origin");
  }
  return out.sort();
}

/** The exact refusal text migration 265 raises. */
export function campaignFieldProtected(cols: readonly string[]): string {
  return `CAMPAIGN_FIELD_PROTECTED: ${cols.join(", ")} can only be changed through the pool's own actions, not by writing the row`;
}
