/**
 * The creator-authored FAQ (214).
 *
 * ⚠️  THERE IS NO `.from("faq_entries")` IN HERE, AND THAT IS STRUCTURAL.
 *
 *     The table has exactly one policy and it is `for select`. A direct
 *     `.insert()` would be refused and a direct `.update()` would silently
 *     match zero rows and report success — the failure that kept
 *     `gateway_order_id` NULL until 182. Authority lives in the
 *     security-definer RPCs, which are also the only place the TypeScript
 *     `contentScan` result can be handed in. A write path that skipped
 *     them would be a write path that skipped the scan.
 *
 *     Reads go through `faq_for_parent` for the same reason `get_public_mentor`
 *     exists: the projection has to reach `mentor_profiles.verified_title`
 *     and the refund policy, which a public visitor cannot select, and RLS
 *     grants whole rows rather than columns.
 */
import type {
  FaqAuthorRole,
  FaqEntry,
  FaqEntryForReview,
  FaqForParent,
  FaqReviewStatus,
} from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

/** Exactly one of these is set on any call. The database re-checks it. */
export type FaqParent = { campaignId: string; sessionId?: null } | { campaignId?: null; sessionId: string };

const str = (v: unknown): string => (v == null ? "" : String(v));
const nullableStr = (v: unknown): string | null => (v == null ? null : String(v));
const num = (v: unknown, fallback: number): number =>
  v == null || Number.isNaN(Number(v)) ? fallback : Number(v);
const nullableNum = (v: unknown): number | null =>
  v == null || Number.isNaN(Number(v)) ? null : Number(v);

function toEntry(raw: Record<string, unknown>): FaqEntry {
  return {
    id: str(raw.id),
    question: str(raw.question),
    answer: str(raw.answer),
    authorRole: (raw.author_role === "partner" ? "partner" : "originator") as FaqAuthorRole,
    sortOrder: num(raw.sort_order, 100),
    reviewStatus: (raw.review_status ?? "published") as FaqReviewStatus,
    reviewReason: nullableStr(raw.review_reason),
    createdAt: str(raw.created_at),
    mine: raw.mine === true,
  };
}

/** Everything absent, which is what an unknown parent legitimately returns. */
const EMPTY_FACTS = {
  free: true,
  pricePaise: 0,
  scheduledAt: null,
  timezone: null,
  durationMinutes: null,
  mode: null,
  partnerName: null,
  verifiedTitle: null,
  refundTier: null,
  refundFarHours: null,
  refundNearHours: null,
  refundBpsFar: null,
  refundBpsMid: null,
  refundBpsNear: null,
  refundBpsNoShow: null,
  // ⚠️  10000, not 0, when we know nothing. The floor is a CHECK on
  //     refund_policies that no tier can lower, so the safe default is the
  //     guarantee — failing toward the learner, as 022 requires.
  nonDeliveryBps: 10000,
  certificatesEnabled: false,
} as const;

