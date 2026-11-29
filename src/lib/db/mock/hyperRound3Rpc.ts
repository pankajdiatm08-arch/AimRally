/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirrors of 239 + 245 — feedback with a reason, the AI expansion
 *  seam, and the staff-editable ranking vocabulary.
 * ═══════════════════════════════════════════════════════════════════════
 *  These four existed only in Postgres, so on the mock driver (the
 *  documented default) a dismissal with a reason, an AI query expansion and
 *  every edit in the ranking-vocabulary console answered "not implemented".
 *  `contract.test.ts` caught it the first time the whole unit suite ran
 *  after 239.
 *
 *  SAME REFUSALS, SAME ORDER as the SQL. Kept out of `rpc.ts`, which gains
 *  only the `case` labels; its helpers are passed in, not exported.
 *
 *  ⚠️  THE MOCK RANKERS DO NOT READ `hyper_lexicon` OR
 *      `hyper_query_expansions`. They keep their own TypeScript copy of the
 *      vocabulary (`hyperRecommendations.ts`), so on this driver an edit in
 *      the console is stored and audited but does not move a ranking. Real
 *      ranking behaviour is a PGlite/Postgres question — the eval harness.
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";
import { hyperTextNormalized } from "./hyperRecommendations";

type RpcResult = { data: unknown; error: { message: string } | null };
const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const nowIso = (): string => new Date().toISOString();

export type HyperRound3Helpers = {
  /** `feature_flags_for_current_user('learner')`, resolved for the caller. */
  learnerFlagOn: (key: string) => boolean;
  /** `require_scope(scope)`: null when allowed, else the refusal to return. */
  requireScope: (scope: string) => RpcResult | null;
  /** `consume_rate_limit(bucket, subject, max, windowSeconds)` → allowed? */
  rateLimitAllows: (bucket: string, subject: string, max: number, windowSeconds: number) => boolean;
  writeAudit: (entry: Row) => void;
};

export const HYPER_ROUND3_RPC_NAMES = [
  "record_recommendation_feedback_detail",
  "remember_query_expansion",
  "admin_upsert_hyper_lexicon",
  "admin_delete_hyper_lexicon",
] as const;

const KINDS = ["session", "campaign", "mentor", "peer", "topic"];
const ACTIONS = ["impression", "open", "save", "dismiss", "join", "complete"];
// 239's list plus 245's `wrong_time`.
const REASONS = ["wrong_subject", "too_expensive", "already_know", "not_now", "wrong_time"];
const SURFACES = ["for_you", "search", "discover", "home", "digest"];

/** Twin of 245's trigger `hyper_note_wrong_time`: the slot a class runs in, in the learner's zone. */
function noteWrongTime(store: MockStore, uid: string, entityKind: string, entityId: string): void {
  if (entityKind !== "session") return;
  const session = store.rows("sessions").find((s) => String(s.id) === entityId);
  const at = session ? Date.parse(String(session.scheduled_at ?? "")) : Number.NaN;
  if (Number.isNaN(at)) return;
  let zone = String(store.rows("profiles").find((p) => p.id === uid)?.timezone ?? "") || "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
  } catch {
    zone = "Asia/Kolkata";
  }
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(new Date(at));
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const dayKind = weekday === "Sat" || weekday === "Sun" ? "weekend" : "weekday";
  const daypart = hour >= 5 && hour <= 11 ? "morning" : hour >= 12 && hour <= 16 ? "afternoon" : "evening";
  const rows = store.rows("learner_schedule_preferences");
  const row = rows.find((r) => r.user_id === uid && r.day_kind === dayKind && r.daypart === daypart);
  if (row) Object.assign(row, { signals: Number(row.signals ?? 0) + 1, last_signal_at: nowIso() });
  else rows.push({ user_id: uid, day_kind: dayKind, daypart, signals: 1, last_signal_at: nowIso() });
  store.persist("learner_schedule_preferences");
}

