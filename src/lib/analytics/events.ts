/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE MOAT FUNNEL — S4.11
 * ═══════════════════════════════════════════════════════════════════════
 *  This is the point of the pilot. The one assumption with no external
 *  evidence behind it is "learners will invite peers to unlock a session".
 *  Everything else in this business has precedent; that does not. If it is
 *  not measured, the pilot runs and teaches nothing.
 *
 *  Seven events, in order:
 *
 *    invite_sent → invite_accepted → pool_floor_reached → mentor_accepted
 *      → session_confirmed → session_attended → session_reviewed
 *
 *  From these, invite→accept and accept→attend are computable per campaign,
 *  and the originator of each invite chain is identifiable.
 *
 *  ⚠️  NO PERSONAL DATA, EVER. No phone number, no email address, no
 *      document path, no name. Identifiers are the opaque UUIDs we already
 *      use. An analytics pipeline is the easiest place to leak PII into a
 *      third party, because nobody reviews it after the first week — so the
 *      rule is enforced by `assertNoPii` below and by a unit test, not by
 *      remembering.
 * ═══════════════════════════════════════════════════════════════════════
 */

export type FunnelEvent =
  | "invite_sent"
  | "invite_accepted"
  | "pool_floor_reached"
  | "mentor_accepted"
  | "session_confirmed"
  | "session_attended"
  | "session_reviewed";

/** Only these keys may appear on an event. Everything else is dropped. */
const ALLOWED_KEYS = new Set([
  "campaignId", "sessionId", "inviteId", "mentorId", "actorId",
  "originatorId", "inviteDepth", "learnerCount", "pricePaise", "free",
  "stars", "verticalKey",
]);

/** Keys that must never appear, whatever a caller believes. */
const FORBIDDEN_KEYS = [
  "email", "phone", "fullname", "name", "storagepath", "path", "url",
  "token", "code", "hash", "otp", "address", "pan", "account",
];

const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.]+/;
const PHONE_RE = /(\+?\d[\d\s-]{7,}\d)/;

/**
 * Opaque identifiers, checked FIRST.
 *
 * A UUID is digits and hyphens, so the phone pattern matches one happily —
 * which would strip every campaignId and sessionId from the payload and
 * silently destroy the funnel these events exist to measure. A UUID is
 * exactly the opaque identifier the privacy rule asks for, so it short-
 * circuits the value scan rather than tripping it.
 */
import { APP_ENV } from "@/lib/config/env";
import { IS_NATIVE_PROFILE } from "@/lib/config/deployment";
import { isEnabled } from "@/lib/config/flags";
import { serviceStore } from "@/lib/db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type EventProps = Record<string, string | number | boolean | null | undefined>;

export type PiiViolation = { key: string; why: string };

/**
 * Returns every reason a payload must not be sent. Exported so the unit
 * test can assert on it directly rather than inferring from behaviour.
 */
export function findPii(props: EventProps): PiiViolation[] {
  const out: PiiViolation[] = [];

  for (const [key, value] of Object.entries(props)) {
    const lower = key.toLowerCase();

    if (FORBIDDEN_KEYS.some((f) => lower.includes(f))) {
      out.push({ key, why: `key name suggests personal data` });
      continue;
    }
    if (!ALLOWED_KEYS.has(key)) {
      out.push({ key, why: "not on the allowlist" });
      continue;
    }
    if (typeof value === "string") {
      if (UUID_RE.test(value)) continue;   // opaque identifier — the goal, not a leak
      if (EMAIL_RE.test(value)) out.push({ key, why: "value looks like an email address" });
      else if (PHONE_RE.test(value)) out.push({ key, why: "value looks like a phone number" });
    }
  }
  return out;
}

/** Strips anything that must not be sent, and says so loudly in the log. */
export function sanitise(props: EventProps): EventProps {
  const violations = findPii(props);
  if (violations.length === 0) return props;

  const dropped = new Set(violations.map((v) => v.key));
  console.error(
    "[analytics] dropped keys that must not leave the platform:",
    violations.map((v) => `${v.key} (${v.why})`).join(", ")
  );
  return Object.fromEntries(
    Object.entries(props).filter(([k]) => !dropped.has(k))
  );
}

/**
 * Emit a funnel event.
 *
 * PostHog is the intended sink. Until POSTHOG_KEY is set this logs
 * structured JSON instead, which is enough to compute the funnel from a
 * pilot's server logs — the measurement must not be blocked on wiring a
 * vendor.
 */
export async function track(
  event: FunnelEvent,
  props: EventProps = {}
): Promise<void> {
  const safe = sanitise(props);
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://app.posthog.com";
  const distinctId = typeof safe.actorId === "string" ? safe.actorId : "anonymous";

  // Native analytics is a first-party sink. It is separately guarded by
  // deployment configuration AND a runtime feature flag, so code can ship
  // dark and be enabled for one audience without a redeploy. Failure is
  // cosmetic and must never roll back the mutation that produced the event.
  const nativeConfigured = process.env.NATIVE_ANALYTICS_ENABLED === "true" || IS_NATIVE_PROFILE;
  if (nativeConfigured) {
    try {
      const enabled = await isEnabled("enableNativeAnalytics");
      if (enabled) {
        const entityType = typeof safe.sessionId === "string"
          ? "session"
          : typeof safe.campaignId === "string" ? "campaign" : null;
        const entityId = typeof safe.sessionId === "string"
          ? safe.sessionId
          : typeof safe.campaignId === "string" ? safe.campaignId : null;
        await serviceStore().analytics.recordEvent({
          eventName: event,
          actorId: typeof safe.actorId === "string" ? safe.actorId : null,
          entityType,
          entityId,
          properties: safe as Record<string, string | number | boolean | null>,
          environment: APP_ENV,
        });
      }
    } catch (error) {
      console.error("[analytics] native capture failed", error);
    }
  }

  // PostHog remains an optional managed-profile sink. The first-party
  // ledger above is sufficient for a native deployment, so no external
  // analytics account is required.
  if (!key) {
    if (!nativeConfigured) console.info(`[analytics] ${event} ${JSON.stringify(safe)}`);
    return;
  }

  try {
    await fetch(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: key,
        event,
        distinct_id: distinctId,
        properties: { ...safe, environment: APP_ENV },
      }),
    });
  } catch (error) {
    console.error("[analytics] managed capture failed", error);
  }
}
