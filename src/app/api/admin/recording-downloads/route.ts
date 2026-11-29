import { z } from "zod";
import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * The control plane for one narrow digital product: a personal offline copy
 * of a recording the buyer could already stream. It deliberately does not
 * share a route, a ledger, or terminology with class-seat commissions.
 *
 * Customer rollout is guarded in the buyer, mentor and download RPCs. This
 * platform-only console stays reachable while that flag is off so terms and
 * rights-reviewed offers can be prepared and corrected safely.
 */
const nullablePrice = z.number().int().min(100).max(5_000_000).nullable();
const nullableLicense = z.string().trim().min(3).max(120).nullable();

const settingsSchema = z.object({
  defaultPricePaise: nullablePrice,
  defaultLicense: nullableLicense,
  reason: z.string().trim().min(3).max(500),
});

const reviewSchema = z.object({
  offerId: z.string().uuid(),
  status: z.enum(["approved", "paused", "removed"]),
  // Blank deliberately means “use the reviewed defaults” when approving.
  // The RPC refuses an approval that still has no complete terms.
  pricePaise: nullablePrice.optional().default(null),
  licenseVersion: nullableLicense.optional().default(null),
  reason: z.string().trim().min(3).max(500),
});

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  try {
    const data = store();
    const [settings, offers] = await Promise.all([
      data.recordingDownloads.adminSettings(),
      data.recordingDownloads.adminOffers(),
    ]);
    return ok({ settings, offers });
  } catch (error) {
    return failFromError(error);
  }
}

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = settingsSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().recordingDownloads.setAdminSettings(parsed.data));
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = reviewSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().recordingDownloads.reviewOffer(parsed.data));
  } catch (error) {
    return failFromError(error);
  }
}
