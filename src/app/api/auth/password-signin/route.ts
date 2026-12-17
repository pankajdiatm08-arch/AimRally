import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import { isEnabled } from "@/lib/config/flags";

export const dynamic = "force-dynamic";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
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
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY || SUPABASE_URL.includes("YOUR")) {
    return NextResponse.json({ error: "Sign-in is not configured on this environment." }, { status: 503 });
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

  let email = identifier;
  if (!identifier.includes("@")) {
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data } = await admin
      .from("profiles")
      .select("email")
      .ilike("username", identifier)
      .maybeSingle();
    if (typeof data?.email !== "string" || !data.email) {
      return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
    }
    email = data.email;
  }

  const cookieStore = await cookies();
  const sb = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (items: { name: string; value: string; options: CookieOptions }[]) => {
        for (const item of items) cookieStore.set({ name: item.name, value: item.value, ...item.options });
      },
    },
  });
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) return NextResponse.json({ error: error.status === 400 ? GENERIC_ERROR : error.message }, { status: error.status === 400 ? 401 : 502 });

  return NextResponse.json({ ok: true });
}
