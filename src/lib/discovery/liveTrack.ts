import { store, type SessionSummary } from "@/lib/db";
import type { VerticalRecord } from "@/lib/db/types";
import type { CardParts } from "@/lib/sessions/cardParts";
import { credentialForTrack } from "@/lib/mentors/credentialForTrack";

export type LiveTrackItem = {
  id: string;
  title: string;
  verticalKey: string;
  verticalLabel: string;
  scheduledAt: string;
  timezone: string;
  pricePaise: number;
  enrolledCount: number;
  capacity: number;
  /**
   * The class's minimum and whether it has it — so Live Track's seats follow
   * the SAME colour rule as every class card (marigold while forming, green
   * once it will run). Without them the shelf painted a class marigold that
   * the "Join now" grid painted green on the same page (9 Oct review).
   */
  floorLearners: number;
  meetsFloor: boolean;
  mentorId: string;
  mentorName: string | null;
  mentorTitle: string | null;
  /** The credential rule for this class's track: false = "Verified elsewhere: …", no seal. */
  mentorSealed?: boolean;
  score: number;
  relevant: boolean;
  reasons: string[];
  /** Broad catalogue family used only to diversify anonymous landing shelves. */
  domainCategory: string;
  /** Set by the page (`cardPartsFor`) for a multi-part class; the ranker never reads it. */
  parts?: CardParts | null;
};

type RankedLiveTrackItem = LiveTrackItem & {
  relevanceScore: number;
  mentorScore: number;
  popularityScore: number;
};

type MentorSignals = {
  name: string | null;
  title: string | null;
  reputation: number;
  renowned: boolean;
};

function popularity(session: SessionSummary): number {
  const fill = session.capacity > 0 ? session.enrolledCount / session.capacity : 0;
  return Math.min(22, fill * 14 + Math.log2(session.enrolledCount + 1) * 3);
}

function urgency(scheduledAt: string, now: number): number {
  const hours = Math.max(0, (Date.parse(scheduledAt) - now) / 3_600_000);
  // Approaching classes should win inside an equally relevant group, but the
  // curve is bounded so popularity/trust can still separate two nearby rows.
  return Math.max(0, 28 - Math.min(28, hours / 12));
}

function reputationScore(input: {
  ratingAvg: number | null;
  ratingCount: number;
  sessionsCompleted: number;
  learnersTaught: number;
  reliabilityBps: number | null;
}): { score: number; renowned: boolean } {
  const rating = input.ratingAvg == null ? 0 : Math.max(0, input.ratingAvg - 3) * 4;
  const evidence = Math.min(5, Math.log2(input.ratingCount + 1));
  const delivery = Math.min(6, Math.log2(input.sessionsCompleted + 1));
  const reach = Math.min(3, Math.log2(input.learnersTaught + 1) / 2);
  const reliability = input.reliabilityBps == null ? 0 : Math.max(0, (input.reliabilityBps - 8000) / 1000);
  const score = Math.min(20, rating + evidence + delivery + reach + reliability);
  return {
    score,
    renowned: (input.ratingAvg ?? 0) >= 4.5 && input.ratingCount >= 5 && input.sessionsCompleted >= 5,
  };
}

function fallbackQuality(a: RankedLiveTrackItem, b: RankedLiveTrackItem): number {
  return b.popularityScore - a.popularityScore
    || b.mentorScore - a.mentorScore
    || a.scheduledAt.localeCompare(b.scheduledAt)
    || a.id.localeCompare(b.id);
}

function relevantPriority(a: RankedLiveTrackItem, b: RankedLiveTrackItem): number {
  // Deliberately lexicographic rather than one opaque score: personal
  // relevance wins first, then the next approaching date, then mentor trust
  // and finally crowd popularity. A famous mentor cannot displace a much
  // more relevant or materially sooner class.
  return b.relevanceScore - a.relevanceScore
    || a.scheduledAt.localeCompare(b.scheduledAt)
    || b.mentorScore - a.mentorScore
    || b.popularityScore - a.popularityScore
    || a.id.localeCompare(b.id);
}