function recordFeedbackDetail(store: MockStore, p: Record<string, unknown>, uid: string | null, h: HyperRound3Helpers): RpcResult {
  if (!uid) return ok(false);
  if (!h.learnerFlagOn("enableRecommendationBehaviorSignals")) return ok(false);
  const pref = store.rows("recommendation_preferences").find((r) => r.user_id === uid);
  if (pref?.behavior_signals_enabled !== true) return ok(false);

  const kind = p.p_kind == null ? null : String(p.p_kind);
  const action = p.p_action == null ? null : String(p.p_action);
  const entityId = p.p_entity_id == null ? "" : String(p.p_entity_id);
  if (!kind || !KINDS.includes(kind) || !action || !ACTIONS.includes(action) || entityId.length < 1 || entityId.length > 160) {
    return fail("VALIDATION_FAILED");
  }
  const reason = p.p_reason == null ? null : String(p.p_reason);
  if (reason !== null && (action !== "dismiss" || !REASONS.includes(reason))) return fail("VALIDATION_FAILED: recommendation_feedback=reason");
  const position = p.p_position == null ? null : Number(p.p_position);
  if (position !== null && (!Number.isInteger(position) || position < 1 || position > 500)) return fail("VALIDATION_FAILED: recommendation_feedback=position");
  const surface = p.p_surface == null ? null : String(p.p_surface);
  if (surface !== null && !SURFACES.includes(surface)) return fail("VALIDATION_FAILED: recommendation_feedback=surface");
  const fingerprint = p.p_query_fingerprint == null ? null : String(p.p_query_fingerprint);
  if (fingerprint !== null && fingerprint.length !== 64) return fail("VALIDATION_FAILED: recommendation_feedback=fingerprint");
  if (!h.rateLimitAllows("recommendation_feedback", uid, 1000, 86400)) return ok(false);

  store.rows("recommendation_feedback").push({
    id: randomUUID(), user_id: uid, entity_kind: kind, entity_id: entityId, action, query_fingerprint: fingerprint,
    reason, shown_position: position, surface, created_at: nowIso(),
  });
  store.persist("recommendation_feedback");
  if (reason === "wrong_time") noteWrongTime(store, uid, kind, entityId);
  return ok(true);
}

