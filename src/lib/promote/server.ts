/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — PROMOTE. SERVER-ONLY GLUE FOR THE ROUTES.
 * ═══════════════════════════════════════════════════════════════════════
 *  The flag gate, the refusal copy, and the in-process limiter in front of
 *  the visit beacon. Nothing here is imported by a client component.
 */
import { NextResponse } from "next/server";
import { fail, failDisabled, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { PROMOTE_FLAG, PROMOTE_LIMITS } from "./vocabulary";

/** Fails closed: an unreadable flag reads as off (`getConfig` returns the closed payload). */
export async function promoteEnabled(): Promise<boolean> {
  return isEnabled(PROMOTE_FLAG);
}

export type PromoteGate = { ok: true; userId: string } | { ok: false; response: NextResponse };

/**
 * Every organiser route starts here. Signed out is 401 whatever the flag
 * says — "sign in" is the honest answer to a stranger — and signed in with
 * the flag off is the one shared "not available" refusal.
 *
 * This is the early, readable refusal. The authority is the RPC, which
 * checks the flag and the organiser rule again in Postgres.
 */
export async function promoteGate(): Promise<PromoteGate> {
  const identity = await getIdentity();
  if (!identity) return { ok: false, response: fail("UNAUTHENTICATED", "Sign in required.", 401) };
  if (!(await promoteEnabled())) return { ok: false, response: failDisabled() };
  return { ok: true, userId: identity.userId };
}

/**
 * The sentence a person sees for each refusal this feature can produce.
 *
 * ⚠️  `failFromError` deliberately DISCARDS the driver's message and uses the
 *     shared `humanise()` copy, which has no case for several of these codes
 *     and would answer "Request could not be completed." So the curated copy
 *     for Promote lives here, beside the feature, instead of in the shared
 *     table — and anything not listed still goes through `failFromError`.
 */
const COPY: Record<string, { status: number; message: string }> = {
  INSECURE_URL: { status: 422, message: "Only secure https:// addresses are accepted. Copy the address from the browser bar." },
  MALFORMED_URL: { status: 422, message: "That is not a complete web address. Copy it from the browser bar." },
  SHORTENER_NOT_ALLOWED: { status: 422, message: "Shortened links hide where they go. Paste the full address instead." },
  CONFLICT: { status: 409, message: "That address is already listed, already on your list, or waiting for review." },
  CAPACITY_REACHED: {
    status: 409,
    message: `You can keep up to ${PROMOTE_LIMITS.maxMyChannels} of your own channels. Remove one to add another.`,
  },
  RATE_LIMITED: {
    status: 429,
    message: `You can suggest ${PROMOTE_LIMITS.suggestionsPerDay} places a day. Try again tomorrow.`,
  },
  VALIDATION_FAILED: { status: 422, message: "Check the details and try again." },
  NOT_FOUND: { status: 404, message: "That is no longer available. Reload the page to see the current list." },
  FORBIDDEN: { status: 403, message: "Only this pool's organiser can do that." },
  REASON_REQUIRED: { status: 422, message: "A reason is required for this action and is recorded in the audit log." },
};

function codeOf(error: unknown): string | null {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : null;
}

export function promoteFail(error: unknown, overrides: Partial<Record<string, string>> = {}): NextResponse {
  const code = codeOf(error);
  const entry = code ? COPY[code] : undefined;
  if (code && entry) return fail(code, overrides[code] ?? entry.message, entry.status);
  return failFromError(error);
}

/* ── the beacon's in-process limiter ───────────────────────────────────
 *
 * The durable bounds are in Postgres (one visit per signed-in visitor per
 * place per half hour; a ceiling on anonymous visits per place per hour).
 * This is the cheap filter in front: per caller and pool, so a script
 * hammering one pool's beacon is turned away before it reaches the
 * database. Fails OPEN on its own state, like `src/lib/api/rateLimit.ts`,
 * because analytics must never take a page down.
 */
const BEACON_MAX = 30;
const BEACON_WINDOW_MS = 60_000;
const beaconBuckets = new Map<string, { count: number; resetAt: number }>();

export function allowBeacon(subject: string, now: number = Date.now()): boolean {
  try {
    if (beaconBuckets.size > 5_000) {
      for (const [key, bucket] of beaconBuckets) if (bucket.resetAt <= now) beaconBuckets.delete(key);
    }
    const bucket = beaconBuckets.get(subject);
    if (!bucket || bucket.resetAt <= now) {
      beaconBuckets.set(subject, { count: 1, resetAt: now + BEACON_WINDOW_MS });
      return true;
    }
    bucket.count += 1;
    return bucket.count <= BEACON_MAX;
  } catch {
    return true;
  }
}

/** For tests. */
export function resetBeaconLimiter(): void {
  beaconBuckets.clear();
}
