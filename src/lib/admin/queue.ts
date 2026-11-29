/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE UNIFIED ADMIN QUEUE  (F40, Sprint 7 Journey 3)
 * ═══════════════════════════════════════════════════════════════════════
 *  One queue replacing four screens: verifications, profile links,
 *  disputes, chargebacks and recovery, reconciliation discrepancies,
 *  safety reports, account recovery requests.
 *
 *  Two rules from the spec, and both change the shape of the code:
 *
 *  1. **SCOPE-AWARE.** A verification-only admin sees the verification
 *     queue and not the finance one. This is not cosmetic filtering — it
 *     is the visible half of the enforcement that already exists in the
 *     RPCs, and it is why `SCOPE_REQUIRED` is a distinct code from
 *     `FORBIDDEN`. A queue that shows work somebody cannot action is a
 *     queue that teaches them to ignore it.
 *
 *  2. **SORTED BY AGE, OLDEST FIRST.** Not by type, not by severity. The
 *     oldest item is nearly always the one hurting someone, and every
 *     other ordering buries it behind whatever arrived this morning.
 */
import { myScopes, type AdminScope } from "@/lib/auth/guards";
import { store, type StrandedRefund } from "@/lib/db";
import { rupees } from "@/lib/format/money";

export type QueueItem = {
  id: string;
  kind:
    | "verification" | "profile_link" | "dispute" | "chargeback"
    | "recovery_case" | "discrepancy" | "safety_report" | "account_recovery"
    | "review_report" | "topic" | "refund_attention";
  scope: AdminScope;
  /** What it is, in one line. */
  title: string;
  /** Who is waiting, and for what. */
  subtitle: string;
  /** When the clock started. Everything sorts on this. */
  waitingSince: string;
  /** Where to act on it. */
  href: string;
  /** Flagged when it has waited past the point of being reasonable. */
  overdue: boolean;
};

const DAY = 86_400_000;

const ageHours = (iso: string) => (Date.now() - new Date(iso).getTime()) / 3_600_000;

/**
 * How long each kind may reasonably wait before it is somebody's problem.
 * Deliberately different per kind: a safety report at 48 hours is a
 * different failure from a reconciliation discrepancy at 48 hours.
 */
const SLA_HOURS: Record<QueueItem["kind"], number> = {
  safety_report: 24,
  account_recovery: 24,
  dispute: 72,
  chargeback: 48,
  recovery_case: 72,
  discrepancy: 48,
  verification: 72,
  profile_link: 120,
  // A reported review stays visible until an admin acts on it (report_review
  // does not auto-hide), so this matches safety_report's urgency.
  review_report: 24,
  // Already active and usable the moment it was created (032) — waiting
  // here costs nobody anything, so this is as leisurely as profile_link.
  topic: 120,
  // 267. A learner is owed money that cannot reach them on its own (no
  // payment reference), or was charged twice. A day is already long.
  refund_attention: 24,
};

/** 267. What each kind of refund attention means, for the person on shift. */
const REFUND_ATTENTION: Record<StrandedRefund["kind"], { title: string; subtitle: string }> = {
  awaiting_payment_id: {
    title: "Refund waiting for a payment reference",
    subtitle: "Owed and reserved; it sends itself once the order's payment id is recorded",
  },
  exhausted_without_payment_id: {
    title: "Refund failed — payment reference missing",
    subtitle: "Owed and not sent. It comes back by itself when the payment id is recorded, if the order can still cover it",
  },
  second_capture: {
    title: "Learner charged twice — refund on its way",
    subtitle: "The second payment is being refunded in full against itself",
  },
};

