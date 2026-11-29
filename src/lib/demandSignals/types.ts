/**
 * 235 — the camelCase shapes the repository hands to routes and components.
 * Nothing here carries the poster's identity: there is nothing to carry.
 */
import type {
  DemandPlatform, DetectedLanguage, EntryMethod, Intent, ScriptCode, SignalStatus, SourceStatus,
} from "./vocabulary";

export type SignalMatchedTerm = { term: string; concept: string; label: string; relation: "same" | "related" | "implied" };

export type DemandSignal = {
  id: string;
  campaignId: string;
  platform: DemandPlatform;
  sourceUrl: string | null;
  sourceHost: string | null;
  sourceExternalId: string | null;
  excerpt: string;
  language: DetectedLanguage;
  languageConfidence: "high" | "low";
  script: ScriptCode;
  requestedLanguage: string | null;
  intent: Intent;
  matchedTerms: SignalMatchedTerm[];
  score: number;
  /** The named parts of the score, the reasons, and what the language guess rested on. */
  scoreParts: Record<string, unknown>;
  optOut: boolean;
  postedAt: string | null;
  entryMethod: EntryMethod;
  connector: string | null;
  importId: string | null;
  status: SignalStatus;
  statusChangedAt: string | null;
  sourceStatus: SourceStatus;
  sourceStatusAt: string | null;
  seenCount: number;
  lastSeenAt: string;
  createdAt: string;
  expiresAt: string;
  addedByMe: boolean;
  /** Staff list only. */
  campaignTitle?: string | null;
};

export type SourceResult = { source: string; ok: boolean; fetched?: number; cursor?: string | null; error?: string | null };

export type DemandImport = {
  id: string;
  campaignId?: string;
  campaignTitle?: string;
  method: "import" | "connector";
  connector: string | null;
  status: "succeeded" | "partial" | "failed";
  received: number;
  added: number;
  duplicates: number;
  notRelevant: number;
  refused: number;
  sourceResults: SourceResult[];
  createdAt: string;
};

export type BandCalibration = { band: "strong" | "good" | "weak"; total: number; contacted: number; joined: number; dismissed: number };

export type DemandBoard = {
  campaign: {
    id: string;
    title: string;
    description: string | null;
    mentorOutline: string | null;
    verticalKey: string;
    status: string;
    hasPartner: boolean;
  };
  canManage: boolean;
  readOnly: boolean;
  role: "originator" | "partner" | "staff";
  signals: DemandSignal[];
  counts: { total: number; new: number; contacted: number; joined: number; dismissed: number };
  imports: DemandImport[];
  calibration: BandCalibration[];
  retentionDays: number;
};

export type DemandAdminList = {
  signals: DemandSignal[];
  pools: Array<{ id: string; title: string; verticalKey: string; status: string; signals: number }>;
  imports: DemandImport[];
  calibration: BandCalibration[];
  retentionDays: number;
};

export type VocabularyAdminList = {
  concepts: Array<{
    key: string; label: string; kind: string; families: string[]; implies: string[]; verticals: string[];
    active: boolean; updatedAt: string | null; updatedByName: string | null;
  }>;
  terms: Array<{ id: string; conceptKey: string; term: string; languageCode: string; active: boolean; updatedAt: string | null; updatedByName: string | null }>;
  lexicon: Array<{
    id: string; kind: string; term: string; value: string | null; weight: number; languageCode: string;
    active: boolean; updatedAt: string | null; updatedByName: string | null;
  }>;
};

export type ImportResult = {
  importId: string;
  status: "succeeded" | "partial" | "failed";
  received: number;
  added: number;
  duplicates: number;
  notRelevant: number;
  refused: number;
  sourceResults: SourceResult[];
};
