/**
 * 246 — the boundary (rule 8). Staff edits to a place's facts are validated
 * here before any service is touched; Postgres checks the same rules again.
 */
import { z } from "zod";
import { INSIGHT_LIMITS } from "./vocabulary";

const instant = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), "That is not a date and time.")
  .refine((v) => Date.parse(v) <= Date.now() + 86_400_000, "That date is in the future.");

export const placeFactsSchema = z.object({
  /** null = the posting rules have not been checked. */
  linksAllowed: z.boolean().nullable(),
  memberCount: z.number().int("A member count is a whole number.").min(0, "A member count cannot be negative.").max(1_000_000_000).nullable(),
  lastActivityAt: instant.nullable(),
  lastVerifiedAt: instant.nullable(),
  activityNote: z
    .string()
    .trim()
    .max(INSIGHT_LIMITS.noteMax, `A note is at most ${INSIGHT_LIMITS.noteMax} characters.`)
    .nullable()
    .transform((v) => (v ? v : null)),
  topics: z
    .array(z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,59}$/, "That is not a topic."))
    .max(INSIGHT_LIMITS.maxTopics, `A place has at most ${INSIGHT_LIMITS.maxTopics} topics.`),
  reason: z
    .string()
    .trim()
    .min(INSIGHT_LIMITS.reasonMin, "Say why these facts changed. It is recorded in the audit log.")
    .max(INSIGHT_LIMITS.reasonMax, `A reason is at most ${INSIGHT_LIMITS.reasonMax} characters.`),
});

export type PlaceFactsBody = z.infer<typeof placeFactsSchema>;
