/**
 * 235 — every request body this feature accepts, validated at the boundary
 * (rule 8) before anything reaches the pipeline or the database.
 */
import { z } from "zod";
import { DEMAND_LIMITS, DEMAND_PLATFORMS, SIGNAL_STATUSES, SOURCE_STATUSES } from "./vocabulary";
import { CONCEPT_KINDS, LEXICON_KINDS, VOCAB_LANGUAGES } from "./vocabularyModel";

export const campaignIdSchema = z.string().uuid("That is not a pool.");
export const signalIdSchema = z.string().uuid("That is not a signal.");

const dateish = z
  .string()
  .trim()
  .max(40)
  .refine((v) => !Number.isNaN(Date.parse(v)), "That date could not be read.");

export const addSignalSchema = z.object({
  url: z.string().trim().max(DEMAND_LIMITS.urlMax + 200).optional().nullable(),
  platform: z.enum(DEMAND_PLATFORMS).optional().nullable(),
  text: z.string().trim().min(1, "Paste the words of the post.").max(DEMAND_LIMITS.rawTextMax, "That is longer than a post."),
  postedAt: dateish.optional().nullable(),
});

export const updateSignalSchema = z
  .object({
    status: z.enum(SIGNAL_STATUSES).optional(),
    sourceStatus: z.enum(SOURCE_STATUSES).optional(),
    reason: z.string().trim().max(DEMAND_LIMITS.reasonMax).optional().nullable(),
  })
  .refine((v) => (v.status === undefined) !== (v.sourceStatus === undefined), "Change either the status or the original's state.");

export const connectorRunSchema = z.object({
  provider: z.string().regex(/^[a-z0-9_]{2,40}$/, "Choose a source."),
  /** Used for this one call and never stored. */
  credentials: z.record(z.string().regex(/^[a-z_]{1,40}$/), z.string().max(500)).refine((r) => Object.keys(r).length <= 5),
  sources: z.array(z.string().trim().min(1).max(80)).min(1, "Name at least one source.").max(5),
  query: z.string().trim().max(200).default(""),
});

export const importSchema = z.object({
  campaignId: campaignIdSchema,
  format: z.enum(["csv", "json"]),
  content: z.string().min(1, "The file is empty.").max(DEMAND_LIMITS.importMaxBytes, "That file is too large."),
});

const reason = z.string().trim().min(DEMAND_LIMITS.reasonMin, "Say why the vocabulary is changing.").max(DEMAND_LIMITS.reasonMax);

export const vocabularyChangeSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("term"),
    id: z.string().uuid().nullable().default(null),
    conceptKey: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
    term: z.string().trim().min(1).max(80),
    languageCode: z.enum(VOCAB_LANGUAGES),
    active: z.boolean().default(true),
    reason,
  }),
  z.object({
    type: z.literal("lexicon"),
    id: z.string().uuid().nullable().default(null),
    kind: z.enum(LEXICON_KINDS),
    term: z.string().trim().min(1).max(80),
    value: z.string().trim().regex(/^[a-z0-9_-]{1,60}$/).nullable().default(null),
    weight: z.number().min(0).max(5).default(1),
    languageCode: z.enum(VOCAB_LANGUAGES),
    active: z.boolean().default(true),
    reason,
  }),
  z.object({
    type: z.literal("concept"),
    key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
    label: z.string().trim().min(2).max(80),
    kind: z.enum(CONCEPT_KINDS),
    families: z.array(z.string().regex(/^[a-z0-9_]{1,60}$/)).max(12).default([]),
    implies: z.array(z.string().regex(/^[a-z0-9_]{1,60}$/)).max(12).default([]),
    verticals: z.array(z.string().regex(/^[a-z0-9_]{1,60}$/)).max(12).default([]),
    active: z.boolean().default(true),
    reason,
  }),
]);

export const adminFiltersSchema = z.object({
  campaignId: campaignIdSchema.optional(),
  platform: z.enum(DEMAND_PLATFORMS).optional(),
  language: z.string().regex(/^[a-z]{2}(-Latn)?$|^und$/).optional(),
  status: z.enum(SIGNAL_STATUSES).optional(),
});