export async function loadQueue(): Promise<{
  scopes: AdminScope[];
  items: QueueItem[];
  hidden: { scope: AdminScope; count: number }[];
}> {
  const scopes = await myScopes();
  const data = store();
  const items: QueueItem[] = [];
  const hiddenCounts = new Map<AdminScope, number>();

  const push = (item: QueueItem) => {
    if (scopes.includes(item.scope)) items.push(item);
    else hiddenCounts.set(item.scope, (hiddenCounts.get(item.scope) ?? 0) + 1);
  };

  // ── verification ────────────────────────────────────────────────────
  for (const s of await data.verification.listByStatus("pending")) {
    push({
      id: s.id,
      kind: "verification",
      scope: "verification",
      title: `Verification — ${s.claimedTitle}`,
      subtitle: `${s.applicant?.fullName ?? "An applicant"} · ${s.verticalKey}`,
      waitingSince: s.createdAt,
      href: "/admin/verifications",
      overdue: ageHours(s.createdAt) > SLA_HOURS.verification,
    });
  }

  for (const l of await data.mentors.listLinksByStatus("pending_review")) {
    push({
      id: l.id,
      kind: "profile_link",
      scope: "verification",
      title: `Profile link — ${l.hostname}`,
      subtitle: l.mentorName ?? "A mentor",
      waitingSince: l.createdAt,
      href: "/admin/profile-links",
      overdue: ageHours(l.createdAt) > SLA_HOURS.profile_link,
    });
  }

  // ── finance ─────────────────────────────────────────────────────────
  for (const d of await data.disputes.open()) {
    push({
      id: d.id,
      kind: "dispute",
      scope: "finance",
      title: `Dispute — tranche ${d.tranche}`,
      subtitle:
        d.status === "open"
          ? `${d.votes} of ${d.paidLearners} paid learners · money held`
          : `${d.votes} of ${d.votesNeeded} votes · nothing held yet`,
      waitingSince: d.createdAt,
      href: "/admin/queue",
      overdue: ageHours(d.createdAt) > SLA_HOURS.dispute,
    });
  }

  for (const c of await data.finance.chargebacks("received")) {
    push({
      id: c.id,
      kind: "chargeback",
      scope: "finance",
      title: c.afterRelease
        ? "Chargeback — money already released"
        : "Chargeback — funds still held",
      subtitle: c.reason,
      waitingSince: c.receivedAt,
      href: "/admin/queue",
      overdue: ageHours(c.receivedAt) > SLA_HOURS.chargeback,
    });
  }

  for (const r of await data.finance.recoveryCases()) {
    if (r.status !== "open") continue;
    push({
      id: r.id,
      kind: "recovery_case",
      scope: "finance",
      title: "Recovery case open",
      subtitle: r.note ?? "Payouts held while this is resolved",
      waitingSince: r.createdAt,
      href: "/admin/queue",
      overdue: ageHours(r.createdAt) > SLA_HOURS.recovery_case,
    });
  }

  /**
   * 267. Refunds finance must watch — parked for want of a payment
   * reference, exhausted for that reason before 267, and second charges
   * being given back. The RPC checks the finance scope itself, so it is
   * asked only for somebody who holds it; for anybody else it would refuse,
   * and a refusal here must not take the rest of the queue down with it.
   */
  if (scopes.includes("finance")) {
    const attention = await data.payments.refundsNeedingAttention().catch((e: unknown) => {
      console.error("[admin-queue] could not read the refunds needing attention", e);
      return [] as StrandedRefund[];
    });
    for (const r of attention) {
      const label = REFUND_ATTENTION[r.kind];
      push({
        id: r.refundId,
        kind: "refund_attention",
        scope: "finance",
        title: label.title,
        subtitle: `${label.subtitle} · ${rupees(r.amountPaise)}`,
        waitingSince: r.waitingSince,
        href: "/admin/reconciliation",
        overdue: ageHours(r.waitingSince) > SLA_HOURS.refund_attention,
      });
    }
  }

  for (const d of await data.finance.openDiscrepancies()) {
    push({
      id: d.id,
      kind: "discrepancy",
      scope: "finance",
      title: `Reconciliation — ${d.kind.replace(/_/g, " ")}`,
      subtitle: `ours: ${d.ourState ?? "—"} · theirs: ${d.theirState ?? "—"}`,
      waitingSince: d.createdAt,
      href: "/admin/queue",
      overdue: d.status === "escalated" || ageHours(d.createdAt) > SLA_HOURS.discrepancy,
    });
  }

  // ── safety ──────────────────────────────────────────────────────────
  for (const r of await data.safety.queue("open")) {
    push({
      id: r.id,
      kind: "safety_report",
      scope: "safety",
      title: `Safety — ${r.category.replace(/_/g, " ")}`,
      // The reporter is NEVER named here. Retaliation is the risk the
      // whole reporting flow is built around.
      subtitle: "Reported by a learner",
      waitingSince: r.createdAt,
      href: "/admin/queue",
      overdue: ageHours(r.createdAt) > SLA_HOURS.safety_report,
    });
  }

  for (const r of await data.community.openReviewReports()) {
    push({
      id: r.id,
      kind: "review_report",
      scope: "safety",
      title: `Reported review — ${r.reason.replace(/_/g, " ")}`,
      // Same protection as the safety report above: never who.
      subtitle: "Reported by another member",
      waitingSince: r.createdAt,
      href: "/admin/reviews",
      overdue: ageHours(r.createdAt) > SLA_HOURS.review_report,
    });
  }

  for (const t of await data.topics.pendingReview()) {
    push({
      id: t.slug,
      kind: "topic",
      scope: "safety",
      title: `New topic — "${t.label}"`,
      subtitle: `${t.createdByName ?? "Somebody"} is currently under topic review`,
      waitingSince: t.createdAt,
      href: "/admin/topics",
      overdue: ageHours(t.createdAt) > SLA_HOURS.topic,
    });
  }

  // ── platform ────────────────────────────────────────────────────────
  if (scopes.includes("platform")) {
    for (const r of await data.learners.recoveryRequests()) {
      if (r.status !== "pending" && r.status !== "verified") continue;
      push({
        id: r.id,
        kind: "account_recovery",
        scope: "platform",
        title: `Account recovery — ${r.channel}`,
        subtitle: r.newEmail ? `to ${r.newEmail}` : "phone verification in progress",
        waitingSince: r.createdAt,
        href: "/admin/queue",
        overdue: ageHours(r.createdAt) > SLA_HOURS.account_recovery,
      });
    }
  } else {
    hiddenCounts.set("platform", hiddenCounts.get("platform") ?? 0);
  }

  // Oldest first, always.
  items.sort((a, b) => a.waitingSince.localeCompare(b.waitingSince));

  return {
    scopes,
    items,
    hidden: [...hiddenCounts.entries()]
      .filter(([, count]) => count > 0)
      .map(([scope, count]) => ({ scope, count })),
  };
}

/** "3 days" / "4 hours" / "just now" — a duration, not a timestamp. */
export function waitedFor(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 3_600_000) return "just now";
  if (ms < DAY) return `${Math.floor(ms / 3_600_000)} hours`;
  const days = Math.floor(ms / DAY);
  return days === 1 ? "1 day" : `${days} days`;
}
