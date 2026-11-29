import { NextResponse } from "next/server";
import { fail, failFromError } from "@/lib/api/response";
import { switchRoleSchema } from "@/lib/api/validation";
import { getIdentity, ACTIVE_ROLE_COOKIE } from "@/lib/auth/guards";
import { store } from "@/lib/db";

const HOME: Record<string, string> = {
  learner: "/",
  mentor: "/mentor",
  admin: "/admin/flags",
};

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = switchRoleSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return fail("VALIDATION_FAILED", "A valid role is required.", 422, "role");

  const { role } = parsed.data;

  // The RPC re-validates membership server-side. We do not trust the client.
  try {
    await store().identity.switchActiveRole(role);
  } catch (e) {
    return failFromError(e);
  }

  const res = NextResponse.json({
    ok: true,
    data: { activeRole: role, redirectTo: HOME[role] ?? "/" },
  });

  // Cookie is a performance hint for server components. Guards re-check it
  // against role_memberships on every request, so forging it gains nothing.
  res.cookies.set({
    name: ACTIVE_ROLE_COOKIE,
    value: role,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 90,
  });
  return res;
}
