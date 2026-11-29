/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — PROMOTE. EVERY BODY IS VALIDATED HERE BEFORE IT REACHES A SERVICE.
 * ═══════════════════════════════════════════════════════════════════════
 *  Rule 8. Kept in the feature's own module rather than appended to
 *  `src/lib/api/validation.ts`, so adding Promote edits no shared file.
 *
 *  The database re-checks every one of these (CHECK constraints plus the
 *  RPC bodies in 228). This layer exists so a person is told WHAT is wrong
 *  in a sentence, before a round trip, instead of a generic refusal.
 */
import { z } from "zod";
import {
  ADMIN_STATE_FILTERS,
  JOIN_MODES,
  PROGRESS_STATUSES,
  PROMOTE_LANGUAGE_CODES,
  PROMOTE_LIMITS,
  PROMOTION_KINDS,
} from "./vocabulary";
import { CHANNEL_REF_PATTERN, channelUrlProblem } from "./urls";
import { placeholdersIn, unknownPlaceholders } from "./templates";

const L = PROMOTE_LIMITS;

const unique = <T>(values: T[]): T[] => [...new Set(values)];

/** An https address, trimmed, refusing shorteners — the same rule the mock and 228 apply. */
export const channelUrlSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const problem = channelUrlProblem(value);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem.message });
  });

export const languageCodeSchema = z.enum(PROMOTE_LANGUAGE_CODES, {
  errorMap: () => ({ message: "Choose a language from the list." }),
});

/** A track key. Existence is checked by the database; shape is checked here. */
export const verticalKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,40}$/, "That is not a track.");

const languagesSchema = z
  .array(languageCodeSchema)
  .max(L.maxLanguages, `At most ${L.maxLanguages} languages.`)
  .transform(unique);

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} is at most ${max} characters.`)
    .nullish()
    .transform((value) => (value ? value : null));

export const campaignIdSchema = z.string().uuid("That is not a pool.");

export const boardQuerySchema = z.object({
  all: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .transform((value) => value === "1" || value === "true"),
});

export const setLanguageSchema = z.object({ language: languageCodeSchema });

export const setStatusSchema = z.object({
  channelRef: z
    .string()
    .trim()
    .toLowerCase()
    .regex(CHANNEL_REF_PATTERN, "That is not a place on this list."),
  status: z.enum(PROGRESS_STATUSES),
});

export const addMyChannelSchema = z.object({
  label: z
    .string()
    .trim()
    .min(L.labelMin, `Give it a name of at least ${L.labelMin} characters.`)
    .max(L.labelMax, `Names are at most ${L.labelMax} characters.`),
  url: channelUrlSchema,
  kind: z.enum(PROMOTION_KINDS),
  verticalTags: z.array(verticalKeySchema).max(L.maxTags).default([]).transform(unique),
  languages: languagesSchema.default([]),
});

export const suggestChannelSchema = z.object({
  name: z
    .string()
    .trim()
    .min(L.nameMin, `Give the place a name of at least ${L.nameMin} characters.`)
    .max(L.nameMax, `Names are at most ${L.nameMax} characters.`),
  kind: z.enum(PROMOTION_KINDS),
  url: channelUrlSchema,
  verticalTags: z
    .array(verticalKeySchema)
    .min(1, "Choose at least one track.")
    .max(L.maxTags)
    .transform(unique),
  languages: languagesSchema.default([]),
  joinMode: z.enum(JOIN_MODES).default("open"),
  note: optionalText(L.suggestionNoteMax, "A note"),
});

export const visitSchema = z.object({
  campaignId: campaignIdSchema,
  src: z.string().trim().toLowerCase().regex(CHANNEL_REF_PATTERN),
});

/** One post version. Every version must carry the tracked link. */
export const templateTextSchema = z
  .string()
  .trim()
  .min(1, "A post version cannot be empty.")
  .max(L.templateMax, `A post version is at most ${L.templateMax} characters.`)
  .superRefine((text, ctx) => {
    const unknown = unknownPlaceholders(text);
    if (unknown.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unknown placeholder ${unknown.map((u) => `{{${u}}}`).join(", ")}. Use {{title}}, {{url}} or {{price}}.`,
      });
    }
    if (!placeholdersIn(text).includes("url")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Every post version needs {{url}}, or nobody can find the pool from it.",
      });
    }
  });

export const postTemplatesSchema = z
  .record(languageCodeSchema, templateTextSchema)
  .refine((value) => Object.keys(value).length <= L.maxTemplates, {
    message: `At most ${L.maxTemplates} post versions.`,
  })
  .transform((value) => {
    const out: Record<string, string> = {};
    for (const [code, text] of Object.entries(value)) {
      if (typeof text === "string") out[code] = text;
    }
    return out;
  });

export const adminChannelSchema = z.object({
  name: z
    .string()
    .trim()
    .min(L.nameMin, `Names are at least ${L.nameMin} characters.`)
    .max(L.nameMax, `Names are at most ${L.nameMax} characters.`),
  kind: z.enum(PROMOTION_KINDS),
  url: channelUrlSchema,
  verticalTags: z
    .array(verticalKeySchema)
    .min(1, "Tag at least one track.")
    .max(L.maxTags)
    .transform(unique),
  languages: languagesSchema.default([]),
  joinMode: z.enum(JOIN_MODES).default("open"),
  joinInstructions: optionalText(L.notesMax, "How to join"),
  postingNotes: optionalText(L.notesMax, "Posting rules"),
  postTemplates: postTemplatesSchema.default({}),
  isActive: z.boolean().default(true),
  sortWeight: z.number().int().min(0).max(L.sortWeightMax).default(100),
  reason: optionalText(L.reasonMax, "A reason"),
});

export const adminReviewSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    reason: optionalText(L.reasonMax, "A reason"),
  })
  .refine((value) => value.decision === "approve" || (value.reason ?? "").length >= L.reasonMin, {
    message: "Say why this place is not being listed.",
    path: ["reason"],
  });

export const adminActiveSchema = z.object({
  active: z.boolean(),
  reason: z
    .string()
    .trim()
    .min(L.reasonMin, "A reason is required and is recorded in the audit log.")
    .max(L.reasonMax),
});

export const adminFiltersSchema = z.object({
  kind: z.enum(PROMOTION_KINDS).optional(),
  vertical: verticalKeySchema.optional(),
  language: languageCodeSchema.optional(),
  state: z.enum(ADMIN_STATE_FILTERS).optional(),
});

export const channelIdSchema = z.string().uuid("That is not a channel.");
