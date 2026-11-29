/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirror of migration 266 — a class's partner authors its payment
 *  stages
 * ═══════════════════════════════════════════════════════════════════════
 *  Lives in its own module for the reason 227 and 265 gave for theirs:
 *  rpc.ts routes to it and is edited by several people at once.
 *
 *  Same codes, same order, same sentences as the SQL. The rules:
 *    · who:   the class's partner, or finance staff with a reason (>= 10);
 *             never a caller with no identity; behind the flag, fail closed.
 *    · shape: tranche = position (1..n), sort_order = tranche - 1, max 12,
 *             a name 3-120 characters with no contact details, a part of
 *             the same class.
 *    · when:  frozen once the class begins or a stage is delivered or
 *             disputed; once money is captured, add and link only.
 *
 *  ⚠️  NOT MIRRORED: 266's trigger on `session_deliverables` refusing a
 *      client's direct write. The mock has no triggers; no code under src/
 *      writes that table directly, and the pglite test drives the trigger
 *      as the real `authenticated` role.
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";
import { scanFaqForOffPlatformContact } from "@/lib/sessions/contentScan";

type RpcResult = { data: unknown; error: { message: string } | null };

const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const ok = (data: unknown): RpcResult => ({ data, error: null });
const nowIso = (): string => new Date().toISOString();

export const PAYMENT_STAGE_AUTHORING_FLAG = "enablePaymentStageAuthoring";
export const MAX_PAYMENT_STAGES = 12;
export const PAYMENT_STAGE_LABEL_MIN = 3;
export const PAYMENT_STAGE_LABEL_MAX = 120;

/** Captured money against a class (266's `payment_stage_locks`). */
const CAPTURED = ["paid_held", "released", "partially_refunded", "charged_back"];

export type PaymentStageHelpers = {
  writeAudit: (entry: Row) => void;
  hasScope: (uid: string | null, scope: string) => boolean;
  flagOnForMe: (key: string, uid: string | null) => boolean;
};

export type StageLocks = {
  class_begun: boolean;
  money_held: boolean;
  stage_settled: boolean;
  stage_count: number;
  max_stages: number;
  numbered: boolean;
  can_add: boolean;
  can_restructure: boolean;
  can_link: boolean;
  locked_by: "class_begun" | "stage_settled" | "money_held" | "stage_limit" | null;
};

/** The order shown: (sort_order, tranche nulls last, created_at, id) — the SQL's. */
function stagesOf(store: MockStore, sessionId: string): Row[] {
  const num = (v: unknown, fallback: number) => (v == null || v === "" ? fallback : Number(v));
  return store.rows("session_deliverables")
    .filter((d) => d.session_id === sessionId)
    .sort((a, b) =>
      num(a.sort_order, 0) - num(b.sort_order, 0)
      || num(a.tranche, Number.MAX_SAFE_INTEGER) - num(b.tranche, Number.MAX_SAFE_INTEGER)
      || String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
      || String(a.id).localeCompare(String(b.id)));
}

/** Mirrors `payment_stage_locks`. Null for a class that does not exist. */
export function paymentStageLocksMock(store: MockStore, sessionId: string): StageLocks | null {
  const session = store.rows("sessions").find((s) => s.id === sessionId);
  if (!session) return null;

  const startsAt = Date.parse(String(session.scheduled_at ?? ""));
  const begun = !["scheduled", "confirmed"].includes(String(session.status))
    || !Number.isFinite(startsAt) || startsAt <= Date.now();

  const seriesOrders = session.series_id
    ? new Set(store.rows("series_enrolments")
        .filter((e) => e.series_id === session.series_id && e.order_id)
        .map((e) => String(e.order_id)))
    : new Set<string>();
  const paid = store.rows("payment_orders").some((o) =>
      CAPTURED.includes(String(o.status))
      && (o.session_id === sessionId || seriesOrders.has(String(o.id))))
    || store.rows("payouts").some((p) => p.session_id === sessionId);

  const stages = stagesOf(store, sessionId);
  const settled = stages.some((d) => d.completed_at != null && d.completed_at !== "")
    || store.rows("session_disputes").some((x) => x.session_id === sessionId);
  const count = stages.length;
  const numbered = stages.every((d, i) => d.tranche != null && Number(d.tranche) === i + 1);
  const max = MAX_PAYMENT_STAGES;

  return {
    class_begun: begun,
    money_held: paid,
    stage_settled: settled,
    stage_count: count,
    max_stages: max,
    numbered,
    can_add: !begun && !settled && count < max && (numbered || !paid),
    can_restructure: !begun && !settled && !paid,
    can_link: !begun && !settled,
    locked_by: begun ? "class_begun" : settled ? "stage_settled" : paid ? "money_held"
      : count >= max ? "stage_limit" : null,
  };
}

