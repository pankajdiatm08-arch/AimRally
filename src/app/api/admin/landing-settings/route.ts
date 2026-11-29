import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { adminSetLandingFeaturedCategorySchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * 262. The landing page's featured field — which field the signed-out hero
 * leads with when a visitor has made no choice. `null` is neutral order.
 *
 * Platform scope on both verbs, checked here AND in the function
 * (`admin_set_landing_featured_category` raises SCOPE_REQUIRED itself), so a
 * caller who reaches the RPC directly is refused the same way. Reading is
 * public at the table level — the landing page reads it signed out — but
 * THIS route is the console's, so it is scoped too.
 */
export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().config.landingSettings());
  } catch (error) { return failFromError(error); }
}

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = adminSetLandingFeaturedCategorySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const settings = await store().config.setLandingFeaturedCategory(parsed.data.featuredCategory, parsed.data.reason);
    // Server-rendered, so the next request to "/" reads the new value; an
    // open tab sees it on its next navigation (there is no push).
    return ok({ ...settings, appliesFrom: "the next load of the landing page" });
  } catch (error) { return failFromError(error); }
}
