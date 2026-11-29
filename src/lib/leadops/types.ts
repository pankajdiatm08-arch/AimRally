/**
 * ═══════════════════════════════════════════════════════════════════════
 *  LEADOPS — SHARED TYPES
 * ═══════════════════════════════════════════════════════════════════════
 *  Every identity- and contact-bearing shape in this module is explicit.
 *  ⚠️  NO `any` ANYWHERE UNDER src/lib/leadops. Rule 5 names auth,
 *      identity, verification and payment code; a module whose whole job
 *      is other people's contact details is squarely inside that.
 *      A connector talking to a third-party API is the one place a
 *      careless `as any` is tempting, so every response is narrowed
 *      through the readers in `./external.ts` instead.
 * ═══════════════════════════════════════════════════════════════════════
 */

/**
 * Who a run is looking for.
 *
 * `recruiter` covers HR and hiring — the persona an institution or a
 * company presents when it wants a teacher, as distinct from `institution`
 * which is the organisation itself opening an account.
 */
export const LEAD_PERSONAS = [
  "recruiter",
  "learner",
  "mentor",
  "institution",
  "publisher",
  "unknown",
] as const;
export type LeadPersona = (typeof LEAD_PERSONAS)[number];

/** The persona choices a human is offered, in the order they are shown. */
export const TARGETABLE_PERSONAS: ReadonlyArray<{
  value: LeadPersona;
  label: string;
  hint: string;
}> = [
  { value: "recruiter", label: "HR or recruiter", hint: "Hiring a teacher or a coach" },
  { value: "learner", label: "Student or learner", hint: "Wants to be taught" },
  { value: "mentor", label: "Mentor or teacher", hint: "Offering to teach" },
  { value: "institution", label: "Institution", hint: "A school, college or coaching centre" },
];

/**
 * The platforms a connector exists for. Matches the CHECK constraint in
 * 215 exactly — and that is the point: this list cannot quietly grow to
 * include a source nobody authorised, because the database refuses a
 * value that is not here.
 */
export const LEAD_PLATFORMS = [
  "youtube",
  "reddit",
  "telegram",
  "whatsapp",
  "import",
  "webhook",
] as const;
export type LeadPlatform = (typeof LEAD_PLATFORMS)[number];

export const LEAD_CONNECTORS = [
  "youtube_comments",
  "reddit_search",
  "telegram_bot",
  "whatsapp_inbound",
  "authorized_export",
  "signed_webhook",
] as const;
export type LeadConnectorKind = (typeof LEAD_CONNECTORS)[number];

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT A SOURCE CAN ACTUALLY DO
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE CONSOLE OFFERED SOURCES IT WOULD THEN SILENTLY IGNORE.
 *
 *      "Search several platforms at once" listed every ENABLED source,
 *      including the four that cannot be searched. The worker does
 *      `if (!connector) continue`, so an operator could tick WhatsApp
 *      inbound, press the button, and get a run reporting `success` and
 *      zero leads having searched nothing at all. A control that accepts
 *      an input it will discard is the same defect family as a check that
 *      cannot fail. Reported by an external re-audit.
 *
 *      These three lists partition `LEAD_CONNECTORS`, and
 *      `registry.test.ts` asserts both that they partition it and that
 *      `search` is exactly the set `pullConnector()` can serve — because
 *      a classification that drifts from the registry recreates the bug
 *      in the other direction.
 *
 *  Kept here, in a module with no imports, rather than in `registry.ts`:
 *  that file instantiates the HTTP connectors, and a page that only needs
 *  to group three chips should not pull them in.
 * ═══════════════════════════════════════════════════════════════════════
 */

/** We call them. These, and only these, can be part of a search run. */
export const SEARCH_CONNECTORS = ["youtube_comments", "reddit_search"] as const;

/** They call us. A signed webhook or a bot message arrives on its own. */
export const LISTENING_CONNECTORS = [
  "telegram_bot",
  "whatsapp_inbound",
  "signed_webhook",
] as const;

/** A human uploads a file, having asserted the export was authorised. */
export const IMPORT_CONNECTORS = ["authorized_export"] as const;

export type SourceCapability = "search" | "listening" | "import";

export function sourceCapability(kind: string): SourceCapability {
  if ((SEARCH_CONNECTORS as readonly string[]).includes(kind)) return "search";
  if ((IMPORT_CONNECTORS as readonly string[]).includes(kind)) return "import";
  // Default to `listening` rather than `search`: a connector added
  // without being classified must NOT become selectable for a run it
  // cannot serve. Fail closed (rule 7) — and `registry.test.ts` fails the
  // build for the unclassified kind anyway.
  return "listening";
}

export const LEAD_AUTH_MODES = [
  "public_api",
  "oauth",
  "webhook",
  "authorized_export",
] as const;
export type LeadAuthMode = (typeof LEAD_AUTH_MODES)[number];

