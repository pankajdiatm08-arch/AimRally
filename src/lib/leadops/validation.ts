/**
 * ═══════════════════════════════════════════════════════════════════════
 *  BOUNDARY VALIDATION (RULE 8)
 * ═══════════════════════════════════════════════════════════════════════
 *  Nothing reaches a LeadOps service or RPC without passing through one
 *  of these. They live beside the module rather than in the shared
 *  `lib/api/validation.ts` because the enums are generated from the same
 *  constants the connectors and the database use — three copies of
 *  "which platforms exist" is how one of them goes stale.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { z } from "zod";
import {
  CONSENT_BASES,
  CONTACT_KINDS,
  LEAD_AUTH_MODES,
  LEAD_CONNECTORS,
  LEAD_PERSONAS,
  LEAD_PLATFORMS,
  LEAD_STAGES,
  OUTREACH_CHANNELS,
  OUTREACH_OUTCOMES,
} from "./types";

const persona = z.enum(LEAD_PERSONAS);
const platform = z.enum(LEAD_PLATFORMS);

/**
 * A reason, in a human's words.
 *
 * Ten characters minimum, matching `setScopesSchema` and the refund
 * override — long enough that "ok" and "." do not pass, short enough
 * that somebody in a hurry is not blocked from recording the truth.
 */
const reason = z.string().trim().min(10).max(2000);

// ── Sources ───────────────────────────────────────────────────────────

/**
 * ⚠️  A YOUTUBE SOURCE NAMES EXACTLY ONE VIDEO.
 *
 *     `lead_sources` holds a single `cursor_token`, and a YouTube page
 *     token belongs to the one video that produced it. A source naming
 *     three videos therefore replays one video's token against all three
 *     — so pagination was silently wrong for every video after the first.
 *     Reported by an external re-audit of the packaged build.
 *
 *     Refused here as well as by a trigger in migration 220 and by the
 *     connector itself, because this is the layer that can say WHY in
 *     words a person reads, on the field they typed it into.
 */
function oneYouTubeVideo(
  value: { connector: string; config: Record<string, unknown> },
  ctx: z.RefinementCtx
): void {
  if (value.connector !== "youtube_comments") return;

  const ids = Array.isArray(value.config.videoIds)
    ? value.config.videoIds.filter((v) => typeof v === "string" && v.trim() !== "")
    : [];
  const single = typeof value.config.videoId === "string" ? value.config.videoId.trim() : "";

  if (single && ids.length === 0) return;
  if (!single && ids.length === 1) return;

  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: ["config"],
    message:
      ids.length > 1
        ? `A YouTube source may name only one video, and this one names ${ids.length}. ` +
          "A page token belongs to one video and a source holds one cursor, so the " +
          "others would be paged with the wrong token. Create one source per video."
        : "A YouTube source needs exactly one video id, as `videoId`.",
  });
}

export const upsertSourceSchema = z
  .object({
    sourceId: z.string().uuid().nullish(),
    platform,
    connector: z.enum(LEAD_CONNECTORS),
    authMode: z.enum(LEAD_AUTH_MODES),
    label: z.string().trim().min(3).max(120),
    personaHint: persona.default("unknown"),
    /**
     * ⚠️  TWENTY CHARACTERS, NOT TEN. This is the field that has to say
     *     what makes reading this source lawful, and "we have an API key"
     *     is 21 characters of nothing. A longer floor will not make
     *     somebody thoughtful, but it does stop the field being filled
     *     with "ok" and then cited later as a record of diligence.
     */
    authorisationNote: z.string().trim().min(20).max(2000),
    config: z.record(z.unknown()).default({}),
    /**
     * A KEY NAME, never a secret. The regex refuses anything that looks
     * like a token — if somebody pastes the value instead of the name,
     * this is the last place to catch it before it is written to a column
     * a console renders.
     */
    secretRef: z
      .string()
      .trim()
      .regex(/^[A-Z][A-Z0-9_]{2,63}$/, "Use the NAME of a secret, not the secret itself")
      .nullish(),
    retentionDays: z.number().int().min(7).max(730).default(180),
    enabled: z.boolean().default(false),
    reason,
  })
  .superRefine(oneYouTubeVideo);

export const setSourceEnabledSchema = z.object({
  sourceId: z.string().uuid(),
  enabled: z.boolean(),
  reason,
});

// ── Runs ──────────────────────────────────────────────────────────────

export const startRunSchema = z.object({
  /**
   * PLURAL, and capped. Twelve matches the CHECK on
   * `lead_ingestion_runs.source_ids`; a cap exists because each source
   * is an outbound call to somebody else's API and an unbounded
   * selection is a way to get our integration blocked.
   */
  sourceIds: z.array(z.string().uuid()).min(1).max(12),
  targetPersona: persona,
  reason,
});

// ── Board ─────────────────────────────────────────────────────────────

