import { z } from "zod";
import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { startRecordingDownloadCheckout } from "@/lib/recording-downloads/checkout";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({ id: z.string().uuid() });

/** Starts a standalone digital-product order; it never creates a class seat. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await startRecordingDownloadCheckout({
      recordingId: parsed.data.id,
      buyerId: identity.userId,
    }));
  } catch (error) {
    return failFromError(error);
  }
}