/** Mirrors `payment_stage_lock_refusal`, word for word. Missing facts read as locked. */
export function paymentStageLockRefusal(
  locks: Partial<StageLocks> | null,
  kind: "add" | "restructure" | "link",
): string | null {
  if (!locks) return "NOT_FOUND: no such class";
  if (locks.class_begun ?? true) {
    return "PAYMENT_STAGES_LOCKED_BEGUN: this class has begun, so its payment stages are settled and can no longer be changed";
  }
  if (locks.stage_settled ?? true) {
    return "PAYMENT_STAGES_LOCKED_DELIVERED: a payment stage of this class has been marked delivered or disputed, so its stages are settled";
  }
  if (kind === "link") return null;
  if (kind === "add" && (locks.stage_count ?? MAX_PAYMENT_STAGES) >= (locks.max_stages ?? MAX_PAYMENT_STAGES)) {
    return "PAYMENT_STAGE_LIMIT: a class has at most 12 payment stages";
  }
  if (kind === "add" && (locks.money_held ?? true) && !(locks.numbered ?? false)) {
    return "PAYMENT_STAGES_LOCKED_PAID: a learner has paid for this class and its stages are not numbered in order, so a stage cannot be added without renumbering the ones they paid for";
  }
  if (kind === "add") return null;
  if (locks.money_held ?? true) {
    return "PAYMENT_STAGES_LOCKED_PAID: a learner has paid for this class as its payment stages stand, so a stage can be added but not renamed, moved or removed";
  }
  return null;
}

/**
 * Mirrors `payment_stage_label_refusal`. The contact check is the FAQ
 * surface's TypeScript rule — stricter than 216's SQL backstop, and the one
 * the service applies first on both drivers.
 */
export function paymentStageLabelRefusal(label: unknown): string | null {
  const text = typeof label === "string" ? label.trim() : "";
  if (text.length < PAYMENT_STAGE_LABEL_MIN) {
    return "VALIDATION_FAILED: a payment stage needs a name of at least 3 characters";
  }
  if (text.length > PAYMENT_STAGE_LABEL_MAX) {
    return "VALIDATION_FAILED: a payment stage name is at most 120 characters";
  }
  if (scanFaqForOffPlatformContact(text).length > 0) {
    return "CONTACT_DETAILS_NOT_ALLOWED: a payment stage is read before anyone joins, so it cannot carry a phone number, email address or handle";
  }
  return null;
}

/** Mirrors `payment_stage_snapshot`: what every authoring call answers. */
function snapshot(store: MockStore, sessionId: string): Record<string, unknown> {
  return {
    session_id: sessionId,
    stages: stagesOf(store, sessionId).map((d) => ({
      id: d.id, session_id: d.session_id, label: d.label,
      sort_order: Number(d.sort_order ?? 0), tranche: d.tranche == null ? null : Number(d.tranche),
      completed_at: d.completed_at ?? null, completed_by: d.completed_by ?? null,
      chapter_id: d.chapter_id ?? null,
    })),
    authoring: paymentStageLocksMock(store, sessionId),
  };
}

/** Mirrors `payment_stage_gate`. */
function gate(uid: string | null, helpers: PaymentStageHelpers): string | null {
  if (!uid) return "UNAUTHENTICATED: payment stages are changed by a signed-in partner";
  if (!helpers.flagOnForMe(PAYMENT_STAGE_AUTHORING_FLAG, uid)) {
    return "FEATURE_DISABLED: payment stages cannot be authored here yet";
  }
  return null;
}

/** Mirrors `payment_stage_actor`. */
function actor(
  store: MockStore, sessionId: string, uid: string | null, reason: unknown, helpers: PaymentStageHelpers,
): { role: "mentor" | "admin" } | { refusal: string } {
  const closed = gate(uid, helpers);
  if (closed) return { refusal: closed };
  const session = store.rows("sessions").find((s) => s.id === sessionId);
  if (!session) return { refusal: "NOT_FOUND: no such class" };
  if (session.mentor_id === uid) return { role: "mentor" };
  if (helpers.hasScope(uid, "finance")) {
    if (String(reason ?? "").trim().length < 10) {
      return { refusal: "REASON_REQUIRED: staff changing a partner's payment stages say why, in at least 10 characters" };
    }
    return { role: "admin" };
  }
  return { refusal: "FORBIDDEN: only this class's partner changes its payment stages" };
}

/** Mirrors `renumber_payment_stages`: position IS the tranche. */
function renumber(store: MockStore, sessionId: string, order: string[]): void {
  const rows = store.rows("session_deliverables");
  order.forEach((id, i) => {
    const row = rows.find((d) => d.id === id && d.session_id === sessionId);
    if (row) { row.tranche = i + 1; row.sort_order = i; }
  });
}

