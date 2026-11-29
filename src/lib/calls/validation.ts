/**
 * Boundary validation for the in-app call API (rule 8). Every route parses
 * with one of these before it touches the service.
 *
 * ⚠️  THE SIGNAL SHAPES ARE CLOSED. An offer/answer is `{type, sdp}` and an
 *     ICE candidate is the four fields `RTCIceCandidate.toJSON()` produces —
 *     nothing else is accepted, so the signalling channel cannot be used to
 *     pass arbitrary data between two people (a phone number in a JSON blob,
 *     say). Postgres caps the size again (`call_signal_payload_size`).
 */
import { z } from "zod";
import { CLIENT_END_REASONS } from "./types";
import { MAX_SIGNAL_BYTES } from "./stateMachine";

export const callIdSchema = z.string().uuid();

export const startCallSchema = z.object({
  sessionId: z.string().uuid(),
  /** Optional for a learner (defaults to the class's partner); required for a partner. */
  calleeId: z.string().uuid().nullish(),
}).strict();

const sdpBody = z.string().min(1).max(15_000);

const icePayload = z.object({
  candidate: z.string().max(2_000),
  sdpMid: z.string().max(64).nullish(),
  sdpMLineIndex: z.number().int().min(0).max(64).nullish(),
  usernameFragment: z.string().max(256).nullish(),
}).strict();

export const signalSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("offer"), payload: z.object({ type: z.literal("offer"), sdp: sdpBody }).strict() }),
  z.object({ kind: z.literal("answer"), payload: z.object({ type: z.literal("answer"), sdp: sdpBody }).strict() }),
  z.object({ kind: z.literal("ice"), payload: icePayload }),
  z.object({ kind: z.literal("hangup"), payload: z.object({}).strict().default({}) }),
]).superRefine((value, ctx) => {
  if (JSON.stringify(value.payload).length > MAX_SIGNAL_BYTES) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["payload"], message: "That signal is too large." });
  }
});

export const respondSchema = z.object({
  action: z.enum(["accept", "decline"]),
  /** A per-tab id, so a second open tab can be told the call was answered elsewhere. */
  device: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
}).strict();

export const endSchema = z.object({
  reason: z.enum(CLIENT_END_REASONS).default("hangup"),
}).strict();

export const pollQuerySchema = z.object({
  since: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
});

export const targetsQuerySchema = z.object({
  sessionId: z.string().uuid(),
});

export const preferenceSchema = z.object({
  allowLearnerCalls: z.boolean(),
}).strict();
