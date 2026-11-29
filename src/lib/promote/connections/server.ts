/**
 * 237 — server-only glue for the connection routes: the gate, the refusal
 * copy, and the in-process limiter in front of credential checks.
 *
 * ⚠️  NO REFUSAL ECHOES INPUT. A credential can be in the request; nothing
 *     from the request is interpolated into a message here.
 */
import { NextResponse } from "next/server";
import { fail, failDisabled, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { SecretsError } from "@/lib/secrets";
import { PROMOTE_FLAG } from "@/lib/promote/vocabulary";
import { ConnectorError } from "./connector";
import { CONNECTION_LIMITS, PROMOTE_CONNECTIONS_FLAG } from "./vocabulary";

export type ConnectionsGate = { ok: true; userId: string } | { ok: false; response: NextResponse };

/** Signed out → 401 whatever the flags say. Either flag off → the shared "not available". */
export async function connectionsGate(): Promise<ConnectionsGate> {
  const identity = await getIdentity();
  if (!identity) return { ok: false, response: fail("UNAUTHENTICATED", "Sign in required.", 401) };
  const config = await getConfig();
  if (config.flags[PROMOTE_FLAG] !== true || config.flags[PROMOTE_CONNECTIONS_FLAG] !== true) {
    return { ok: false, response: failDisabled() };
  }
  return { ok: true, userId: identity.userId };
}

/** Disconnect only needs a signed-in owner: a switch must never trap a credential. */
export async function signedInGate(): Promise<ConnectionsGate> {
  const identity = await getIdentity();
  if (!identity) return { ok: false, response: fail("UNAUTHENTICATED", "Sign in required.", 401) };
  return { ok: true, userId: identity.userId };
}

const CONNECTOR_COPY: Record<ConnectorError["code"], { status: number; message: string }> = {
  PLATFORM_NOT_AVAILABLE: {
    status: 422,
    message: "That platform cannot be connected yet. You can still add it as a link under Your own channels.",
  },
  TOKEN_REJECTED: { status: 422, message: "The platform did not accept that token. Copy it again, the whole line." },
  CHANNEL_NOT_FOUND: {
    status: 422,
    message: "The platform could not find that channel for this account. Check the name, or add the account to the channel first.",
  },
  TARGET_NOT_A_CHANNEL: { status: 422, message: "That is a person, not a channel or group." },
  BOT_CANNOT_POST: {
    status: 422,
    message: "The account is in that channel but may not post there. Make it an administrator that may post messages.",
  },
  PLATFORM_RATE_LIMITED: { status: 429, message: "The platform asked us to slow down. Try again in a minute." },
  PLATFORM_UNREACHABLE: { status: 502, message: "The platform did not answer. Nothing was saved. Try again in a minute." },
  SEND_FAILED: { status: 502, message: "The platform did not take the post." },
  SHARE_TEXT_MISSING: { status: 409, message: "No post is written for this platform yet. Ask the team to add one." },
};

const SECRETS_COPY: Record<SecretsError["code"], { status: number; message: string }> = {
  SECRETS_UNAVAILABLE: { status: 503, message: "Connecting channels is not available on this server right now." },
  SECRET_NOT_FOUND: { status: 409, message: "This connection's token is no longer available. Disconnect it and connect again." },
  SECRET_KEY_MISMATCH: { status: 409, message: "This connection's token is no longer available. Disconnect it and connect again." },
  SECRET_STORE_FAILED: { status: 502, message: "The token could not be stored. Nothing was saved. Try again in a minute." },
};

function codeOf(error: unknown): string | null {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : null;
}

/** The sentence a person sees for each refusal this feature can produce. */
export function connectionsFail(error: unknown): NextResponse {
  if (error instanceof ConnectorError) {
    const copy = CONNECTOR_COPY[error.code];
    const res = fail(error.code, copy.message, copy.status);
    if (error.retryAfter) res.headers.set("Retry-After", String(error.retryAfter));
    return res;
  }
  if (error instanceof SecretsError) {
    const copy = SECRETS_COPY[error.code];
    return fail(error.code, copy.message, copy.status);
  }
  const code = codeOf(error);
  const raw = error instanceof Error ? error.message : "";
  switch (code) {
    case "FEATURE_DISABLED":
      return failDisabled();
    case "UNAUTHENTICATED":
      return fail(code, "Sign in required.", 401);
    case "RATE_LIMITED":
      return fail(
        code,
        raw.includes("one channel")
          ? `A channel takes at most ${CONNECTION_LIMITS.sharesPerConnectionPerHour} posts an hour from here. Try again later.`
          : `You can post at most ${CONNECTION_LIMITS.sharesPerOwnerPerHour} times an hour across your channels. Try again later.`,
        429,
      );
    case "CAPACITY_REACHED":
      return fail(code, `You can connect up to ${CONNECTION_LIMITS.maxConnections} channels. Disconnect one to add another.`, 409);
    case "CONFLICT":
      return fail(
        code,
        raw.includes("already connected") ? "That channel is already connected."
        : raw.includes("not connected") ? "That channel is not connected any more. Connect it again first."
        : raw.includes("pool is closed") ? "This pool is closed, so there is nothing to share."
        : "That conflicts with something already saved. Reload the page and try again.",
        409,
      );
    case "NOT_FOUND":
      return fail(code, "That connection is not one of yours, or it no longer exists.", 404);
    case "FORBIDDEN":
      return fail(code, "Only this pool's organiser can share it.", 403);
    case "VALIDATION_FAILED":
      return fail(code, "Check the details and try again.", 422);
    default:
      return failFromError(error);
  }
}

/** A share the platform (or the store) refused. The share is recorded as failed either way. */
export function shareFailure(code: string): NextResponse {
  if (code === "TOKEN_REJECTED") {
    return fail(
      code,
      "The platform no longer accepts this connection's token, so it has been cleared. Connect the channel again with a new token.",
      422,
    );
  }
  if (code === "CREDENTIAL_UNAVAILABLE") {
    return fail(code, SECRETS_COPY.SECRET_NOT_FOUND.message, 409);
  }
  const copy = (CONNECTOR_COPY as Record<string, { status: number; message: string } | undefined>)[code];
  return copy ? fail(code, copy.message, copy.status) : fail("SEND_FAILED", CONNECTOR_COPY.SEND_FAILED.message, 502);
}

/* ── the in-process limiter in front of credential checks ─────────────
 * Each attempt calls the platform. The durable limits are in Postgres; this
 * stops a script from using the route as a token oracle. Fails OPEN on its
 * own state, like src/lib/api/rateLimit.ts.
 */
const attempts = new Map<string, { count: number; resetAt: number }>();

export function allowConnectAttempt(userId: string, now: number = Date.now()): boolean {
  try {
    if (attempts.size > 5_000) for (const [k, b] of attempts) if (b.resetAt <= now) attempts.delete(k);
    const bucket = attempts.get(userId);
    if (!bucket || bucket.resetAt <= now) {
      attempts.set(userId, { count: 1, resetAt: now + CONNECTION_LIMITS.connectWindowSeconds * 1000 });
      return true;
    }
    bucket.count += 1;
    return bucket.count <= CONNECTION_LIMITS.connectAttemptsPerWindow;
  } catch {
    return true;
  }
}

export function resetConnectAttempts(): void {
  attempts.clear();
}