function reasonOf(reason: unknown): string | null {
  const text = String(reason ?? "").trim();
  return text === "" ? null : text;
}

function answer(store: MockStore, sessionId: string, stageId: string, changed: boolean): RpcResult {
  return ok({ ...snapshot(store, sessionId), stage_id: stageId, changed });
}

/** The stage, its class and the caller's role — the opening every stage RPC shares. */
function openStage(
  store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: PaymentStageHelpers,
): { stage: Row; sessionId: string; role: "mentor" | "admin" } | { error: RpcResult } {
  const closed = gate(uid, helpers);
  if (closed) return { error: fail(closed) };
  const stage = store.rows("session_deliverables").find((d) => d.id === params.p_stage_id);
  if (!stage) return { error: fail("NOT_FOUND: no such payment stage") };
  const sessionId = String(stage.session_id);
  const who = actor(store, sessionId, uid, params.p_reason, helpers);
  if ("refusal" in who) return { error: fail(who.refusal) };
  return { stage, sessionId, role: who.role };
}

function addPaymentStage(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: PaymentStageHelpers): RpcResult {
  const closed = gate(uid, helpers);
  if (closed) return fail(closed);
  const sessionId = String(params.p_session_id ?? "");
  const who = actor(store, sessionId, uid, params.p_reason, helpers);
  if ("refusal" in who) return fail(who.refusal);

  const labelRefusal = paymentStageLabelRefusal(params.p_label);
  if (labelRefusal) return fail(labelRefusal);
  const label = String(params.p_label).trim();

  const locks = paymentStageLocksMock(store, sessionId);
  if (!locks) return fail("NOT_FOUND: no such class");
  const refusal = paymentStageLockRefusal(locks, "add");
  if (refusal) return fail(refusal);

  // 258's trigger: a part of the same class, or none.
  const chapterId = params.p_chapter_id == null || params.p_chapter_id === "" ? null : String(params.p_chapter_id);
  if (chapterId && !store.rows("session_chapters").some((c) => c.id === chapterId && c.session_id === sessionId)) {
    return fail("PART_NOT_IN_CLASS: that part belongs to a different class, or does not exist");
  }

  if (!locks.numbered) renumber(store, sessionId, stagesOf(store, sessionId).map((d) => String(d.id)));
  const n = locks.stage_count + 1;
  const id = randomUUID();
  store.rows("session_deliverables").push({
    id, session_id: sessionId, label, sort_order: n - 1, created_at: nowIso(),
    tranche: n, completed_at: null, completed_by: null, chapter_id: chapterId,
  } satisfies Row);
  store.persist("session_deliverables");

  helpers.writeAudit({
    actor_id: uid, actor_role: who.role, action: "payment_stage.added",
    entity_type: "session_deliverable", entity_id: id, reason: reasonOf(params.p_reason),
    metadata: { session_id: sessionId, label, tranche: n, chapter_id: chapterId, money_held: locks.money_held },
  });
  return answer(store, sessionId, id, true);
}

function renamePaymentStage(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: PaymentStageHelpers): RpcResult {
  const opened = openStage(store, params, uid, helpers);
  if ("error" in opened) return opened.error;
  const { stage, sessionId, role } = opened;

  const labelRefusal = paymentStageLabelRefusal(params.p_label);
  if (labelRefusal) return fail(labelRefusal);
  const label = String(params.p_label).trim();
  if (stage.label === label) return answer(store, sessionId, String(stage.id), false);

  const refusal = paymentStageLockRefusal(paymentStageLocksMock(store, sessionId), "restructure");
  if (refusal) return fail(refusal);

  const from = stage.label;
  stage.label = label;
  store.persist("session_deliverables");
  helpers.writeAudit({
    actor_id: uid, actor_role: role, action: "payment_stage.renamed",
    entity_type: "session_deliverable", entity_id: String(stage.id), reason: reasonOf(params.p_reason),
    metadata: { session_id: sessionId, tranche: stage.tranche ?? null, from, to: label },
  });
  return answer(store, sessionId, String(stage.id), true);
}

function movePaymentStage(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: PaymentStageHelpers): RpcResult {
  const opened = openStage(store, params, uid, helpers);
  if ("error" in opened) return opened.error;
  const { stage, sessionId, role } = opened;
  const stageId = String(stage.id);

  const order = stagesOf(store, sessionId).map((d) => String(d.id));
  const position = Number(params.p_position);
  if (!Number.isInteger(position) || position < 1 || position > order.length) {
    return fail(`VALIDATION_FAILED: a payment stage moves to a position from 1 to ${order.length}`);
  }
  const from = order.indexOf(stageId) + 1;
  const locks = paymentStageLocksMock(store, sessionId);
  if (from === position && locks?.numbered) return answer(store, sessionId, stageId, false);

  const refusal = paymentStageLockRefusal(locks, "restructure");
  if (refusal) return fail(refusal);

  const rest = order.filter((id) => id !== stageId);
  rest.splice(position - 1, 0, stageId);
  renumber(store, sessionId, rest);
  store.persist("session_deliverables");
  helpers.writeAudit({
    actor_id: uid, actor_role: role, action: "payment_stage.moved",
    entity_type: "session_deliverable", entity_id: stageId, reason: reasonOf(params.p_reason),
    metadata: { session_id: sessionId, from_position: from, to_position: position, label: stage.label },
  });
  return answer(store, sessionId, stageId, true);
}

