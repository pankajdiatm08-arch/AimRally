/**
 * Milestone disputes (F23).
 *
 * Three rules from migration 020 are enforced in Postgres, not here, and
 * this repository exists to carry their results rather than to re-implement
 * them:
 *
 *   · A dispute holds ONLY its own tranche. An earlier released tranche is
 *     never clawed back because a later milestone is contested.
 *   · The window is bounded. Past it the answer is `WINDOW_CLOSED`, and
 *     what remains is a recovery case, not a hold.
 *   · An admin who is a party to the session cannot resolve its dispute —
 *     `SEPARATION_OF_DUTIES`, raised by the database.
 *
 * `votesNeeded` is derived from the SNAPSHOT stored on the dispute row, not
 * from a live count of paid learners. Recomputing it would let one
 * withdrawal turn a minority into a majority after the fact.
 */
import type { DisputeVoteRow, SessionDeliverableRow, SessionDisputeRow } from "../rows";
import type { Dispute, Milestone, PaymentStageAuthoring, PaymentStageSnapshot } from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

/** Simple majority unless the database says otherwise; see dispute_settings. */
const DEFAULT_MAJORITY_BPS = 5000;

function toDispute(r: SessionDisputeRow, majorityBps: number): Dispute {
  return {
    id: r.id,
    sessionId: r.session_id,
    tranche: r.tranche,
    deliverableId: r.deliverable_id,
    status: r.status,
    paidLearners: r.paid_learners,
    votes: r.votes,
    votesNeeded: Math.ceil((r.paid_learners * majorityBps) / 10000),
    openedAt: r.opened_at,
    resolution: r.resolution,
    resolvedAt: r.resolved_at,
    createdAt: r.created_at,
  };
}

const toMilestone = (r: SessionDeliverableRow): Milestone => ({
  id: r.id,
  sessionId: r.session_id,
  label: r.label,
  sortOrder: r.sort_order,
  tranche: r.tranche,
  completedAt: r.completed_at,
  completedBy: r.completed_by,
  chapterId: r.chapter_id ?? null,
});

// ── 266. Payment stage authoring ──────────────────────────────────────
const LOCKED_BY: readonly NonNullable<PaymentStageAuthoring["lockedBy"]>[] = [
  "class_begun", "stage_settled", "money_held", "stage_limit",
];

/**
 * `payment_stage_locks` as the domain reads it. FAIL CLOSED: a fact the
 * database did not send reads as locked, so a malformed answer can only
 * hide a control, never offer one the database would refuse.
 */
function toAuthoring(raw: unknown): PaymentStageAuthoring {
  const a = (raw ?? {}) as Record<string, unknown>;
  const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const count = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    classBegun: flag(a.class_begun, true),
    moneyHeld: flag(a.money_held, true),
    stageSettled: flag(a.stage_settled, true),
    stageCount: count(a.stage_count, 0),
    maxStages: count(a.max_stages, 12),
    canAdd: flag(a.can_add, false),
    canRestructure: flag(a.can_restructure, false),
    canLink: flag(a.can_link, false),
    lockedBy: LOCKED_BY.find((k) => k === a.locked_by) ?? null,
  };
}

/** Every authoring RPC answers `payment_stage_snapshot`: the stages and the locks. */
function toStageSnapshot(data: unknown): PaymentStageSnapshot {
  const r = (data ?? {}) as { stages?: SessionDeliverableRow[]; authoring?: unknown };
  return {
    stages: asRows<SessionDeliverableRow>(r.stages).map(toMilestone),
    authoring: toAuthoring(r.authoring),
  };
}