export const leadBoardQuerySchema = z.object({
  stage: z.enum(LEAD_STAGES).nullish(),
  persona: persona.nullish(),
  platforms: z.array(platform).max(6).nullish(),
  query: z.string().trim().max(120).nullish(),
  limit: z.number().int().min(1).max(200).default(50),
});

// ── Lead actions ──────────────────────────────────────────────────────

export const assignLeadSchema = z.object({
  leadId: z.string().uuid(),
  /** Null unassigns. A person is a profile id, never a free-text name. */
  ownerUserId: z.string().uuid().nullable(),
  reason,
});

export const suppressLeadSchema = z.object({
  leadId: z.string().uuid(),
  reason,
  source: z.enum([
    "said_so_on_a_call",
    "replied_stop",
    "wrote_to_us",
    "staff_judgement",
  ]),
});

export const logOutreachSchema = z
  .object({
    leadId: z.string().uuid(),
    channel: z.enum(OUTREACH_CHANNELS),
    direction: z.enum(["inbound", "outbound"]).default("outbound"),
    outcome: z.enum(OUTREACH_OUTCOMES),
    startedAt: z.string().datetime().nullish(),
    endedAt: z.string().datetime().nullish(),
    notes: z.string().trim().max(4000).nullish(),
    nextActionAt: z.string().datetime().nullish(),
    recordingUrl: z.string().url().max(2000).nullish(),
    recordingConsentAt: z.string().datetime().nullish(),
  })
  /**
   * ⚠️  THE RECORDING RULE, AT THE BOUNDARY AS WELL AS IN THE DATABASE.
   *
   *     215 enforces it with a CHECK and the RPC raises
   *     RECORDING_CONSENT_REQUIRED. This copy exists so the refusal is a
   *     422 naming the FIELD, which is what a form can highlight — a
   *     constraint violation arrives as a 500 with an index name in it.
   *     Three layers for one rule is right when the rule is "do not keep
   *     a recording of somebody who did not agree to be recorded".
   */
  .refine((v) => !v.recordingUrl || Boolean(v.recordingConsentAt), {
    message: "A recording needs the moment consent was captured",
    path: ["recordingConsentAt"],
  });

// ── Inbound webhooks ──────────────────────────────────────────────────

/**
 * The shape a future authorised integration maps itself onto.
 *
 * ⚠️  `consentBasis` IS REQUIRED ON EVERY CONTACT ROUTE. A signed
 *     webhook proves WHO sent the payload, not that the payload is
 *     honest — so a route with no stated basis is refused here, dropped
 *     by the ingestion RPC, and refused again by the CHECK.
 */
export const signedWebhookRowSchema = z.object({
  externalId: z.string().trim().min(1).max(200),
  accountId: z.string().trim().min(1).max(200).optional(),
  displayName: z.string().trim().max(200).optional(),
  handle: z.string().trim().max(200).optional(),
  profileUrl: z.string().url().max(2000).optional(),
  observedAt: z.string().datetime().optional(),
  text: z.string().trim().min(1).max(8000),
  url: z.string().url().max(2000).optional(),
  contacts: z
    .array(
      z.object({
        kind: z.enum(CONTACT_KINDS),
        value: z.string().trim().min(3).max(320),
        consentBasis: z.enum(CONSENT_BASES),
        sourceUrl: z.string().url().max(2000).optional(),
      })
    )
    .max(10)
    .default([]),
  metadata: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
});

export const signedWebhookPayloadSchema = z.union([
  signedWebhookRowSchema,
  z.array(signedWebhookRowSchema).max(500),
]);

export const importRowSchema = z.object({
  externalId: z.string().trim().min(1).max(200),
  name: z.string().trim().max(200).optional(),
  handle: z.string().trim().max(200).optional(),
  profileUrl: z.string().url().max(2000).optional(),
  observedAt: z.string().datetime(),
  text: z.string().trim().min(1).max(8000),
  email: z.string().trim().email().max(320).optional(),
  phone: z.string().trim().min(6).max(32).optional(),
  website: z.string().url().max(2000).optional(),
});

export const importPayloadSchema = z.object({
  sourceId: z.string().uuid(),
  targetPersona: z.enum(LEAD_PERSONAS).default("unknown"),
  /**
   * ⚠️  AN EXPLICIT ACKNOWLEDGEMENT, NOT A CHECKBOX WE DEFAULT TO TRUE.
   *
   *     `z.literal(true)` means the request is refused unless the caller
   *     positively asserts it. An import is the one path where a human
   *     hands us contact details for people who never interacted with
   *     us at all, so somebody has to say, in the request, that the
   *     export was authorised. The same pattern 011 uses for a
   *     serving-government verification acknowledgement.
   */
  exportWasAuthorised: z.literal(true),
  reason,
  rows: z.array(importRowSchema).min(1).max(1000),
});
