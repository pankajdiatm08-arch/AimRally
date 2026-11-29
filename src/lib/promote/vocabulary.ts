/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — PROMOTE. THE CLOSED VOCABULARIES, IN ONE PLACE.
 * ═══════════════════════════════════════════════════════════════════════
 *  Shared by the boundary (Zod), the mock driver and the UI, so the three
 *  cannot drift. Migration 228 carries the same lists as CHECK constraints;
 *  `vocabulary.test.ts` reads the migration and fails if they disagree.
 *
 *  ⚠️  CLIENT-SAFE. No server import may be added here — the organiser
 *      panel is a client component and imports this module directly.
 *
 *  ⚠️  ENGLISH LABELS ONLY. The interface is English (an owner decision), so
 *      language NAMES are English too. The post TEMPLATES an admin writes
 *      are data and may be in any language; that is the point of them.
 */

/** The flag. Ships `rollout='none'` with every audience explicitly off. */
export const PROMOTE_FLAG = "enablePromoteChannels";

export const PROMOTION_KINDS = [
  "reddit",
  "telegram",
  "whatsapp_community",
  "facebook_group",
  "discord",
  "youtube",
  "linkedin",
  "forum",
  "website",
  "other",
] as const;
export type PromotionKind = (typeof PROMOTION_KINDS)[number];

export const KIND_LABELS: Record<PromotionKind, string> = {
  reddit: "Reddit community",
  telegram: "Telegram group",
  whatsapp_community: "WhatsApp community",
  facebook_group: "Facebook group",
  discord: "Discord server",
  youtube: "YouTube channel",
  linkedin: "LinkedIn group",
  forum: "Forum",
  website: "Website",
  other: "Other public place",
};

export const JOIN_MODES = ["open", "request", "invite_only"] as const;
export type JoinMode = (typeof JOIN_MODES)[number];

export const JOIN_MODE_LABELS: Record<JoinMode, string> = {
  open: "Open to join",
  request: "Join by request",
  invite_only: "Invite only",
};

export const PROGRESS_STATUSES = ["discovered", "requested", "joined", "posted", "declined"] as const;
export type ProgressStatus = (typeof PROGRESS_STATUSES)[number];

/**
 * The four buttons. `discovered` is not one of them: it is recorded when the
 * organiser opens a place, and it never overwrites a later status.
 */
export const STATUS_ACTIONS: readonly ProgressStatus[] = ["requested", "joined", "posted", "declined"];

export const STATUS_LABELS: Record<ProgressStatus, string> = {
  discovered: "Opened",
  requested: "Requested",
  joined: "Joined",
  posted: "Posted",
  declined: "Declined",
};

/**
 * Languages a pool can be promoted in. ISO 639-1. The database accepts any
 * two-letter code; the boundary narrows to this list so every code shown on
 * a screen has a name.
 */
export const PROMOTE_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "Hindi" },
  { code: "bn", label: "Bengali" },
  { code: "mr", label: "Marathi" },
  { code: "ta", label: "Tamil" },
  { code: "te", label: "Telugu" },
  { code: "gu", label: "Gujarati" },
  { code: "kn", label: "Kannada" },
  { code: "ml", label: "Malayalam" },
  { code: "pa", label: "Punjabi" },
  { code: "or", label: "Odia" },
  { code: "ur", label: "Urdu" },
] as const;
export type PromoteLanguageCode = (typeof PROMOTE_LANGUAGES)[number]["code"];
export const PROMOTE_LANGUAGE_CODES = PROMOTE_LANGUAGES.map((l) => l.code) as [
  PromoteLanguageCode,
  ...PromoteLanguageCode[],
];

/** A readable name for a stored code. Never the raw code on a screen. */
export function promoteLanguageLabel(code: string): string {
  return PROMOTE_LANGUAGES.find((l) => l.code === code)?.label ?? code.toUpperCase();
}

/** "Any language" for an empty list — empty means the place takes every language. */
export function languagesText(codes: readonly string[]): string {
  return codes.length === 0 ? "Any language" : codes.map(promoteLanguageLabel).join(", ");
}

/**
 * The numbers. Each one is also written into migration 228; the vocabulary
 * test pins the pair together.
 */
export const PROMOTE_LIMITS = {
  nameMin: 3,
  nameMax: 120,
  labelMin: 2,
  labelMax: 120,
  urlMax: 500,
  notesMax: 1000,
  suggestionNoteMax: 500,
  reasonMin: 3,
  reasonMax: 300,
  maxTags: 12,
  maxLanguages: 12,
  maxTemplates: 12,
  templateMax: 2000,
  sortWeightMax: 1000,
  maxMyChannels: 50,
  suggestionsPerDay: 10,
  visitDedupeMinutes: 30,
  anonymousVisitsPerHour: 300,
  attributionWindowDays: 30,
} as const;

export type ChannelState = "pending" | "approved" | "rejected";
export type LanguageMatch = "exact" | "any" | "other";
export type LanguageSource = "chosen" | "class" | "profile" | "default";

export const ADMIN_STATE_FILTERS = ["all", "pending", "approved", "rejected", "active", "inactive"] as const;
export type AdminStateFilter = (typeof ADMIN_STATE_FILTERS)[number];