function removePaymentStage(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: PaymentStageHelpers): RpcResult {
  const opened = openStage(store, params, uid, helpers);
  if ("error" in opened) return opened.error;
  const { stage, sessionId, role } = opened;
  const stageId = String(stage.id);

  const refusal = paymentStageLockRefusal(paymentStageLocksMock(store, sessionId), "restructure");
  if (refusal) return fail(refusal);

  const rows = store.rows("session_deliverables");
  rows.splice(rows.indexOf(stage), 1);
  // 018 / 020: materials and disputes naming it are set to null, not deleted.
  for (const m of store.rows("session_materials")) if (m.deliverable_id === stageId) m.deliverable_id = null;
  renumber(store, sessionId, stagesOf(store, sessionId).map((d) => String(d.id)));
  store.persist("session_deliverables");
  store.persist("session_materials");
  helpers.writeAudit({
    actor_id: uid, actor_role: role, action: "payment_stage.removed",
    entity_type: "session_deliverable", entity_id: stageId, reason: reasonOf(params.p_reason),
    metadata: { session_id: sessionId, label: stage.label, tranche: stage.tranche ?? null, chapter_id: stage.chapter_id ?? null },
  });
  return answer(store, sessionId, stageId, true);
}

function linkPaymentStagePart(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: PaymentStageHelpers): RpcResult {
  const opened = openStage(store, params, uid, helpers);
  if ("error" in opened) return opened.error;
  const { stage, sessionId, role } = opened;
  const stageId = String(stage.id);

  const to = params.p_chapter_id == null || params.p_chapter_id === "" ? null : String(params.p_chapter_id);
  const from = stage.chapter_id == null || stage.chapter_id === "" ? null : String(stage.chapter_id);
  if (from === to) return answer(store, sessionId, stageId, false);

  const refusal = paymentStageLockRefusal(paymentStageLocksMock(store, sessionId), "link");
  if (refusal) return fail(refusal);
  if (to && !store.rows("session_chapters").some((c) => c.id === to && c.session_id === sessionId)) {
    return fail("PART_NOT_IN_CLASS: that part belongs to a different class, or does not exist");
  }

  stage.chapter_id = to;
  store.persist("session_deliverables");
  helpers.writeAudit({
    actor_id: uid, actor_role: role,
    action: to === null ? "payment_stage.part_unlinked" : "payment_stage.part_linked",
    entity_type: "session_deliverable", entity_id: stageId, reason: reasonOf(params.p_reason),
    metadata: { session_id: sessionId, tranche: stage.tranche ?? null, from_chapter_id: from, to_chapter_id: to },
  });
  return answer(store, sessionId, stageId, true);
}

function paymentStageAuthoringState(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: PaymentStageHelpers): RpcResult {
  const closed = gate(uid, helpers);
  if (closed) return fail(closed);
  const sessionId = String(params.p_session_id ?? "");
  const session = store.rows("sessions").find((s) => s.id === sessionId);
  if (!session) return fail("NOT_FOUND: no such class");
  if (session.mentor_id !== uid && !helpers.hasScope(uid, "finance")) {
    return fail("FORBIDDEN: only this class's partner sees what can still change about its payment stages");
  }
  return ok(snapshot(store, sessionId));
}

/** The RPC names this module answers, for rpc.ts's switch. */
export const PAYMENT_STAGE_RPCS = [
  "add_payment_stage", "rename_payment_stage", "move_payment_stage",
  "remove_payment_stage", "link_payment_stage_part", "payment_stage_authoring_state",
] as const;

export function paymentStageRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: PaymentStageHelpers,
): RpcResult {
  switch (name) {
    case "add_payment_stage": return addPaymentStage(store, params, uid, helpers);
    case "rename_payment_stage": return renamePaymentStage(store, params, uid, helpers);
    case "move_payment_stage": return movePaymentStage(store, params, uid, helpers);
    case "remove_payment_stage": return removePaymentStage(store, params, uid, helpers);
    case "link_payment_stage_part": return linkPaymentStagePart(store, params, uid, helpers);
    case "payment_stage_authoring_state": return paymentStageAuthoringState(store, params, uid, helpers);
    default: return fail(`NOT_FOUND: no payment-stage RPC named ${name}`);
  }
}
