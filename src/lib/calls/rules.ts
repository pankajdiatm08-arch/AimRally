/**
 * Who may call whom — the relationship rule of migration 229, as pure
 * functions over plain facts.
 *
 * ⚠️  POSTGRES DECIDES IN PRODUCTION. This is the twin the mock driver runs
 *     offline (`src/lib/db/mock/callsRpc.ts`), reason for reason and in the
 *     same order, so the two drivers refuse the same people for the same
 *     reasons. The SQL helpers are `in_app_call_class_reason`,
 *     `_learner_reason`, `_partner_reason` and `_pair_reason`.
 */
import type { CallSettings } from "./stateMachine";

export type RelationshipReason =
  | "not_eligible"
  | "class_closed"
  | "class_window_closed"
  | "seat_not_confirmed"
  | "seat_refunded"
  | "learner_suspended"
  | "partner_suspended"
  | "partner_calls_off"
  | "blocked"
  /** 240: an open or upheld safety report between the two, in either direction. */
  | "reported";

/** Classes that did not go ahead. Calls about them are closed. */
export const CLOSED_CLASS_STATUSES = ["cancelled", "not_held", "mentor_no_show"] as const;

export type SessionFacts = {
  id: string;
  mentorId: string;
  status: string;
  /** Epoch ms. */
  scheduledAt: number;
  durationMinutes: number;
  /** Sum of the class's parts, which can outlast `durationMinutes` (186). */
  chapterMinutes: number;
  completedAt: number | null;
};

export type RelationshipFacts = {
  session: SessionFacts | null;
  isAcceptedCoMentor(userId: string): boolean;
  seatStatus(userId: string): string | null;
  /** A refunded or charged-back order covers this person, and no live one does. */
  refundedWithoutLiveOrder(userId: string): boolean;
  hasActiveRole(userId: string, role: "learner" | "mentor"): boolean;
  allowsCalls(partnerId: string): boolean;
  blocked(a: string, b: string): boolean;
  /**
   * 240: an OPEN or UPHELD safety report between the two, either direction.
   * Optional so a fact source that has no reports (a unit fixture) reads as
   * "none"; the mock driver always supplies it.
   */
  reported?(a: string, b: string): boolean;
};

const MINUTE = 60_000;
const DAY = 86_400_000;

/** `greatest(session_ends_at(s), completed_at)` — when the class was last going on. */
export function classEndsAt(s: SessionFacts): number {
  const byParts = s.scheduledAt + Math.max(s.durationMinutes, s.chapterMinutes) * MINUTE;
  return Math.max(byParts, s.completedAt ?? s.scheduledAt);
}

export function classReason(f: RelationshipFacts, settings: CallSettings, now: number): RelationshipReason | null {
  const s = f.session;
  if (!s) return "not_eligible";
  if ((CLOSED_CLASS_STATUSES as readonly string[]).includes(s.status)) return "class_closed";
  if (now > classEndsAt(s) + settings.eligibleDaysAfterClass * DAY) return "class_window_closed";
  return null;
}

export function learnerReason(f: RelationshipFacts, learnerId: string | null): RelationshipReason | null {
  if (!learnerId) return "not_eligible";
  const seat = f.seatStatus(learnerId);
  if (seat === null) return "not_eligible";
  if (seat !== "confirmed") return "seat_not_confirmed";
  if (f.refundedWithoutLiveOrder(learnerId)) return "seat_refunded";
  if (!f.hasActiveRole(learnerId, "learner")) return "learner_suspended";
  return null;
}

export function isPartnerOf(f: RelationshipFacts, userId: string | null): boolean {
  if (!userId || !f.session) return false;
  return f.session.mentorId === userId || f.isAcceptedCoMentor(userId);
}

export function partnerReason(f: RelationshipFacts, partnerId: string | null): RelationshipReason | null {
  if (!partnerId) return "not_eligible";
  if (!isPartnerOf(f, partnerId)) return "not_eligible";
  if (!f.hasActiveRole(partnerId, "mentor")) return "partner_suspended";
  if (!f.allowsCalls(partnerId)) return "partner_calls_off";
  return null;
}

export function pairReason(f: RelationshipFacts, learnerId: string | null, partnerId: string | null): RelationshipReason | null {
  if (!learnerId || !partnerId || learnerId === partnerId) return "not_eligible";
  if (f.blocked(learnerId, partnerId)) return "blocked";
  if (f.reported?.(learnerId, partnerId)) return "reported";
  return null;
}

/** First failure wins; `null` is eligible. `in_app_call_reason` in SQL. */
export function relationshipReason(
  f: RelationshipFacts,
  learnerId: string | null,
  partnerId: string | null,
  settings: CallSettings,
  now: number,
): RelationshipReason | null {
  return classReason(f, settings, now)
    ?? learnerReason(f, learnerId)
    ?? partnerReason(f, partnerId)
    ?? pairReason(f, learnerId, partnerId);
}
