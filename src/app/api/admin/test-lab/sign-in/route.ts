import { NextResponse } from "next/server";
import { z } from "zod";
import { fail, failValidation } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { MOCK_DB } from "@/lib/db";
import { BOOT_COOKIE, BOOT_ID } from "@/lib/db/bootId";
import { MOCK_UID_COOKIE } from "@/lib/db/mock/client";
import { mockStore } from "@/lib/db/mock/store";

const schema = z.object({ userId: z.string().uuid() });

/**
 * Sign in as any persona by id — including ones the Test Lab just
 * created, which `/api/dev/mock-signin`'s fixed name→id map cannot reach.
 * Same admin + mock-only gating as persona creation.
 */
export async function POST(req: Request) {
  if (!MOCK_DB) {
    return fail("NOT_FOUND", "The Test Lab only exists in offline mock mode.", 404);
  }

  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  if (!(await isEnabled("enableLowerEnvTestLab"))) {
    return fail("FEATURE_DISABLED", "The Test Lab is switched off.", 403);
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const exists = mockStore.rows("profiles").some((p) => p.id === parsed.data.userId);
  if (!exists) return fail("NOT_FOUND", "No such persona.", 404);

  const res = NextResponse.json({ ok: true, data: { signedIn: true } });
  res.cookies.set({
    name: MOCK_UID_COOKIE,
    value: parsed.data.userId,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  /*
   * ⚠️  THE PAIR, NOT HALF OF IT. The local readers accept `mock_uid` only
   *     alongside `mock_boot` from this server boot (src/lib/db/bootId.ts).
   *     This route set `mock_uid` alone, so "sign in as this persona"
   *     answered `signedIn: true` and the very next request was 401 — the
   *     trap CLAUDE.md names ("setting only the first yields a 'signed in'
   *     response that 401s on the next request"). Found 3 Oct 2026 when
   *     `probe:credit-rail` could not see its fresh learner's order.
   *     Same cookie, same options as `/api/dev/mock-signin`.
   */
  res.cookies.set({
    name: BOOT_COOKIE,
    value: BOOT_ID,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
  return res;
}
