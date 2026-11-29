/**
 * 246 — Promote insights, as the application sees them. camelCase only; the
 * repository maps `promote_insights` and the staff functions onto these.
 */
import type { JoinMode, LanguageSource, PromotionKind } from "@/lib/promote/vocabulary";
import type { FitConcept, FitPlaceInput, FitResult, FitSettings } from "./scoring";

export type InsightSettings = FitSettings & { repeatValueMinPeople: number };

/** A candidate place: what the scorer needs, plus what the screen shows. */
export type InsightPlace = FitPlaceInput & {
  ref: string;
  kind: PromotionKind;
  joinMode: JoinMode;
  lastVerifiedAt: string | null;
  activityNote: string | null;
};

/** What one place delivered for this pool. Counts and paise; nobody is named. */
export type FunnelRow = {
  ref: string;
  /** Null for another organiser's own channel — named only to its owner (228). */
  name: string | null;
  own: boolean;
  visits: number;
  visitors: number;
  /** Credited joins: this was the last place they arrived through. */
  joins: number;
  /** Touched on the way to joining, credited elsewhere. */
  assists: number;
  multiTouchJoins: number;
  paid: number;
  capturedPaise: number;
  refunded: number;
  refundedPaise: number;
  /** Paid, and nothing refunded or charged back. */
  healthy: number;
  healthyPaise: number;
  attended: number;
  completed: number;
  repeatBuyers: number;
  /** Null when withheld: fewer people than `repeatValueMinPeople`. */
  repeatValuePaise: number | null;
  repeatValueWithheld: boolean;
  partnersApplied: number;
  partnersApproved: number;
  partnerAccepted: boolean;
};

/** One route people took to joining, oldest touch first. */
export type TouchPath = { path: string[]; credited: string; joiners: number };

export type InsightsPool = {
  id: string;
  title: string;
  description: string | null;
  mentorOutline: string | null;
  verticalKey: string;
  verticalLabel: string | null;
  status: string;
  hasPartner: boolean;
  perLearnerPaise: number;
};

/** `promote_insights`, mapped. */
export type RawInsights = {
  campaign: InsightsPool;
  language: string;
  languageSource: LanguageSource;
  settings: InsightSettings;
  places: InsightPlace[];
  funnel: FunnelRow[];
  paths: TouchPath[];
  attributionWindowDays: number;
  canEditFacts: boolean;
  generatedAt: string;
};

export type RankedPlace = { rank: number; place: InsightPlace; fit: FitResult };

export type FunnelTotals = Omit<FunnelRow, "ref" | "name" | "own" | "repeatValuePaise" | "repeatValueWithheld" | "partnerAccepted"> & {
  partnerAccepted: number;
};

/** What the organiser's screen and the API return. */
export type PromoteInsights = RawInsights & {
  /** The pool's concepts, read from its own words by 235's `understandCampaign`. */
  concepts: FitConcept[];
  /** True when the vocabulary could not be loaded, so no topic could be read. */
  conceptsDegraded: boolean;
  ranked: RankedPlace[];
  totals: FunnelTotals;
};

/* ── staff ─────────────────────────────────────────────────────────────── */

export type PlaceFactsRow = {
  id: string;
  name: string;
  kind: PromotionKind;
  url: string;
  verticalTags: string[];
  languages: string[];
  isActive: boolean;
  postingNotes: string | null;
  linksAllowed: boolean | null;
  memberCount: number | null;
  lastActivityAt: string | null;
  lastVerifiedAt: string | null;
  activityNote: string | null;
  /** When staff last saved facts; null when never. */
  updatedAt: string | null;
  topics: string[];
};

export type TopicOption = { key: string; label: string; kind: string };

export type PlaceFactsList = { places: PlaceFactsRow[]; concepts: TopicOption[] };

export type PlaceFactsInput = {
  linksAllowed: boolean | null;
  memberCount: number | null;
  lastActivityAt: string | null;
  lastVerifiedAt: string | null;
  activityNote: string | null;
  topics: string[];
};

export type PlaceFactsSaved = { channelId: string; saved: boolean; unchanged: boolean };