const RELATED_SHAPE = /^[a-z0-9+#.-]+( [a-z0-9+#.-]+)*$/;

function rememberQueryExpansion(store: MockStore, p: Record<string, unknown>, uid: string | null, h: HyperRound3Helpers): RpcResult {
  if (!uid) return ok(false);
  if (!h.learnerFlagOn("enableHyperPersonalRecommendations")) return ok(false);
  // 250: nothing AI-suggested is stored while AI search understanding is off
  // (its parent, the AI master, suppresses it through the flag hierarchy).
  if (!h.learnerFlagOn("enableAiSearchUnderstanding")) return ok(false);
  const norm = hyperTextNormalized(p.p_query);
  if (norm === "" || norm.length > 200) return ok(false);
  const seen = new Set<string>();
  const related: string[] = [];
  for (const raw of Array.isArray(p.p_related) ? p.p_related : []) {
    const t = hyperTextNormalized(raw);
    if (seen.has(t)) continue;
    seen.add(t);
    if (RELATED_SHAPE.test(t) && t.length >= 2 && t.length <= 60 && t !== norm) related.push(t);
  }
  if (related.length === 0) return ok(false);
  const rows = store.rows("hyper_query_expansions");
  const now = Date.now();
  const kept = rows.filter((r) => !(r.user_id === uid && Date.parse(String(r.expires_at)) < now));
  rows.splice(0, rows.length, ...kept);
  const value = {
    user_id: uid, query_norm: norm, related: related.slice(0, 8),
    provider: p.p_provider == null ? null : String(p.p_provider).slice(0, 60),
    created_at: new Date(now).toISOString(), expires_at: new Date(now + 15 * 60_000).toISOString(),
  };
  const existing = rows.find((r) => r.user_id === uid && r.query_norm === norm);
  if (existing) Object.assign(existing, value);
  else rows.push(value);
  store.persist("hyper_query_expansions");
  return ok(true);
}

const LEXICON_KINDS = [
  "concept_link", "budget_cue", "budget_cue_after", "currency", "day", "daypart", "horizon_cue",
  "horizon_unit", "urgency", "level", "language", "intent_noise", "exam_stage", "generic_topic", "goal_noise",
];
const LEXICON_WORD = /^[a-z0-9₹.+#-]+( [a-z0-9₹.+#-]+)*$/;
const squash = (v: unknown): string => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Twin of `hyper_lexicon_value_shape`. */
function valueShapeOk(kind: string, term: string, value: string | null): boolean {
  switch (kind) {
    case "concept_link": return value !== null && value !== term;
    case "day": return value === "weekend" || value === "weekday";
    case "daypart": return value === "morning" || value === "afternoon" || value === "evening";
    case "horizon_unit":
    case "urgency": return value !== null && /^[0-9]{1,3}$/.test(value);
    case "level": return value === "1" || value === "2" || value === "3";
    case "language": return value !== null && /^[a-z]{2}$/.test(value);
    case "exam_stage": return value !== null && /^[1-9]$/.test(value);
    default: return value === null;
  }
}

function adminUpsertHyperLexicon(store: MockStore, p: Record<string, unknown>, uid: string | null, h: HyperRound3Helpers): RpcResult {
  const denied = h.requireScope("platform");
  if (denied) return denied;
  const reason = String(p.p_reason ?? "").trim();
  if (!reason) return fail("REASON_REQUIRED");
  const kind = String(p.p_kind ?? "");
  const term = squash(p.p_term);
  const value = squash(p.p_value) || null;
  const noteText = String(p.p_note ?? "").trim();
  const note = noteText || null;
  const active = p.p_active === undefined || p.p_active === null ? true : p.p_active === true;
  if (
    !LEXICON_KINDS.includes(kind) || term.length < 1 || term.length > 60 || !LEXICON_WORD.test(term)
    || (value !== null && (value.length > 60 || !LEXICON_WORD.test(value)))
    || (note !== null && note.length > 200) || !valueShapeOk(kind, term, value)
  ) {
    return fail("VALIDATION_FAILED");
  }
  const rows = store.rows("hyper_lexicon");
  const at = nowIso();
  let row = rows.find((r) => r.kind === kind && r.term === term && (r.value ?? "") === (value ?? ""));
  if (row) Object.assign(row, { note, active, updated_by: uid, updated_at: at });
  else {
    row = { id: randomUUID(), kind, term, value, note, active, updated_by: uid, updated_at: at, created_at: at };
    rows.push(row);
  }
  store.persist("hyper_lexicon");
  h.writeAudit({
    actor_id: uid, actor_role: "admin", action: "hyper_lexicon.upserted", entity_type: "hyper_lexicon",
    entity_id: String(row.id), reason, metadata: { kind, term, value, active },
  });
  return ok(row.id);
}

function adminDeleteHyperLexicon(store: MockStore, p: Record<string, unknown>, uid: string | null, h: HyperRound3Helpers): RpcResult {
  const denied = h.requireScope("platform");
  if (denied) return denied;
  const reason = String(p.p_reason ?? "").trim();
  if (!reason) return fail("REASON_REQUIRED");
  const rows = store.rows("hyper_lexicon");
  const i = rows.findIndex((r) => r.id === p.p_id);
  if (i < 0) return fail("NOT_FOUND");
  const [gone] = rows.splice(i, 1);
  store.persist("hyper_lexicon");
  h.writeAudit({
    actor_id: uid, actor_role: "admin", action: "hyper_lexicon.deleted", entity_type: "hyper_lexicon",
    entity_id: String(p.p_id), reason, metadata: { kind: gone?.kind, term: gone?.term, value: gone?.value ?? null },
  });
  return ok(null);
}

export function hyperRound3RpcMock(store: MockStore, name: string, params: Record<string, unknown>, uid: string | null, h: HyperRound3Helpers): RpcResult {
  switch (name) {
    case "record_recommendation_feedback_detail": return recordFeedbackDetail(store, params, uid, h);
    case "remember_query_expansion": return rememberQueryExpansion(store, params, uid, h);
    case "admin_upsert_hyper_lexicon": return adminUpsertHyperLexicon(store, params, uid, h);
    case "admin_delete_hyper_lexicon": return adminDeleteHyperLexicon(store, params, uid, h);
    default: return fail(`Mock RPC "${name}" is not implemented — extend src/lib/db/mock/hyperRound3Rpc.ts.`);
  }
}
