/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirrors of migration 255 — a milestone cannot be delivered before
 *  its class runs, and nothing is released before the class is over.
 * ═══════════════════════════════════════════════════════════════════════
 *  Kept out of `rpc.ts`, which gains one import and three call sites. Same
 *  codes, same wording, same order as the SQL:
 *
 *    `milestoneDeliveryVerdict` ⇔ `public.milestone_delivery_verdict`
 *    `milestoneDeliveryRefusal` ⇔ `public.milestone_delivery_refusal`
 *    `classReleaseVerdict`      ⇔ `public.class_release_verdict`
 *    `classReleaseRefusal`      ⇔ `trg_payout_only_after_the_class_ends`
 *
 *  ⚠️  IN POSTGRES THE TWO GUARDS ARE ALSO TRIGGERS, SO REST AND FUTURE
 *      FUNCTIONS ARE HELD TO THEM. The mock has no triggers: it calls these
 *      at each site instead, which is exactly the kind of difference that
 *      lets drivers disagree. The pure verdicts are pinned to the SAME truth
 *      table in `deliveryGuards.test.ts` and in the 255 proof block.
 *
 *  Evidence that a class was taught is the partner's (lead or ACCEPTED
 *  co-mentor) `live_attendance.last_seen_at` at or after the scheduled
 *  start — the one presence record a partner cannot write for themselves.
 *  See the 255 header for why `mentor_joined_at`, `attended` and
 *  reconfirmations are not used.
 */
import type { MockStore, Row } from "./store";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `to_char(ts at time zone 'UTC', 'DD Mon YYYY HH24:MI')`, exactly. */
export function utcStamp(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()] ?? ""} ${d.getUTCFullYear()} ` +
    `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

const present = (v: unknown): boolean => v !== null && v !== undefined && v !== "";

const instant = (v: unknown): number | null => {
  if (!present(v)) return null;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : null;
};

/** Null = may be marked delivered at `atMs`; otherwise the refusal. */
export function milestoneDeliveryVerdict(
  status: string | null,
  startsAtMs: number | null,
  partnerSeenAtMs: number | null,
  atMs: number,
): string | null {
  if (status === null || startsAtMs === null) return "NOT_FOUND: no such class";
  if (status === "cancelled" || status === "mentor_no_show" || status === "not_held") {
    const said = status === "cancelled" ? "cancelled"
      : status === "mentor_no_show" ? "a partner no-show" : "not held";
    return `CLASS_DID_NOT_RUN: this class is recorded as ${said}, so nothing in it can be marked delivered`;
  }
  if (atMs < startsAtMs) {
    return `TOO_EARLY: this class starts at ${utcStamp(startsAtMs)} UTC, and nothing in it can be marked delivered before then`;
  }
  if (status !== "live" && status !== "completed") {
    return "NO_DELIVERY_EVIDENCE: this class was never opened, so there is no record that it was taught";
  }
  if (partnerSeenAtMs === null || partnerSeenAtMs < startsAtMs) {
    return "NO_DELIVERY_EVIDENCE: no partner of this class was in its live room after it began";
  }
  return null;
}

/** The latest `live_attendance.last_seen_at` of the lead or an ACCEPTED co-mentor. */
function partnerLastSeenMs(store: MockStore, session: Row): number | null {
  const sessionId = String(session.id);
  const partners = new Set<string>([String(session.mentor_id)]);
  for (const cm of store.rows("session_co_mentors")) {
    if (cm.session_id === sessionId && present(cm.accepted_at) && !present(cm.declined_at)) {
      partners.add(String(cm.mentor_id));
    }
  }

  let seen: number | null = null;
  const attendance: Row[] = store.rows("live_attendance");
  for (const la of attendance) {
    if (la.session_id !== sessionId || !partners.has(String(la.user_id))) continue;
    const t = instant(la.last_seen_at);
    if (t !== null && (seen === null || t > seen)) seen = t;
  }
  return seen;
}

/** The facts for one class, then the verdict. */
export function milestoneDeliveryRefusal(
  store: MockStore, sessionId: string, atMs: number = Date.now(),
): string | null {
  const session = store.rows("sessions").find((s) => s.id === sessionId);
  if (!session) return milestoneDeliveryVerdict(null, null, null, atMs);

  return milestoneDeliveryVerdict(
    present(session.status) ? String(session.status) : null,
    instant(session.scheduled_at),
    partnerLastSeenMs(store, session),
    atMs,
  );
}

// ═══════════════════════════════════════════════════════════════════════
//  258 — per part, where a milestone names the part it covers
//
//    `partStartsAtMs`              ⇔ `public.session_chapter_plan` (119)
//    `partDeliveryVerdict`         ⇔ `public.part_delivery_verdict`
//    `deliverableDeliveryRefusal`  ⇔ `public.deliverable_delivery_refusal`
//    `teachingStartsAtMs`          ⇔ `public.deliverable_teaching_starts_at`
// ═══════════════════════════════════════════════════════════════════════

/**
 * When a part begins: the class start plus the durations of every earlier
 * part, ordered by (sort_order, id) — `session_chapter_plan`'s order, and
 * the same arithmetic as rpc.ts's `sessionChapterPlan`. Null when the part
 * is not in this class.
 */
