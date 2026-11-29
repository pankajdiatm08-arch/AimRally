import { z } from "zod";
import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({ id: z.string().uuid() });
const submitSchema = z.object({
  suggestedPricePaise: z.number().int().min(100).max(5_000_000).nullable().optional().default(null),
  rightsConfirmed: z.literal(true),
});

/** Safe per-viewer state: no private path, URL, or another buyer's order. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().recordingDownloads.offerForViewer(parsed.data.id));
  } catch (error) {
    return failFromError(error);
  }
}

/** Mentor submits an affirmative right-to-distribute statement for review. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsedParams = paramsSchema.safeParse(await params);
  if (!parsedParams.success) return failValidation(parsedParams.error);
  const parsed = submitSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().recordingDownloads.submitOffer({
      recordingId: parsedParams.data.id,
      suggestedPricePaise: parsed.data.suggestedPricePaise,
      rightsConfirmed: parsed.data.rightsConfirmed,
    }));
  } catch (error) {
    return failFromError(error);
  }
}
