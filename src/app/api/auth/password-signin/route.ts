import { NextResponse } from "next/server";
import { isEnabled } from "@/lib/config/flags";
import { passwordSignIn } from "@/lib/auth/passwordSigninServer";

export const dynamic = "force-dynamic";

const GENERIC_ERROR = "That email or username and password do not match an account.";

/**
 * Sign in with either a real email address or the profile username.
 *
 * Username resolution stays server-side: returning a profile email to the
 * browser would turn this convenience into an email-discovery endpoint.
 * Supabase still performs the password verification and owns the session.
 */
export async function POST(req: Request) {
  if (!(await isEnabled("enableEmailPasswordLogin"))) {
    return NextResponse.json({ error: "Signing in with a password is not available right now." }, { status: 403 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 400 });
  }
  const input = body as { identifier?: unknown; password?: unknown };
  const identifier = typeof input.identifier === "string" ? input.identifier.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (!identifier || !password || identifier.length > 254 || password.length > 512) {
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 400 });
  }

  const result = await passwordSignIn(identifier, password);
  return result.ok
    ? NextResponse.json(result)
    : NextResponse.json({ error: result.error }, { status: result.status });
}