export const CONTACT_KINDS = [
  "email",
  "phone",
  "whatsapp",
  "telegram",
  "profile",
  "website",
] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

/**
 * ⚠️  THERE IS NO "UNKNOWN" BASIS, AND THERE MUST NOT BE.
 *
 *     A contact route we cannot account for does not get stored — the
 *     CHECK on `lead_contacts.consent_basis` refuses it and the ingestion
 *     RPC drops it rather than defaulting. An "unknown" member here would
 *     be a legal value, which is exactly how a harvested phone number
 *     gets laundered into a consented one.
 */
export const CONSENT_BASES = [
  "public_profile",
  "they_messaged_us",
  "authorised_export",
  "they_told_us",
] as const;
export type ConsentBasis = (typeof CONSENT_BASES)[number];

export const LEAD_STAGES = [
  "new",
  "researching",
  "contactable",
  "contacted",
  "qualified",
  "nurture",
  "converted",
  "lost",
  "suppressed",
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const OUTREACH_CHANNELS = [
  "call",
  "email",
  "sms",
  "whatsapp",
  "telegram",
  "in_app",
  "other",
] as const;
export type OutreachChannel = (typeof OUTREACH_CHANNELS)[number];

export const OUTREACH_OUTCOMES = [
  "attempted",
  "no_answer",
  "connected",
  "interested",
  "callback",
  "not_interested",
  "converted",
  "wrong_contact",
  "do_not_contact",
] as const;
export type OutreachOutcome = (typeof OUTREACH_OUTCOMES)[number];

/** A contact route, and why we are allowed to hold it. */
export type ContactPoint = {
  kind: ContactKind;
  value: string;
  /**
   * Required, not optional. A connector that cannot say where a route
   * came from must omit the route, not the basis — the field being
   * mandatory here is what makes that a compile error rather than a
   * silent drop at the database.
   */
  consentBasis: ConsentBasis;
  sourceUrl?: string;
};

export type LeadInterest = {
  domain: string;
  confidence: number;
  evidence: string[];
};

/** One observation, normalised out of whatever the connector returned. */
export type RawSignal = {
  /** The platform's own id for this post/comment/message. */
  externalId: string;
  platform: LeadPlatform;
  /** Stable public account identifier on that platform. */
  accountId: string;
  displayName?: string;
  handle?: string;
  profileUrl?: string;
  observedAt: string;
  text: string;
  url?: string;
  contacts?: ContactPoint[];
  metadata?: Record<string, string | number | boolean | null>;
};

export type LeadSourceConfig = {
  id: string;
  platform: LeadPlatform;
  connector: LeadConnectorKind;
  authMode: LeadAuthMode;
  label: string;
  personaHint: LeadPersona;
  enabled: boolean;
  config: Record<string, unknown>;
  secretRef: string | null;
  cursorToken: string | null;
};

/**
 * A connector pulls; it never scores, never writes and never decides
 * whether a contact route may be kept. Keeping it that narrow is why
 * adding a platform cannot accidentally widen what the module retains.
 */
export interface LeadConnector {
  readonly kind: LeadConnectorKind;
  readonly platform: LeadPlatform;
  pull(
    source: LeadSourceConfig,
    cursor: string | null
  ): Promise<{ signals: RawSignal[]; nextCursor: string | null }>;
}

// ── Scoring ───────────────────────────────────────────────────────────

export type ScoreFeatures = {
  /** Days since the observation. Fractional is fine. */
  recencyDays: number;
  /** 0..1 — did they say what they want, in words? */
  explicitIntent: number;
  /** 0..1 — have they come back? */
  repeatActivity: number;
  /** 0..1 — does the topic match something we teach? */
  domainMatch: number;
  /** 0..1 — can we reach them on a route they gave or made public? */
  contactRoute: number;
  /** 0..1 — how much do we trust the source? */
  sourceConfidence: number;
  /** 0..1 — have they responded well to us before? */
  priorEngagement: number;
  /**
   * 1 when they wrote in a language the source's classes are TAUGHT in, 0
   * when not, null/absent when the source declares none (243 · S3 #98).
   * About the text and the class, never a trait inferred about the person.
   */
  languageFit?: number | null;
  /** Overrides everything. */
  suppressed: boolean;
};

export type ScoreComponent = {
  key: keyof ScoreFeatures | "suppressed";
  label: string;
  /** The 0..1 input. */
  value: number;
  /** The maximum this component can contribute. */
  weight: number;
  /** What it actually contributed, rounded. */
  contribution: number;
  /** Plain-English reason, shown in the console. */
  detail: string;
};

export type LeadScore = {
  score: number;
  band: "low" | "medium" | "high";
  modelVersion: string;
  components: ScoreComponent[];
};