export function disputesRepo(client: ClientGetter) {
  /** Cached per call site, not per process — settings are admin-editable. */
  async function majorityBps(): Promise<number> {
    const sb = await client();
    const { data } = await sb
      .from("dispute_settings").select("majority_bps").maybeSingle();
    const row = asRow<{ majority_bps: number }>(data);
    return row?.majority_bps ?? DEFAULT_MAJORITY_BPS;
  }

  return {
    async settings(): Promise<{ windowHours: number; majorityBps: number }> {
      const sb = await client();
      const { data } = await sb.from("dispute_settings").select("*").maybeSingle();
      const row = asRow<{ window_hours: number; majority_bps: number }>(data);
      return {
        windowHours: row?.window_hours ?? 72,
        majorityBps: row?.majority_bps ?? DEFAULT_MAJORITY_BPS,
      };
    },

    async forSession(sessionId: string): Promise<Dispute[]> {
      const sb = await client();
      const bps = await majorityBps();
      const { data } = await sb
        .from("session_disputes")
        .select("*")
        .eq("session_id", sessionId)
        .order("tranche", { ascending: true });
      return asRows<SessionDisputeRow>(data).map((r) => toDispute(r, bps));
    },

    async byId(disputeId: string): Promise<Dispute | null> {
      const sb = await client();
      const bps = await majorityBps();
      const { data } = await sb
        .from("session_disputes").select("*").eq("id", disputeId).maybeSingle();
      const row = asRow<SessionDisputeRow>(data);
      return row ? toDispute(row, bps) : null;
    },

    /** The admin queue: everything still holding money. */
    async open(): Promise<Dispute[]> {
      const sb = await client();
      const bps = await majorityBps();
      const { data } = await sb
        .from("session_disputes")
        .select("*")
        .in("status", ["gathering", "open"])
        .order("created_at", { ascending: true });
      return asRows<SessionDisputeRow>(data).map((r) => toDispute(r, bps));
    },

    async votes(disputeId: string): Promise<{ userId: string; reason: string; createdAt: string }[]> {
      const sb = await client();
      const { data } = await sb
        .from("dispute_votes").select("*").eq("dispute_id", disputeId);
      return asRows<DisputeVoteRow>(data).map((r) => ({
        userId: r.user_id, reason: r.reason, createdAt: r.created_at,
      }));
    },

    /** Whether THIS user has already voted — the UI must not offer twice. */
    async hasVoted(disputeId: string, userId: string): Promise<boolean> {
      const sb = await client();
      const { data } = await sb
        .from("dispute_votes")
        .select("user_id")
        .eq("dispute_id", disputeId)
        .eq("user_id", userId)
        .maybeSingle();
      return asRow<DisputeVoteRow>(data) !== null;
    },

    // ── Milestones ──────────────────────────────────────────────────────
    async milestones(sessionId: string): Promise<Milestone[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_deliverables")
        .select("*")
        .eq("session_id", sessionId)
        .order("sort_order", { ascending: true });
      return asRows<SessionDeliverableRow>(data).map(toMilestone);
    },

    async markComplete(deliverableId: string): Promise<{
      changed: boolean; disputeWindowHours: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("mark_milestone_complete", {
        p_deliverable_id: deliverableId,
      });
      assertOk(error);
      const r = (data ?? {}) as { changed?: boolean; dispute_window_hours?: number };
      return { changed: r.changed === true, disputeWindowHours: r.dispute_window_hours ?? 72 };
    },

    /**
     * ── 266. Payment stages, authored ──────────────────────────────────
     * Every write is a definer RPC; a direct table write by a client is
     * refused by trigger. Each answers the class's stages and what may
     * still change, so the screen never guesses.
     */
    async paymentStageAuthoring(sessionId: string): Promise<PaymentStageSnapshot> {
      const sb = await client();
      const { data, error } = await sb.rpc("payment_stage_authoring_state", { p_session_id: sessionId });
      assertOk(error);
      return toStageSnapshot(data);
    },

    async addPaymentStage(input: {
      sessionId: string; label: string; chapterId: string | null;
    }): Promise<PaymentStageSnapshot & { stageId: string | null }> {
      const sb = await client();
      const { data, error } = await sb.rpc("add_payment_stage", {
        p_session_id: input.sessionId, p_label: input.label, p_chapter_id: input.chapterId, p_reason: null,
      });
      assertOk(error);
      const stageId = (data as { stage_id?: string } | null)?.stage_id ?? null;
      return { ...toStageSnapshot(data), stageId };
    },

    async renamePaymentStage(stageId: string, label: string): Promise<PaymentStageSnapshot> {
      const sb = await client();
      const { data, error } = await sb.rpc("rename_payment_stage", {
        p_stage_id: stageId, p_label: label, p_reason: null,
      });
      assertOk(error);
      return toStageSnapshot(data);
    },

    async movePaymentStage(stageId: string, position: number): Promise<PaymentStageSnapshot> {
      const sb = await client();
      const { data, error } = await sb.rpc("move_payment_stage", {
        p_stage_id: stageId, p_position: position, p_reason: null,
      });
      assertOk(error);
      return toStageSnapshot(data);
    },

    async removePaymentStage(stageId: string): Promise<PaymentStageSnapshot> {
      const sb = await client();
      const { data, error } = await sb.rpc("remove_payment_stage", { p_stage_id: stageId, p_reason: null });
      assertOk(error);
      return toStageSnapshot(data);
    },

    /** `chapterId` null: the stage covers the whole class. */
    async linkPaymentStagePart(stageId: string, chapterId: string | null): Promise<PaymentStageSnapshot> {
      const sb = await client();
      const { data, error } = await sb.rpc("link_payment_stage_part", {
        p_stage_id: stageId, p_chapter_id: chapterId, p_reason: null,
      });
      assertOk(error);
      return toStageSnapshot(data);
    },

    // ── Mutations ───────────────────────────────────────────────────────
    /**
     * One vote. `trancheHeld` is true only once the majority is reached —
     * a single complaint is a complaint, not a hold on a mentor's money.
     */
    async raise(sessionId: string, tranche: number, reason: string): Promise<{
      disputeId: string; votes: number; needed: number;
      status: string; trancheHeld: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("raise_dispute", {
        p_session_id: sessionId, p_tranche: tranche, p_reason: reason,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        dispute_id?: string; votes?: number; needed?: number;
        status?: string; tranche_held?: boolean;
      };
      return {
        disputeId: r.dispute_id ?? "",
        votes: r.votes ?? 0,
        needed: r.needed ?? 1,
        status: r.status ?? "gathering",
        trancheHeld: r.tranche_held === true,
      };
    },

    /** Raises SEPARATION_OF_DUTIES if the caller is a party to the session. */
    async resolve(disputeId: string, direction: "mentor" | "learners", reason: string): Promise<{
      status: string; refundedPaise: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("resolve_dispute", {
        p_dispute_id: disputeId, p_direction: direction, p_reason: reason,
      });
      assertOk(error);
      const r = (data ?? {}) as { status?: string; refunded_paise?: number };
      return { status: r.status ?? "", refundedPaise: r.refunded_paise ?? 0 };
    },

    /** The bounded end of the window. Skips anything contested. */
    async autoReleaseUndisputed(): Promise<{ released: number; skipped: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("auto_release_undisputed_tranches", {});
      assertOk(error);
      const r = (data ?? {}) as { released?: number; skipped?: number };
      return { released: r.released ?? 0, skipped: r.skipped ?? 0 };
    },

    /** Admin-only, and deliberately never surfaced on a public profile. */
    async mentorDisputeRate(mentorId: string, last = 10): Promise<{
      sessions: number; disputed: number; rateBps: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("mentor_dispute_rate", {
        p_mentor_id: mentorId, p_last: last,
      });
      assertOk(error);
      const r = (data ?? {}) as { sessions?: number; disputed?: number; rate_bps?: number };
      return { sessions: r.sessions ?? 0, disputed: r.disputed ?? 0, rateBps: r.rate_bps ?? 0 };
    },
  };
}

export type DisputesRepo = ReturnType<typeof disputesRepo>;
