import { externalMeetingPartsSchema } from "@/lib/api/validation";
import { fail, failDisabled, failFromError, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { parseExternalMeetingJoinUrl } from "@/lib/sessions/externalMeetingUrl";

export const dynamic = "force-dynamic";

/**
 * 302 — replace the continuation meetings (parts 2–6) of an external-video
 * class. The lead verified mentor only, before the class opens; every link
 * is checked against part 1's provider, all or nothing, and audited without
 * the URLs (all enforced in `set_session_external_delivery_parts`). The
 * response is safe metadata — the links are never sent back.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    if (!await isEnabled("enableExternalMeetingHandoff")) return failDisabled();
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

    const parsed = externalMeetingPartsSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return fail("VALIDATION_FAILED", "Paste complete HTTPS links, up to five continuation meetings.", 422);
    }
    const delivery = await store().externalDelivery.status(id);
    if (!delivery.provider || parsed.data.joinUrls.some((url) => !parseExternalMeetingJoinUrl(delivery.provider!, url))) {
      return fail("VALIDATION_FAILED", "Paste complete class invitation links, not provider home or create pages.", 422);
    }
    return ok(await store().externalDelivery.setParts(id, parsed.data.joinUrls));
  } catch (error) {
    return failFromError(error);
  }
}
