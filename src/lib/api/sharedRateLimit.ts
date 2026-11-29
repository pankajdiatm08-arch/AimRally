/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SHARED RATE LIMITING — J1
 * ═══════════════════════════════════════════════════════════════════════
 *  The authority, in Postgres, so a limit means the same thing however
 *  many Render instances are running.
 *
 *  ⚠️  THE IN-PROCESS LIMITER IS KEPT IN FRONT OF THIS, ON PURPOSE. It
 *      costs nothing, absorbs a double-click without a round trip, and
 *      still works if the database is unreachable. Two layers with
 *      different failure modes is better than one:
 *
 *        in-process   fails OPEN  — a 500 here would take the endpoint down
 *        shared       fails CLOSED — the moment it cannot count is exactly
 *                     the moment an attack is most likely
 *
 *      Those directions are opposite deliberately. The cheap filter must
 *      never be the thing that breaks a page; the real limit must never be
 *      the thing that silently stops applying.
 */
import { serviceStore } from "@/lib/db";
import { LIMITS, type LimitName } from "./rateLimit";

export type SharedVerdict = {
  allowed: boolean;
  remaining: number;
  retryAfter: number;
  /** True when the shared check could not run and we refused rather than guessed. */
  failedClosed: boolean;
};

/**
 * Count this attempt against the shared limit.
 *
 * Uses `serviceStore()` because there is no user session to scope to for an
 * anonymous caller, and because the table has no readable policy by design
 * — nothing but the security-definer function may touch it.
 */
/** The single database call this module makes. Named so it can be replaced. */
export type Counter = (input: {
  bucket: string; subject: string; max: number; windowSeconds: number;
}) => Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }>;

const defaultCounter: Counter = (input) => serviceStore().config.consumeRateLimit(input);

/**
 * `counter` exists so the fail-closed path can be tested without mocking a
 * module. That matters more than it looks: the alternative was `vi.doMock`
 * plus `resetModules`, which leaked into the next test and passed in
 * isolation while failing in the suite. A test for "fails closed" that is
 * itself order-dependent is not evidence of anything.
 */
export async function consumeShared(
  name: LimitName,
  subject: string,
  counter: Counter = defaultCounter
): Promise<SharedVerdict> {
  const limit = LIMITS[name];

  try {
    const result = await counter({
      bucket: name,
      subject,
      max: limit.max,
      windowSeconds: limit.windowSeconds,
    });

    return {
      allowed: result.allowed,
      remaining: result.remaining,
      retryAfter: result.retryAfterSeconds,
      failedClosed: false,
    };
  } catch (e) {
    // ⚠️  FAILS CLOSED. A limiter that opens under its own failure is worse
    //     than none — and this branch is reached precisely when something is
    //     wrong, which correlates with when it matters.
    //
    //     Logged loudly rather than swallowed: a rate limiter refusing
    //     everything is an outage, and it must be visible as one.
    console.error(`[rate-limit] shared check failed for ${name}, refusing`, e);

    return {
      allowed: false,
      remaining: 0,
      retryAfter: limit.windowSeconds,
      failedClosed: true,
    };
  }
}

/**
 * Both layers, in the order that matters.
 *
 * The in-process check runs first because it is free — a caller already
 * over the local count never reaches the database.
 */
export async function consumeBoth(
  name: LimitName,
  subject: string,
  local: (name: LimitName, subject: string) => { allowed: boolean; retryAfter: number },
  counter: Counter = defaultCounter
): Promise<SharedVerdict> {
  const localVerdict = local(name, subject);
  if (!localVerdict.allowed) {
    return {
      allowed: false,
      remaining: 0,
      retryAfter: localVerdict.retryAfter,
      failedClosed: false,
    };
  }

  return consumeShared(name, subject, counter);
}
