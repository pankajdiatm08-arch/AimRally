import { createHmac } from "crypto";
import { NextResponse } from "next/server";
import { consume, callerKey } from "@/lib/api/rateLimit";
import { fail, failValidation } from "@/lib/api/response";
import { testLoginSchema } from "@/lib/api/validation";
import { verifyTestLoginPassword } from "@/lib/auth/testLoginCredential";
import { MOCK_DB, store } from "@/lib/db";
import { MOCK_UID_COOKIE } from "@/lib/db/mock/client";
import { mockStore } from "@/lib/db/mock/store";

async function recordAttempt(input: {
  userId?: string | null;
  username: string;
  outcome: "success" | "failed" | "rate_limited" | "not_authorized";
  callerFingerprint: string;
}) {
  await store().audit.write({
    actorId: input.userId ?? null,
    actorRole: input.outcome === "success" ? "admin" : null,
    action: `lower_env.password_login.${input.outcome}`,
    entityType: "profile",
    entityId: input.userId ?? null,
    metadata: { username: input.username, callerFingerprint: input.callerFingerprint },
  });
}
function fingerprintCaller(caller: string, credential: string): string {
  // An IP address is personal data and has no place in the append-only audit
  // log. A keyed fingerprint preserves correlation without storing or making
  // a small address space brute-forceable from an exported log.
  return createHmac("sha256", credential).update(caller).digest("hex").slice(0, 24);
}

/** Mock-only operator login. It can enter only an internal platform-admin account. */
export async function POST(req: Request) {
  if (!MOCK_DB) return fail("NOT_FOUND", "No such endpoint.", 404);

  const encodedCredential = process.env.TEST_LOGIN_PASSWORD_SCRYPT;
  const allowedUsername = process.env.TEST_LOGIN_USERNAME?.trim().toLowerCase();
  if (!encodedCredential || !allowedUsername) {
    return fail(
      "FEATURE_DISABLED",
      "Lower-environment password login is not configured. Set TEST_LOGIN_USERNAME and TEST_LOGIN_PASSWORD_SCRYPT to enable it.",
      403
    );
  }

  const parsed = testLoginSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const username = parsed.data.username.trim().toLowerCase();
  const caller = callerKey(req);
  const callerFingerprint = fingerprintCaller(caller, encodedCredential);
  const userGate = consume("testLogin", `user:${username}`);
  const callerGate = consume("testLogin", `caller:${caller}`);
  if (!userGate.allowed || !callerGate.allowed) {
    await recordAttempt({ username, outcome: "rate_limited", callerFingerprint });
    return fail(
      "RATE_LIMITED",
      `Too many attempts. Try again in ${Math.ceil(Math.max(userGate.retryAfter, callerGate.retryAfter) / 60)} minutes.`,
      429
    );
  }

  const matching = mockStore.rows("profiles").filter(
    (profile) => String(profile.username ?? "").trim().toLowerCase() === username
  );
  const profile = username === allowedUsername && matching.length === 1 ? matching[0] : null;
  const userId = profile ? String(profile.id) : null;
  const isInternal = profile?.is_internal === true;
  const activeAdmin = userId != null && mockStore.rows("role_memberships").some(
    (membership) => membership.user_id === userId && membership.role === "admin" && membership.status === "active"
  );
  const platformScope = userId != null && mockStore.rows("admin_profiles").some(
    (admin) => admin.user_id === userId && Array.isArray(admin.scopes) && admin.scopes.includes("platform")
  );

  // Always derive the key, including unknown/non-admin usernames. That keeps
  // the response timing and text from becoming a username or privilege oracle.
  const passwordMatches = await verifyTestLoginPassword(parsed.data.password, encodedCredential)
    .catch(() => false);

  if (!passwordMatches || !profile || !isInternal || !activeAdmin || !platformScope) {
    await recordAttempt({
      userId,
      username,
      outcome: profile && (!isInternal || !activeAdmin || !platformScope) ? "not_authorized" : "failed",
      callerFingerprint,
    });
    return fail("UNAUTHENTICATED", "Incorrect username or password.", 401);
  }

  await recordAttempt({ userId, username, outcome: "success", callerFingerprint });

  const response = NextResponse.json({
    ok: true,
    data: { signedIn: true, userId, redirectTo: "/admin/test-lab" },
  });
  response.cookies.set({
    name: MOCK_UID_COOKIE,
    value: userId,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
