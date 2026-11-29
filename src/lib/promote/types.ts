/**
 * 228 — Promote. The camelCase domain types the repository maps rows into.
 *
 * Kept beside the feature rather than added to `src/lib/db/types.ts`, so
 * this feature adds files and edits none of the shared ones. Client-safe:
 * types only.
 */
import type {
  ChannelState,
  JoinMode,
  LanguageMatch,
  LanguageSource,
  ProgressStatus,
  PromotionKind,
  AdminStateFilter,
} from "./vocabulary";

/** Where one place stands for one pool. All null until the organiser acts. */
export type ProgressFields = {
  status: ProgressStatus | null;
  discoveredAt: string | null;
  requestedAt: string | null;
  joinedAt: string | null;
  postedAt: string | null;
  declinedAt: string | null;
  /** Visits that arrived through this place's link. */
  visits: number;
  /** People who joined after arriving through it. */
  joins: number;
};

export type BoardChannel = ProgressFields & {
  id: string;
  /** `ch_<id>` — what goes into `?src=`. */
  ref: string;
  name: string;
  kind: PromotionKind;
  url: string;
  verticalTags: string[];
  languages: string[];
  joinMode: JoinMode;
  joinInstructions: string | null;
  postingNotes: string | null;
  postTemplates: Record<string, string>;
  sortWeight: number;
  /** Still active and approved. False only for a place kept because of past progress. */
  available: boolean;
  /** Passes the track + language rule right now. */
  matched: boolean;
  languageMatch: LanguageMatch;
};

export type BoardMyChannel = ProgressFields & {
  id: string;
  /** `my_<id>`. */
  ref: string;
  label: string;
  url: string;
  kind: PromotionKind;
  verticalTags: string[];
  languages: string[];
  createdAt: string;
};

export type BoardSuggestion = {
  id: string;
  name: string;
  url: string;
  kind: PromotionKind;
  state: ChannelState;
  rejectedReason: string | null;
  createdAt: string;
};

export type PromoteBoard = {
  campaign: {
    id: string;
    title: string;
    verticalKey: string;
    perLearnerPaise: number;
    status: string;
  };
  /** The caller organises this pool. */
  canManage: boolean;
  /** Platform staff reading, not managing. */
  readOnly: boolean;
  role: "originator" | "partner" | "staff";
  language: string;
  languageSource: LanguageSource;
  allLanguages: boolean;
  channels: BoardChannel[];
  myChannels: BoardMyChannel[];
  suggestions: BoardSuggestion[];
  totals: { visits: number; joins: number };
};

export type ProgressUpdate = {
  ref: string;
  status: ProgressStatus;
  discoveredAt: string | null;
  requestedAt: string | null;
  joinedAt: string | null;
  postedAt: string | null;
  declinedAt: string | null;
  /** False when the call updated a row that already existed. */
  created: boolean;
};

export type AttributionRow = { ref: string; visits: number; visitors: number; joins: number };

export type CampaignAttribution = {
  campaignId: string;
  rows: AttributionRow[];
  visits: number;
  joins: number;
};

export type MyChannelInput = {
  label: string;
  url: string;
  kind: PromotionKind;
  verticalTags: string[];
  languages: string[];
};

export type SuggestionInput = {
  name: string;
  kind: PromotionKind;
  url: string;
  verticalTags: string[];
  languages: string[];
  joinMode: JoinMode;
  note: string | null;
};

export type VisitResult = { recorded: boolean; reason: string | null };

export type AdminChannel = {
  id: string;
  name: string;
  kind: PromotionKind;
  url: string;
  verticalTags: string[];
  languages: string[];
  joinMode: JoinMode;
  joinInstructions: string | null;
  postingNotes: string | null;
  postTemplates: Record<string, string>;
  suggestionNote: string | null;
  origin: "staff" | "suggestion";
  isActive: boolean;
  sortWeight: number;
  state: ChannelState;
  createdBy: string | null;
  createdByName: string | null;
  createdByUsername: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  rejectedAt: string | null;
  rejectedReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminChannelList = { channels: AdminChannel[]; pendingCount: number };

export type AdminChannelFilters = {
  kind?: PromotionKind | null;
  vertical?: string | null;
  language?: string | null;
  state?: AdminStateFilter | null;
};

export type AdminChannelInput = {
  name: string;
  kind: PromotionKind;
  url: string;
  verticalTags: string[];
  languages: string[];
  joinMode: JoinMode;
  joinInstructions: string | null;
  postingNotes: string | null;
  postTemplates: Record<string, string>;
  isActive: boolean;
  sortWeight: number;
};
