import { NextResponse } from "next/server";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { callerKey, consume } from "@/lib/api/rateLimit";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { beginRecoverySchema, completeRecoverySchema } from "@/lib/api/validation";
import { issueSessionForUserId } from "@/lib/auth/session";
import { beginRecovery, completeRecovery } from "@/lib/auth/recovery";
import { LOCAL_DB } from "@/lib/db";
import { BOOT_COOKIE, BOOT_ID } from "@/lib/db/bootId";
import { MOCK_UID_COOKIE } from "@/lib/db/mock/client";

export const dynamic = "force-dynamic";

/**
 * Start a phone recovery.
 *
 * ⚠️  ALWAYS 200, ALWAYS THE SAME BODY. Whether the number belongs to an
 *     account, whether the rate limit is hit, whether the SMS failed —
 *     the caller learns nothing. A different answer for a known number
 *     turns this into a phone-number-to-account oracle, which is worth
 *     more to an attacker than the recovery itself.
 *
 *     That is why there is no NOT_FOUND branch here and why there must
 *     never be one.
 */
export async function POST(req: Request) {
  const parsed = beginRecoverySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  // ⚠️  Limited by CALLER, not by the number being asked about — and the
  //     response is IDENTICAL when it trips. A 429 here would tell an
  //     attacker they had found something worth rate-limiting, which is
  //     the oracle this whole endpoint is built to avoid. The database
  //     separately caps 3 real attempts per account per day.
  //
  //     ⚠️  SHARED, not in-process (J1). This endpoint is a phone-number
  //         oracle if the limit can be widened by hitting a different
  //         instance, and in-process counters do exactly that — three
  //         instances means three times the attempts.
  const gate = await consumeBoth("recovery", callerKey(req), consume);
  if (!gate.allowed) {
    return ok({
      started: true,
      message: "If that number is on an account, a code is on its way.",
    });
  }

  try {
    await beginRecovery(parsed.data.phone);
    return ok({
      started: true,
      message: "If that number is on an account, a code is on its way.",
    });
  } catch (e) {
    // Only a disabled flag reaches here; everything else is swallowed
    // deliberately inside the service.
    return failFromError(e);
  }
}

/**
 * Finish a phone recovery and sign the person in.
 *
 * The database raises the specific failure — OTP_INCORRECT, OTP_EXPIRED,
 * OTP_TOO_MANY_ATTEMPTS — and counts the attempt. Guessing is capped at 5.
 *
 * ⚠️  ISSUING THE SESSION NOW USES `issueSessionForUserId` (session.ts),
 *     SHARED WITH PHONE SIGN-IN (041) — the same "resolve the user's email,
 *     generate a magic link, exchange it through the existing callback
 *     logic" sequence, written once. Offline it still sets the mock cookie
 *     directly, a real sign-in for the mock driver. Against Supabase this
 *     is `auth.admin.generateLink` from the service role — correct per
 *     Supabase's documented Admin API, and, like every trigger and policy
 *     in this codebase (J4), never executed against a real project. The
 *     recovery is RECORDED as completed either way, so the audit trail is
 *     correct regardless of whether the handoff below succeeds.
 */
export async function PUT(req: Request) {
  const parsed = completeRecoverySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await completeRecovery(parsed.data);

    /**
     * ⚠️  `LOCAL_DB`, AND BOTH COOKIES. THIS HAD BOTH BUGS.
     *
     *     Gated on `MOCK_DB` alone, so on `pglite` recovery fell through to
     *     `issueSessionForUserId` — which needs GoTrue, absent locally. So
     *     the account-recovery handoff could not complete on the one driver
     *     where the database is real. Identical to the phone sign-in defect,
     *     in a third file.
     *
     *     And it set only `mock_uid`. Both local identity readers require the
     *     PAIR `mock_uid` + `mock_boot` and reject a pair whose boot id is
     *     not this process — that is what stops a cookie outliving the
     *     in-memory database it points into. Setting one produces a response
     *     that says `signedIn: true` and then answers 401 on the very next
     *     request: recovered, and immediately signed out again.
     */
    if (LOCAL_DB) {
      const res = NextResponse.json({
        ok: true,
        data: { userId: result.userId, signedIn: true, redirectTo: "/discover" },
      });
      const common = { httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 30 };
      res.cookies.set({ name: MOCK_UID_COOKIE, value: result.userId, ...common });
      res.cookies.set({ name: BOOT_COOKIE, value: BOOT_ID, ...common });
      return res;
    }

    const outcome = await issueSessionForUserId(result.userId);
    if (!outcome.ok) {
      // The recovery itself is still recorded as completed — only the
      // final handoff failed, and an admin can finish it from the queue.
      return ok({
        userId: result.userId,
        signedIn: false,
        message: `Your identity is confirmed, but signing you in failed: ${outcome.reason} ` +
          "An admin can complete this from the recovery queue.",
      });
    }

    return ok({ userId: result.userId, signedIn: true, redirectTo: "/discover" });
  } catch (e) {
    return failFromError(e);
  }
}
