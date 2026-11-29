/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirror of migration 256 — a client never writes a class's state
 *  columns directly.
 * ═══════════════════════════════════════════════════════════════════════
 *  In Postgres this is `trg_a_session_state_is_rpc_only`, which refuses a
 *  change to any of `session_protected_columns()` when `current_user` is
 *  `authenticated` or `anon`. Definer RPCs run as their owner and pass.
 *
 *  The mock has no roles and no triggers. Its equivalent of "a client wrote
 *  the row" is a `MockQuery` whose caller is NOT the service context — the
 *  request client `createMockClient()` builds. RPC mirrors in rpc.ts mutate
 *  `store.rows()` directly, which is this driver's "definer function", and
 *  are untouched — exactly as the RPCs are in Postgres.
 *
 *  `sessionWrites.test.ts` pins this list to the one in migration 256 by
 *  parsing the SQL, so the two cannot drift silently.
 */
import type { MockStore, Row } from "./store";
import { partnerTeachingNeedsProofMock } from "./partnerOnboardingRpc";

export const SESSION_PROTECTED_COLUMNS = [
  "status", "scheduled_at", "duration_minutes",
  "mentor_joined_at", "completed_at",
  "cancelled_at", "cancelled_by", "cancelled_reason",
  "no_show_contest", "no_show_contested_at",
  "withdrawn_at", "withdrawn_reason",
  "flagged_for_review_at", "flagged_reason",
  "reschedule_count",
  "mentor_id", "price_paise",
  "visibility",
] as const;

/** Columns a NEW client-written row must leave empty (256's insert rule). */
const OUTCOME_COLUMNS = [
  "mentor_joined_at", "completed_at",
  "cancelled_at", "cancelled_by", "cancelled_reason",
  "no_show_contest", "no_show_contested_at",
  "withdrawn_at", "withdrawn_reason",
  "flagged_for_review_at", "flagged_reason",
] as const;

const empty = (v: unknown): boolean => v === null || v === undefined || v === "";
const same = (a: unknown, b: unknown): boolean => (empty(a) && empty(b)) || a === b;

/** Protected columns `patch` would change on `row`, sorted — like the SQL. */
export function sessionProtectedChanges(row: Row, patch: Row): string[] {
  return SESSION_PROTECTED_COLUMNS
    .filter((c) => Object.prototype.hasOwnProperty.call(patch, c) && !same(row[c], patch[c]))
    .sort();
}

/** Protected columns a client-inserted row sets, sorted — like the SQL. */
export function sessionInsertProtected(row: Row): string[] {
  const out: string[] = [];
  if (!empty(row.status) && row.status !== "scheduled") out.push("status");
  if (!empty(row.reschedule_count) && Number(row.reschedule_count) !== 0) out.push("reschedule_count");
  for (const c of OUTCOME_COLUMNS) if (!empty(row[c])) out.push(c);
  return out.sort();
}

/** The exact refusal text migration 256 raises. */
export function sessionFieldProtected(cols: readonly string[]): string {
  return `SESSION_FIELD_PROTECTED: ${cols.join(", ")} can only be changed through the class's own actions ` +
    "(reschedule, cancel, open the room, complete), not by writing the row";
}

// ═══════════════════════════════════════════════════════════════════════
//  260 — a class is published only in a track its partner is verified in
//
//  THE ONE MOCK COPY of `assert_can_publish_in` (129) and
//  `is_verified_in_domain` (145). rpc.ts's own `assertCanPublishIn` and
//  `isVerifiedInDomain` delegate here, so the RPC mirrors (series, pools)
//  and the direct-write path below cannot disagree about who may publish
//  where. Same order and same words as the SQL.
// ═══════════════════════════════════════════════════════════════════════

/** A LIVE credential in this track, and an ACTIVE mentor role (145). */
export function isVerifiedInDomainMock(store: MockStore, userId: string, domain: string): boolean {
  const activeMentor = store.rows("role_memberships").some(
    (r) => r.user_id === userId && r.role === "mentor" && r.status === "active");
  if (!activeMentor) return false;
  return store.rows("mentor_credentials").some(
    (c) => c.user_id === userId && c.domain === domain && c.revoked_at == null);
}

/** Null when `uid` may publish in `domain`; otherwise the refusal 129 raises. */
export function publishRefusal(store: MockStore, domain: string, uid: string | null): string | null {
  if (!uid) return "UNAUTHENTICATED";

  // Before the track checks: the restriction applies to `general` too.
  if (store.rows("mentor_publishing_restrictions").some((r) => r.user_id === uid && !r.lifted_at)) {
    return "PUBLISHING_RESTRICTED: your delivery record is under review, so new classes are paused. Classes you have already sold are unaffected.";
  }

  // `general` is the open track: any active partner may publish there; and
  // (306) so is every track that does not need proof under the setting.
  if (domain === "general" || !partnerTeachingNeedsProofMock(store, domain)) {
    const active = store.rows("role_memberships").some(
      (r) => r.user_id === uid && r.role === "mentor" && r.status === "active");
    return active ? null : "VERIFICATION_REQUIRED";
  }

  return isVerifiedInDomainMock(store, uid, domain)
    ? null
    : `NOT_VERIFIED_IN_DOMAIN: you are not verified in ${domain}`;
}

/**
 * Mirrors `trg_b_class_track_is_verified` for a CLIENT write: an insert, or
 * an update that changes `vertical_key`. The class must be the caller's own,
 * and the caller must be able to publish in its track.
 */
export function trackWriteRefusal(
  store: MockStore, op: "insert" | "update", uid: string | null, before: Row | null, next: Row,
): string | null {
  const key = String(next.vertical_key ?? before?.vertical_key ?? "");
  if (op === "update") {
    if (!Object.prototype.hasOwnProperty.call(next, "vertical_key")) return null;
    if (before && same(before.vertical_key, next.vertical_key)) return null;
    const owner = before?.mentor_id;
    if (!uid || owner !== uid) return "FORBIDDEN: only the partner who runs a class may move it to another track";
  } else if (!uid || next.mentor_id !== uid) {
    return "FORBIDDEN: a class is published in your own name";
  }
  return publishRefusal(store, key, uid);
}
