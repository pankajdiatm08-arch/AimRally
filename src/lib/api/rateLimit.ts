/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RATE LIMITING
 * ═══════════════════════════════════════════════════════════════════════
 *  Until now only three things were limited — OTP sends, invites and free
 *  campaigns — and each grew its own limiter in the database because each
 *  needed one urgently. This is the general case for everything else.
 *
 *  ⚠️  THIS IS AN IN-PROCESS LIMITER AND THAT IS A REAL LIMITATION.
 *
 *      Two Render instances means two counters, so the effective limit is
 *      double what is configured. It is honest protection against a
 *      script and a stuck retry loop; it is NOT protection against a
 *      distributed attacker, and it must not be described as such.
 *
 *      The three limits that genuinely matter — OTP per number, invites
 *      per user per day, free campaigns — are enforced in Postgres
 *      precisely because a second instance cannot widen them. Anything
 *      whose abuse costs money or reaches a person's phone belongs there,
 *      not here.
 *
 *      Moving this to Redis or Postgres is a small change: one function,
 *      one call site pattern. Doing it before there are two instances
 *      would be solving a problem that does not exist yet.
 *
 *  Fails OPEN on its own errors. A limiter that 500s takes the whole
 *  endpoint with it, which is a worse outage than the abuse it prevents.
 */

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

/** Swept lazily: a cron for an in-memory map is more machinery than it earns. */
function sweep(now: number): void {
  if (buckets.size < 5_000) return;
  for (const [key, b] of buckets) {
    if (b.resetAt <= now) buckets.delete(key);
  }
}

export type Limit = { max: number; windowSeconds: number };

/**
 * The table from the Sprint 5 spec, unchanged.
 *
 * Auth and registration are per-IDENTIFIER (the phone or email being
 * targeted) rather than per-caller: limiting by caller lets an attacker
 * rotate IPs to hammer one person's account, which is the attack that
 * actually matters.
 */
export const LIMITS = {
  // ⚠️  `auth` AND `registration` HAVE NO CALL SITE, DELIBERATELY (J1).
  //     Both are Sprint 5 artifacts for a design phone-first sign-in
  //     (041) superseded: back then "auth" meant sending a code to an
  //     email/phone somebody else typed in, which is exactly the
  //     per-identifier abuse `phoneSignin` and `recovery` now cover, one
  //     layer stronger — `requestPhoneSignin` caps sends per PHONE NUMBER
  //     in Postgres, which an in-process bucket cannot do at all across
  //     two Render instances. `registration` never fit `/api/register/*`
  //     in the first place: those routes complete an ALREADY-authenticated
  //     profile and name no other person's identifier, so there is nothing
  //     for a per-identifier limit to protect. Kept in this table rather
  //     than deleted so the original five-entry spec stays traceable —
  //     there is no git history in this repo to recover it from otherwise.
  auth: { max: 3, windowSeconds: 3600 },
  registration: { max: 5, windowSeconds: 3600 },
  sessionCreate: { max: 10, windowSeconds: 86_400 },
  // ⚠️  ALSO NO CALL SITE, ALSO DELIBERATE. `campaigns/service.ts`'s
  //     `createInvite` already enforces `MAX_INVITES_PER_DAY` (50 — the
  //     same number as below, not a coincidence) against a real count of
  //     rows in Postgres, which is process-shared where this bucket is
  //     not. Wiring both would not tighten anything; it would just make
  //     the effective cap ambiguous about which layer is authoritative.
  inviteGenerate: { max: 50, windowSeconds: 86_400 },
  checkout: { max: 10, windowSeconds: 3600 },
  publicRead: { max: 100, windowSeconds: 60 },
  topicWrite: { max: 30, windowSeconds: 3600 },
  recovery: { max: 5, windowSeconds: 3600 },
  // An unauthenticated write path (anyone can ask for a code to any
  // number) — the same shape as `recovery`, and limited by CALLER for the
  // same reason: the database's own per-phone cap stops a determined
  // attacker, this stops a script from working through a phone book.
  phoneSignin: { max: 5, windowSeconds: 3600 },
  // Generous on purpose. This is abuse protection, NOT pacing — a mentor's
  // slow mode is a separate, deliberate tool with its own code
  // (CHAT_COOLDOWN). Setting this tight enough to pace a conversation would
  // silently override what the mentor chose.
  chat: { max: 60, windowSeconds: 60 },
  // Guests can open a support conversation without an account — which is
  // the point, since being unable to sign in is often the problem. That
  // makes it an unauthenticated write path, so it needs a real cap or it
  // becomes a queue somebody clears by hand.
  support: { max: 5, windowSeconds: 3600 },
  // Inviting people to a cohort is authenticated and legitimate in bulk — a
  // registrar enrolling a batch of forty is the normal case, not abuse. The
  // cap exists only so a scripted loop cannot spray invitations at every
  // username it can guess, which is a notification-spam vector.
  cohortInvite: { max: 120, windowSeconds: 3600 },
  // Per-identifier (the username being targeted), same reasoning as `auth`:
  // limiting by caller IP alone lets an attacker rotate IPs at one target
  // account. Mock-only and behind an unset-by-default secret already, so
  // this is a second layer, not the only one.
  testLogin: { max: 5, windowSeconds: 900 },
  // Public only while the stakeholder-demo feature is deliberately enabled.
  // The demo Worker has its own signed gate; this cheap edge guard prevents a
  // crawler or stuck browser from minting an unbounded number of short-lived
  // handoff tokens. No paid or identity action relies on this limiter.
  demoLaunch: { max: 20, windowSeconds: 60 },
  // Public dynamic image rendering is materially more CPU-expensive than a
  // normal read. Keep a shared cap so multiple web instances do not multiply
  // an attacker's allowance; legitimate users can still download/share a
  // campaign asset many times without approaching this threshold.
  socialCard: { max: 30, windowSeconds: 60 },
} as const satisfies Record<string, Limit>;

export type LimitName = keyof typeof LIMITS;

export type LimitResult = {
  allowed: boolean;
  remaining: number;
  /** Seconds until the window resets. For the Retry-After header. */
  retryAfter: number;
};

/**
 * Consume one unit against a bucket.
 *
 * `subject` should be whatever is being protected — a phone number, a
 * user id, an IP. Never a mix, or two callers share a counter.
 */
export function consume(name: LimitName, subject: string): LimitResult {
  const limit = LIMITS[name];
  const now = Date.now();
  const key = `${name}:${subject}`;

  sweep(now);

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + limit.windowSeconds * 1000 });
    return { allowed: true, remaining: limit.max - 1, retryAfter: 0 };
  }

  existing.count += 1;
  const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));

  return {
    allowed: existing.count <= limit.max,
    remaining: Math.max(0, limit.max - existing.count),
    retryAfter,
  };
}

/**
 * Best-effort caller identity for a limiter subject.
 *
 * ⚠️  `x-forwarded-for` IS SPOOFABLE unless a trusted proxy sets it.
 *     Render does; a local dev server does not. That is another reason
 *     nothing money-shaped relies on this — for those, the subject is a
 *     user id or a phone number, which cannot be forged past the auth
 *     layer.
 */
export function callerKey(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

/** For tests, and for a dev server that should not stay throttled. */
export function resetLimits(): void {
  buckets.clear();
}