export function partStartsAtMs(store: MockStore, sessionId: string, chapterId: string): number | null {
  const session = store.rows("sessions").find((s) => s.id === sessionId);
  const base = session ? instant(session.scheduled_at) : null;
  if (base === null) return null;

  const ordered = store.rows("session_chapters")
    .filter((c) => c.session_id === sessionId)
    .sort((a, b) => {
      const bySort = Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0);
      return bySort !== 0 ? bySort : String(a.id).localeCompare(String(b.id));
    });

  let minutesBefore = 0;
  for (const c of ordered) {
    if (c.id === chapterId) return base + minutesBefore * 60_000;
    minutesBefore += Number(c.duration_minutes ?? 0);
  }
  return null;
}

/** Null = a milestone linked to a part may be marked delivered at `atMs`. */
export function partDeliveryVerdict(
  status: string | null,
  classStartsAtMs: number | null,
  partStartsAt: number | null,
  partnerSeenAtMs: number | null,
  atMs: number,
): string | null {
  if (status === null || classStartsAtMs === null) return "NOT_FOUND: no such class";
  if (status === "cancelled" || status === "mentor_no_show" || status === "not_held") {
    const said = status === "cancelled" ? "cancelled"
      : status === "mentor_no_show" ? "a partner no-show" : "not held";
    return `CLASS_DID_NOT_RUN: this class is recorded as ${said}, so nothing in it can be marked delivered`;
  }
  if (partStartsAt === null) return "PART_NOT_IN_CLASS: that part is not in this class";
  if (atMs < partStartsAt) {
    return `TOO_EARLY: this part starts at ${utcStamp(partStartsAt)} UTC, and it cannot be marked delivered before then`;
  }
  if (status !== "live" && status !== "completed") {
    return "NO_DELIVERY_EVIDENCE: this class was never opened, so there is no record that it was taught";
  }
  if (partnerSeenAtMs === null || partnerSeenAtMs < partStartsAt) {
    return "NO_DELIVERY_EVIDENCE: no partner of this class was in its live room after this part began";
  }
  return null;
}

/** Per part when the milestone names one; per class (255) when it does not. */
export function deliverableDeliveryRefusal(
  store: MockStore, sessionId: string, chapterId: string | null, atMs: number = Date.now(),
): string | null {
  if (!present(chapterId)) return milestoneDeliveryRefusal(store, sessionId, atMs);

  const session = store.rows("sessions").find((s) => s.id === sessionId);
  if (!session) return partDeliveryVerdict(null, null, null, null, atMs);

  return partDeliveryVerdict(
    present(session.status) ? String(session.status) : null,
    instant(session.scheduled_at),
    partStartsAtMs(store, sessionId, String(chapterId)),
    partnerLastSeenMs(store, session),
    atMs,
  );
}

/** When the teaching a milestone covers began: its part's start, else the class start. */
export function teachingStartsAtMs(store: MockStore, sessionId: string, chapterId: unknown): number | null {
  if (present(chapterId)) {
    const part = partStartsAtMs(store, sessionId, String(chapterId));
    if (part !== null) return part;
  }
  const session = store.rows("sessions").find((s) => s.id === sessionId);
  return session ? instant(session.scheduled_at) : null;
}

/** Null = a payout may be written for this class at `atMs`; otherwise the refusal. */
export function classReleaseVerdict(
  status: string | null,
  endsAtMs: number | null,
  markedTooSoon: boolean,
  atMs: number,
): string | null {
  if (status === null) return null; // no such class: the foreign key refuses it, not this
  if (status !== "completed") return "SESSION_NOT_COMPLETED: nothing is released before delivery";
  if (endsAtMs === null || atMs < endsAtMs) {
    const when = endsAtMs === null ? "an unknown time" : `${utcStamp(endsAtMs)} UTC`;
    return `CLASS_NOT_OVER: this class is scheduled to finish at ${when}, and nothing is released before then`;
  }
  if (markedTooSoon) {
    // 258's wording: "the teaching it covers" is the part when one is named.
    return "DELIVERY_UNPROVEN: this milestone was marked delivered before the teaching it covers began, so its tranche is held for review";
  }
  return null;
}

/**
 * The payout trigger, called where the mock writes a `payouts` row. The
 * caller passes `endsAtMs` from `sessionEndsAtMock` so there is one mock
 * implementation of "when is the last of this class over" (186).
 */
export function classReleaseRefusal(
  store: MockStore, sessionId: string | null, tranche: number, endsAtMs: number,
  atMs: number = Date.now(),
): string | null {
  if (!sessionId) return null;
  const session = store.rows("sessions").find((s) => s.id === sessionId);
  if (!session) return null;

  // 258: "too soon" is before the PART began when the milestone names one.
  const markedTooSoon = store.rows("session_deliverables").some((d) => {
    if (d.session_id !== sessionId || !present(d.tranche) || Number(d.tranche) !== tranche) return false;
    const done = instant(d.completed_at);
    const startsAt = teachingStartsAtMs(store, sessionId, d.chapter_id);
    return done !== null && startsAt !== null && done < startsAt;
  });

  return classReleaseVerdict(
    present(session.status) ? String(session.status) : null,
    Number.isFinite(endsAtMs) ? endsAtMs : null,
    markedTooSoon,
    atMs,
  );
}
