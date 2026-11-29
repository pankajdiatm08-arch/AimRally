/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE FOUR ANSWERS THE CREATOR DOES NOT GET TO WRITE
 * ═══════════════════════════════════════════════════════════════════════
 *  Refund terms, who is teaching, when and how it runs, and whether there
 *  is a certificate. They are GENERATED FROM FACTS AT RENDER and never
 *  stored, so they cannot go stale — which is the whole reason they are
 *  system entries rather than suggestions the creator fills in. They do
 *  not count toward the fifteen custom entries.
 *
 *  ⚠️  COMPOSED HERE AND NOT IN SQL, DELIBERATELY. `faq_for_parent` (214)
 *      returns a tier, an instant, basis points and a title; this file
 *      writes the sentence. Three house rules make that split mandatory:
 *
 *        · `<SessionTime>` is the ONLY component allowed to render an
 *          instant, so the schedule entry hands back the raw UTC instant
 *          and its canonical zone rather than a formatted string;
 *        · product vocabulary comes from `terms`, never from a literal;
 *        · money is formatted from integer paise in one place.
 *
 *      A pre-rendered English sentence out of Postgres bypasses all three
 *      and cannot be reviewed by `verify:copy`.
 *
 *  ⚠️  THE 100% NON-DELIVERY FLOOR IS IN THE REFUND ANSWER UNCONDITIONALLY.
 *      It is a CHECK constraint on `refund_policies` (022) that no tier
 *      can override, and it is the single most misunderstood thing about
 *      paying for a class. It is stated whatever the tier says, and the
 *      tier bands are stated underneath it, never the other way round.
 */
import type { Terms } from "@/config/terminology";

/** The facts `faq_for_parent` returns. Every one may be absent. */
export type FaqFacts = {
  free: boolean;
  pricePaise: number;
  scheduledAt: string | null;
  timezone: string | null;
  durationMinutes: number | null;
  mode: string | null;
  partnerName: string | null;
  verifiedTitle: string | null;
  refundTier: string | null;
  refundFarHours: number | null;
  refundNearHours: number | null;
  refundBpsFar: number | null;
  refundBpsMid: number | null;
  refundBpsNear: number | null;
  refundBpsNoShow: number | null;
  nonDeliveryBps: number;
  certificatesEnabled: boolean;
};

export type SystemFaqEntry = {
  key: "refund" | "teacher" | "schedule" | "certificate";
  question: string;
  answer: string;
  /**
   * Present only on the schedule entry. Rendered by `<SessionTime>` in the
   * component; never formatted into `answer`.
   */
  instant?: { utc: string; timezone: string };
};

/** Basis points to a plain phrase. 10000 = everything, 5000 = half. */
function share(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "some of it";
  if (bps >= 10000) return "all of it";
  if (bps <= 0) return "none of it";
  if (bps === 5000) return "half of it";
  return `${Math.round(bps / 100)}% of it`;
}

const MODE_LABEL: Record<string, string> = {
  video: "on video",
  audio: "by voice only",
  text: "in writing",
};

function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours === 1 ? "1 hour" : `${hours} hours`;
  return rest === 0 ? h : `${h} ${rest} minutes`;
}

export function systemFaqEntries(facts: FaqFacts, terms: Terms): SystemFaqEntry[] {
  const entries: SystemFaqEntry[] = [];

  // ── 1. Refunds ─────────────────────────────────────────────────────
  if (facts.free) {
    entries.push({
      key: "refund",
      question: "What happens if this does not go ahead?",
      answer:
        "Nothing is charged for this one, so there is nothing to refund. " +
        "If it does not run you simply keep your place for something else.",
    });
  } else {
    const floor =
      facts.nonDeliveryBps >= 10000
        ? "If it does not happen — cancelled, called off, or nobody turns up to teach it — you get every rupee back. " +
          "That is not a setting anybody here can change."
        : "If it does not happen you are refunded under the terms recorded on your order.";

    const bands = facts.refundFarHours && facts.refundNearHours
      ? ` If you change your mind: ${share(facts.refundBpsFar)} back more than ${facts.refundFarHours} hours before the start, ` +
        `${share(facts.refundBpsMid)} between ${facts.refundNearHours} and ${facts.refundFarHours} hours before, and ` +
        `${share(facts.refundBpsNear)} after that.`
      : "";

    entries.push({
      key: "refund",
      question: "Can I get my money back?",
      answer: `${floor}${bands}`,
    });
  }

  // ── 2. Who is teaching ─────────────────────────────────────────────
  if (facts.verifiedTitle) {
    entries.push({
      key: "teacher",
      question: "Who is teaching this?",
      answer:
        `${facts.partnerName ?? `A verified ${terms.partner}`} — verified as ${facts.verifiedTitle}. ` +
        "That wording is the one we checked documents against; it is not a claim they wrote about themselves.",
    });
  } else {
    entries.push({
      key: "teacher",
      question: "Who is teaching this?",
      answer:
        `No ${terms.partner} has taken this on yet. When one does, their verified title appears here — ` +
        "and nobody can be shown here without one.",
    });
  }

  // ── 3. When and how ────────────────────────────────────────────────
  if (facts.scheduledAt) {
    const parts: string[] = [];
    if (facts.durationMinutes) parts.push(`It runs for ${duration(facts.durationMinutes)}`);
    if (facts.mode) parts.push(`${facts.mode === "video" ? "and is held" : "and runs"} ${MODE_LABEL[facts.mode] ?? facts.mode}`);
    entries.push({
      key: "schedule",
      question: "When is it, and how long does it run?",
      answer: parts.length ? `${parts.join(" ")}.` : "",
      instant: { utc: facts.scheduledAt, timezone: facts.timezone ?? "Asia/Kolkata" },
    });
  } else {
    entries.push({
      key: "schedule",
      question: "When is it, and how long does it run?",
      answer:
        "No date yet. A date is set once enough people have joined and a " +
        `${terms.partnerLower} has taken it on, and everyone here is told when that happens.`,
    });
  }

  // ── 4. Certificate. Absent, not "no", when there is none. ──────────
  if (facts.certificatesEnabled) {
    entries.push({
      key: "certificate",
      question: "Do I get a certificate?",
      answer:
        "Yes — a certificate of ATTENDANCE, issued from the register once the class has run. " +
        "It records that you were there. It says nothing about selection, rank or any result, because we cannot know that.",
    });
  }

  return entries;
}
