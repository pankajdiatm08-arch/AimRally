/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — CAMPAIGN DEMAND SIGNALS: THE SHARED VOCABULARY
 * ═══════════════════════════════════════════════════════════════════════
 *  A demand signal is a PUBLIC POST by a potential learner on another
 *  platform, written in any language, that asks for what a pool offers. It
 *  is matched to that pool and shown to the pool's organiser, who opens the
 *  original and decides what to do there. The platform never contacts
 *  anybody and never holds anything that identifies the person who wrote it.
 *
 *  Pure constants, importable by client and server code alike. The SQL in
 *  migration 235 repeats several of these lists in CHECK constraints; the
 *  mock RPC and the unit tests import them from here, and the pglite test
 *  asserts that both agree.
 */

export const DEMAND_SIGNALS_FLAG = "enableCampaignDemandSignals";

/** Where a post was written. `web` is any other public site. */
export const DEMAND_PLATFORMS = [
  "reddit",
  "facebook",
  "telegram",
  "whatsapp",
  "x",
  "youtube",
  "instagram",
  "quora",
  "linkedin",
  "web",
] as const;
export type DemandPlatform = (typeof DEMAND_PLATFORMS)[number];

export const PLATFORM_LABELS: Record<DemandPlatform, string> = {
  reddit: "Reddit",
  facebook: "Facebook",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  x: "X",
  youtube: "YouTube",
  instagram: "Instagram",
  quora: "Quora",
  linkedin: "LinkedIn",
  web: "Website",
};

/**
 * WhatsApp messages have no public address at all, so a WhatsApp signal is
 * the one kind that is stored WITHOUT a link. It is labelled as shared from
 * a private group, never given a made-up "original".
 */
export const LINKLESS_PLATFORMS: readonly DemandPlatform[] = ["whatsapp"];

/** What the organiser has done about a signal. `new` until they act. */
export const SIGNAL_STATUSES = ["new", "contacted", "joined", "dismissed"] as const;
export type SignalStatus = (typeof SIGNAL_STATUSES)[number];

export const STATUS_LABELS: Record<SignalStatus, string> = {
  new: "New",
  contacted: "Contacted",
  joined: "Joined",
  dismissed: "Dismissed",
};

/** The three buttons on a card. `new` is the starting state, not an action. */
export const STATUS_ACTIONS: readonly Exclude<SignalStatus, "new">[] = ["contacted", "joined", "dismissed"];

export const STATUS_ACTION_LABELS: Record<Exclude<SignalStatus, "new">, string> = {
  contacted: "Contacted",
  joined: "Joined",
  dismissed: "Dismiss",
};

/** Whether the original post is still there, as reported by a person. The platform never checks. */
export const SOURCE_STATUSES = ["unverified", "removed"] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

/** How a signal arrived. Shown on every card, so an import is never passed off as a live find. */
export const ENTRY_METHODS = ["manual", "import", "connector"] as const;
export type EntryMethod = (typeof ENTRY_METHODS)[number];

export const ENTRY_METHOD_LABELS: Record<EntryMethod, string> = {
  manual: "Added by hand",
  import: "Imported",
  connector: "From a connected source",
};

/** What the post's writer is doing. */
export const INTENTS = ["seeking", "offering", "unclear"] as const;
export type Intent = (typeof INTENTS)[number];

export const INTENT_LABELS: Record<Intent, string> = {
  seeking: "Asking to learn",
  offering: "Offering to teach",
  unclear: "Intent unclear",
};

/**
 * Languages the detector can name. BCP 47 tags: `hi-Latn` is Hindi written
 * in Latin letters (Hinglish), `und` is "could not tell".
 */
export const DETECTED_LANGUAGES = [
  "hi",
  "hi-Latn",
  "mr",
  "bn",
  "ta",
  "te",
  "gu",
  "pa",
  "kn",
  "ml",
  "or",
  "ur",
  "en",
  "und",
] as const;
export type DetectedLanguage = (typeof DETECTED_LANGUAGES)[number];

export const LANGUAGE_LABELS: Record<DetectedLanguage, string> = {
  hi: "Hindi",
  "hi-Latn": "Hinglish",
  mr: "Marathi",
  bn: "Bengali",
  ta: "Tamil",
  te: "Telugu",
  gu: "Gujarati",
  pa: "Punjabi",
  kn: "Kannada",
  ml: "Malayalam",
  or: "Odia",
  ur: "Urdu",
  en: "English",
  und: "Language uncertain",
};

/** ISO 15924 script codes, plus `none` for text with no letters at all. */
export const SCRIPTS = [
  "Deva",
  "Beng",
  "Taml",
  "Telu",
  "Gujr",
  "Guru",
  "Knda",
  "Mlym",
  "Orya",
  "Arab",
  "Latn",
  "none",
] as const;
export type ScriptCode = (typeof SCRIPTS)[number];

/** Two-letter codes a person may ask to be TAUGHT in — separate from the post's own language. */
export const TEACHING_LANGUAGES = ["hi", "en", "bn", "ta", "te", "mr", "ur", "gu", "pa", "kn", "ml", "or"] as const;
export type TeachingLanguage = (typeof TEACHING_LANGUAGES)[number];

export const TEACHING_LANGUAGE_LABELS: Record<TeachingLanguage, string> = {
  hi: "Hindi",
  en: "English",
  bn: "Bengali",
  ta: "Tamil",
  te: "Telugu",
  mr: "Marathi",
  ur: "Urdu",
  gu: "Gujarati",
  pa: "Punjabi",
  kn: "Kannada",
  ml: "Malayalam",
  or: "Odia",
};

/** How strong a match is. The number is shown too; the band is what the eye reads first. */
export type ScoreBand = "strong" | "good" | "weak";

export const BAND_LABELS: Record<ScoreBand, string> = {
  strong: "Strong match",
  good: "Good match",
  weak: "Weak match",
};

export function bandOf(score: number): ScoreBand {
  if (score >= 65) return "strong";
  if (score >= 40) return "good";
  return "weak";
}

export const DEMAND_LIMITS = {
  /** The stored excerpt. Longer posts are cut at a word boundary. */
  excerptMax: 500,
  excerptMin: 8,
  /** What a person may paste before it is cut down — generous, the cut happens after contact details are removed. */
  rawTextMax: 5000,
  urlMax: 500,
  matchedTermsMax: 20,
  /** Retention, from the day a signal is stored (DPDP: keep it no longer than it is useful). */
  retentionDays: 90,
  /** Rows in one staff import. */
  importMaxRows: 200,
  /** Bytes of CSV or JSON in one staff import. */
  importMaxBytes: 200_000,
  /** Posts one connector run may bring in. */
  connectorMaxPosts: 100,
  /** Signals one person may add by hand in a day, across every pool. */
  manualPerDay: 100,
  reasonMin: 3,
  reasonMax: 300,
} as const;

export function platformLabel(platform: string): string {
  return (PLATFORM_LABELS as Record<string, string>)[platform] ?? "Website";
}

export function languageLabel(code: string): string {
  return (LANGUAGE_LABELS as Record<string, string>)[code] ?? code;
}

export function isDemandPlatform(value: unknown): value is DemandPlatform {
  return typeof value === "string" && (DEMAND_PLATFORMS as readonly string[]).includes(value);
}

export function isSignalStatus(value: unknown): value is SignalStatus {
  return typeof value === "string" && (SIGNAL_STATUSES as readonly string[]).includes(value);
}
