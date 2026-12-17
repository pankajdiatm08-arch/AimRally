import { createClient } from "@supabase/supabase-js";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";

const GENERIC_ERROR = "That email or username and password do not match an account.";

export async function passwordSignIn(identifier: string, password: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !anonKey || !serviceRoleKey || supabaseUrl.includes("YOUR")) return { ok: false, status: 503, error: "Sign-in is not configured on this environment." };
  let email = identifier;
  if (!identifier.includes("@")) {
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data } = await admin.from("profiles").select("email").ilike("username", identifier).maybeSingle();
    if (typeof data?.email !== "string" || !data.email) return { ok: false, status: 401, error: GENERIC_ERROR };
    email = data.email;
  }
  const cookieStore = await cookies();
  const client = createServerClient(supabaseUrl, anonKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (items: { name: string; value: string; options: CookieOptions }[]) => {
        for (const item of items) cookieStore.set({ name: item.name, value: item.value, ...item.options });
      },
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, status: error.status === 400 ? 401 : 502, error: error.status === 400 ? GENERIC_ERROR : error.message };
  return { ok: true };
}

