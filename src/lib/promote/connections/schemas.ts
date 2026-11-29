/**
 * 237 — every body the connection routes accept, validated before a service
 * is touched (rule 8). The database re-checks all of it.
 *
 * ⚠️  THE CREDENTIAL IS VALIDATED FOR SHAPE AND NOTHING ELSE HERE, and the
 *     messages never echo it: a Zod issue message is returned to the browser
 *     and a value inside one would be a credential in a response body.
 */
import { z } from "zod";
import {
  CONNECTION_LIMITS,
  CONNECTION_PLATFORMS,
  CREDENTIAL_SHAPE,
  TELEGRAM_TARGET_PATTERN,
  TELEGRAM_TOKEN_PATTERN,
} from "./vocabulary";

const L = CONNECTION_LIMITS;

const label = z
  .string()
  .trim()
  .min(L.labelMin, `Give it a name of at least ${L.labelMin} characters.`)
  .max(L.labelMax, `Names are at most ${L.labelMax} characters.`)
  .refine((v) => !CREDENTIAL_SHAPE.test(v), "That looks like a token. Put the token in the token box, not in the name.");

/**
 * Connecting. `platform` is any listed platform so an unavailable one gets
 * its own honest refusal from the connector, not a generic validation error.
 * The credential and target shapes are checked per platform.
 */
export const connectSchema = z
  .object({
    platform: z.enum(CONNECTION_PLATFORMS),
    label,
    target: z.string().trim().min(1, "Say which channel.").max(200, "That channel name is too long."),
    credential: z.string().trim().min(1, "Paste the token.").max(L.credentialMax, "That token is too long."),
  })
  .superRefine((value, ctx) => {
    if (value.platform !== "telegram") return;
    if (!TELEGRAM_TARGET_PATTERN.test(value.target)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["target"],
        message: "Use the channel's @name, or the numeric id of a private channel (it starts -100).",
      });
    }
    if (!TELEGRAM_TOKEN_PATTERN.test(value.credential)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["credential"],
        message: "That is not a bot token. It is a number, a colon, then a long code - copy the whole line.",
      });
    }
  });

export const shareSchema = z.object({
  campaignId: z.string().uuid("That is not a pool."),
  idempotencyKey: z.string().uuid("Reload the page and try again."),
});

export const connectionIdSchema = z.string().uuid("That is not a connection.");

export const boardQuerySchema = z.object({
  campaignId: z.string().uuid().optional(),
});

/** Staff editing the copy. Every value is data shown to people; every post needs {{url}}. */
export const adminPlatformCopySchema = z.object({
  label: z.string().trim().min(2).max(L.copyLabelMax),
  description: z.string().trim().min(2).max(L.copyDescriptionMax),
  credentialLabel: z.string().trim().min(2).max(L.copyLabelMax),
  targetLabel: z.string().trim().min(2).max(L.copyLabelMax),
  helpText: z.string().max(L.copyHelpMax).default(""),
  shareTemplates: z
    .record(
      z.string().regex(/^[a-z]{2}$/, "Languages are two-letter codes."),
      z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .refine((t) => /\{\{\s*url\s*\}\}/.test(t), "Every post version needs {{url}}."),
    )
    .refine((v) => Object.keys(v).length <= 12, "At most 12 post versions."),
  reason: z.string().trim().min(L.reasonMin, "A reason is required and is recorded in the audit log.").max(L.reasonMax),
});