function diverseAnonymous(items: RankedLiveTrackItem[], limit: number): LiveTrackItem[] {
  const byDomain = new Map<string, RankedLiveTrackItem[]>();
  for (const item of items) {
    const bucket = byDomain.get(item.domainCategory) ?? [];
    bucket.push(item);
    byDomain.set(item.domainCategory, bucket);
  }
  for (const bucket of byDomain.values()) bucket.sort(fallbackQuality);

  const out: LiveTrackItem[] = [];
  const seen = new Set<string>();
  // First pass deliberately shows one strong upcoming class per broad domain
  // (tech/exam/wellness/vocational/...) so one high-volume vertical cannot
  // turn the public landing page into a single-subject product.
  for (const bucket of byDomain.values()) {
    const first = bucket[0];
    if (!first) continue;
    out.push(first);
    seen.add(first.id);
    if (out.length >= limit) return out;
  }
  // Second pass fills remaining space from the strongest upcoming supply.
  for (const item of [...items].sort(fallbackQuality)) {
    if (seen.has(item.id)) continue;
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Build a finite, explainable Live Track shelf.
 *
 * Signed-in learners: current field/interests/past engagement first, then
 * approaching date, mentor trust and popularity. Only when relevant supply
 * is exhausted do popular classes from other domains fill the shelf.
 *
 * Anonymous visitors: one strong upcoming/popular class from each domain
 * before remaining high-quality supply. No behavioural profile is invented.
 */
/**
 * ⚠️  ONLY WHAT THE SHELF ACTUALLY READS — key, label, category.
 *
 *     This parameter was `VerticalRecord[]`, the DATABASE row type, which
 *     carries `enabled`. The three callers (the learner home, `/discover`
 *     and `LearnerHome`) hand over the verticals from the platform CONFIG
 *     payload, and that type has no `enabled` by deliberate design: a
 *     dormant track is ABSENT from the payload rather than present-and-
 *     flagged, so there is nothing for an `enabled` field to say. Requiring
 *     the row type therefore asked three callers for a property that cannot
 *     exist, and produced three of the repository's type errors.
 *
 *     `Pick` rather than a hand-written shape so the category union stays
 *     tied to `VerticalRecord` and cannot drift. Both the row type and the
 *     config type remain assignable.
 */
export type TrackVertical = Pick<VerticalRecord, "key" | "label" | "category">;

export async function buildLiveTrack(input: {
  userId?: string | null;
  verticals: TrackVertical[];
  limit?: number;
  /** Optional already-fetched catalogue to avoid duplicate work on browse pages. */
  sessions?: SessionSummary[];
}): Promise<LiveTrackItem[]> {
  const limit = Math.max(4, Math.min(input.limit ?? 14, 24));
  const data = store();
  const upcoming = (input.sessions ?? await data.sessions.listUpcoming(80)).filter((session) => session.seatsLeft > 0);
  if (upcoming.length === 0) return [];

  const verticalLabel = new Map(input.verticals.map((v) => [v.key, v.label]));
  const verticalCategory = new Map(input.verticals.map((v) => [v.key, v.category]));
  const historyCounts = new Map<string, number>();
  const interestKeys = new Set<string>();
  let primaryVertical: string | null = null;

  if (input.userId) {
    const [focus, interests, history] = await Promise.all([
      data.v16.learnerFocus().catch(() => null),
      data.identity.getInterests(input.userId).catch(() => []),
      data.sessions.listForLearner(input.userId).catch(() => []),
    ]);
    primaryVertical = focus?.primaryVerticalKey ?? null;
    for (const interest of interests) interestKeys.add(interest.verticalKey);
    for (const session of history) {
      historyCounts.set(session.verticalKey, (historyCounts.get(session.verticalKey) ?? 0) + 1);
    }
  }

  const mentorIds = [...new Set(upcoming.map((session) => session.mentorId))].slice(0, 30);
  const mentorSignals = new Map<string, MentorSignals>();
  const publicSignals = await data.mentors.liveTrackSignals(mentorIds).catch(() => []);
  // Each partner's credentials by track, so a card names the one for ITS class
  // and seals only that (cvt review #2). Display only — never in the score.
  const credsByPartner = await data.mentors.credentialsFor(mentorIds).catch(() => new Map<string, { domain: string; verifiedTitle: string }[]>());
  for (const profile of publicSignals) {
    const rep = reputationScore({
      ratingAvg: profile.ratingAvg,
      ratingCount: profile.ratingCount,
      sessionsCompleted: profile.sessionsCompleted,
      learnersTaught: profile.learnersTaught,
      reliabilityBps: profile.reliabilityBps,
    });
    mentorSignals.set(profile.userId, {
      name: profile.fullName,
      title: profile.verifiedTitle,
      reputation: rep.score,
      renowned: rep.renowned,
    });
  }

  const now = Date.now();
  const scored = upcoming.map((session): RankedLiveTrackItem => {
    const mentor = mentorSignals.get(session.mentorId) ?? { name: null, title: null, reputation: 0, renowned: false };
    const primary = primaryVertical === session.verticalKey;
    const interest = interestKeys.has(session.verticalKey);
    const history = historyCounts.get(session.verticalKey) ?? 0;
    const relevant = Boolean(input.userId && (primary || interest || history > 0));
    const relevance = primary ? 120 : interest ? 100 : history > 0 ? 70 + Math.min(20, history * 4) : 0;
    const popular = popularity(session);
    const soon = urgency(session.scheduledAt, now);
    const score = relevance + soon + mentor.reputation + popular;
    const reasons: string[] = [];
    if (primary) reasons.push("Your current field");
    else if (interest) reasons.push("Matches an interest");
    else if (history > 0) reasons.push("Matches past learning");
    if ((Date.parse(session.scheduledAt) - now) <= 7 * 86_400_000) reasons.push("Coming up soon");
    if (mentor.renowned) reasons.push("Strong mentor track record");
    if (popular >= 10) reasons.push("Popular with learners");
    if (reasons.length === 0) reasons.push("Popular upcoming class");
    return {
      id: session.id,
      title: session.title,
      verticalKey: session.verticalKey,
      verticalLabel: verticalLabel.get(session.verticalKey) ?? session.verticalKey,
      scheduledAt: session.scheduledAt,
      timezone: session.timezone,
      pricePaise: session.pricePaise,
      enrolledCount: session.enrolledCount,
      capacity: session.capacity,
      floorLearners: session.floorLearners,
      meetsFloor: session.meetsFloor,
      mentorId: session.mentorId,
      mentorName: mentor.name,
      ...(() => {
        const c = credentialForTrack({ verifiedTitle: mentor.title, credentials: credsByPartner.get(session.mentorId) ?? [] }, session.verticalKey);
        return { mentorTitle: c.label, mentorSealed: c.sealed };
      })(),
      score,
      relevant,
      reasons: reasons.slice(0, 3),
      domainCategory: verticalCategory.get(session.verticalKey) ?? session.verticalKey,
      relevanceScore: relevance,
      mentorScore: mentor.reputation,
      popularityScore: popular,
    };
  });

  if (!input.userId) return diverseAnonymous(scored, limit);

  const relevant = scored
    .filter((item) => item.relevant)
    .sort(relevantPriority);
  const fallback = scored
    .filter((item) => !item.relevant)
    .sort(fallbackQuality);
  return [...relevant, ...fallback].slice(0, limit);
}