export function faqRepo(client: ClientGetter) {
  async function forParent(parent: FaqParent): Promise<FaqForParent> {
    const sb = await client();
    const { data, error } = await sb.rpc("faq_for_parent", {
      p_campaign_id: parent.campaignId ?? null,
      p_session_id: parent.sessionId ?? null,
    });
    assertOk(error);

    const r = (data ?? {}) as Record<string, unknown>;
    const facts = (r.facts ?? {}) as Record<string, unknown>;
    const entries = Array.isArray(r.entries) ? (r.entries as Record<string, unknown>[]) : [];

    return {
      found: r.found === true,
      parent: r.parent === "campaign" || r.parent === "session" ? r.parent : null,
      enabled: r.enabled === true,
      authorRole:
        r.authorRole === "originator" || r.authorRole === "partner" ? r.authorRole : null,
      canManage: r.canManage === true,
      locked: r.locked === true,
      facts: {
        ...EMPTY_FACTS,
        free: facts.free === true,
        pricePaise: num(facts.pricePaise, 0),
        scheduledAt: nullableStr(facts.scheduledAt),
        timezone: nullableStr(facts.timezone),
        durationMinutes: nullableNum(facts.durationMinutes),
        mode: nullableStr(facts.mode),
        partnerName: nullableStr(facts.partnerName),
        verifiedTitle: nullableStr(facts.verifiedTitle),
        refundTier: nullableStr(facts.refundTier),
        refundFarHours: nullableNum(facts.refundFarHours),
        refundNearHours: nullableNum(facts.refundNearHours),
        refundBpsFar: nullableNum(facts.refundBpsFar),
        refundBpsMid: nullableNum(facts.refundBpsMid),
        refundBpsNear: nullableNum(facts.refundBpsNear),
        refundBpsNoShow: nullableNum(facts.refundBpsNoShow),
        nonDeliveryBps: num(facts.nonDeliveryBps, 10000),
        certificatesEnabled: facts.certificatesEnabled === true,
      },
      entries: entries.map(toEntry),
    };
  }

  async function add(input: {
    parent: FaqParent;
    question: string;
    answer: string;
    sortOrder?: number;
    /** What `contentScan` found, or null. Sets the row to pending_review. */
    reviewReason?: string | null;
  }): Promise<{ id: string; reviewStatus: FaqReviewStatus; reviewReason: string | null }> {
    const sb = await client();
    const { data, error } = await sb.rpc("add_faq_entry", {
      p_campaign_id: input.parent.campaignId ?? null,
      p_session_id: input.parent.sessionId ?? null,
      p_question: input.question,
      p_answer: input.answer,
      p_sort_order: input.sortOrder ?? 100,
      p_review_reason: input.reviewReason ?? null,
    });
    assertOk(error);
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      id: str(r.id),
      reviewStatus: (r.reviewStatus ?? "published") as FaqReviewStatus,
      reviewReason: nullableStr(r.reviewReason),
    };
  }

  async function update(input: {
    entryId: string;
    question?: string | null;
    answer?: string | null;
    sortOrder?: number | null;
    reviewReason?: string | null;
  }): Promise<{ id: string; reviewStatus: FaqReviewStatus; reviewReason: string | null }> {
    const sb = await client();
    const { data, error } = await sb.rpc("update_faq_entry", {
      p_entry_id: input.entryId,
      p_question: input.question ?? null,
      p_answer: input.answer ?? null,
      p_sort_order: input.sortOrder ?? null,
      p_review_reason: input.reviewReason ?? null,
    });
    assertOk(error);
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      id: str(r.id),
      reviewStatus: (r.reviewStatus ?? "published") as FaqReviewStatus,
      reviewReason: nullableStr(r.reviewReason),
    };
  }

  async function remove(entryId: string): Promise<void> {
    const sb = await client();
    const { error } = await sb.rpc("delete_faq_entry", { p_entry_id: entryId });
    assertOk(error);
  }

  /** `safety` scope. Not `requireAdmin` — see 023 and the note in 214. */
  async function moderate(
    entryId: string,
    decision: "publish" | "hide",
    reason?: string | null,
  ): Promise<{ reviewStatus: FaqReviewStatus }> {
    const sb = await client();
    const { data, error } = await sb.rpc("moderate_faq_entry", {
      p_entry_id: entryId,
      p_decision: decision,
      p_reason: reason ?? null,
    });
    assertOk(error);
    const r = (data ?? {}) as Record<string, unknown>;
    return { reviewStatus: (r.reviewStatus ?? "published") as FaqReviewStatus };
  }

  async function pendingReview(limit = 50): Promise<FaqEntryForReview[]> {
    const sb = await client();
    const { data, error } = await sb.rpc("faq_entries_for_review", { p_limit: limit });
    assertOk(error);
    const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
    return rows.map((raw) => ({
      id: str(raw.id),
      question: str(raw.question),
      answer: str(raw.answer),
      reviewReason: nullableStr(raw.review_reason),
      createdAt: str(raw.created_at),
      authorRole: (raw.author_role === "partner" ? "partner" : "originator") as FaqAuthorRole,
      campaignId: nullableStr(raw.campaign_id),
      sessionId: nullableStr(raw.session_id),
      parentTitle: nullableStr(raw.parent_title),
    }));
  }

  return { forParent, add, update, remove, moderate, pendingReview };
}

export type FaqRepo = ReturnType<typeof faqRepo>;
