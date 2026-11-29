import { NextResponse } from "next/server";
import { fail, failDisabled, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { serviceStore, store } from "@/lib/db";
import { storage } from "@/lib/storage";
import { recordingDownloadsEnabledFor } from "@/lib/recording-downloads/flags";

export const dynamic = "force-dynamic";

const MATERIALS_BUCKET = "session-materials";

/**
 * Redirect a buyer with a confirmed personal grant to a short-lived,
 * attachment-forced object URL. The storage path never appears in JSON, HTML
 * or browser state, and the application server never buffers the MP4.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await recordingDownloadsEnabledFor(identity.userId, "learner"))) return failDisabled();

  const { id: recordingId } = await params;
  try {
    // A request-scoped check proves the caller owns a live, unrevoked grant.
    // The service-only resolver repeats the grant check before it sees the
    // storage path, so either boundary failing refuses the download.
    const grant = await store().recordingDownloads.grantStatus(recordingId);
    if (!grant.enabled || !grant.granted) {
      return fail("FORBIDDEN", "Offline access has not been unlocked for this recording.", 403);
    }

    const file = await serviceStore().recordingDownloads.serverDownload(recordingId, identity.userId);
    const signed = await storage(MATERIALS_BUCKET).signedDownloadUrl(
      file.storagePath,
      60,
      `mentorpool-recording-${recordingId}.mp4`,
    );
    const response = NextResponse.redirect(new URL(signed, request.url), 303);
    response.headers.set("Cache-Control", "no-store, private");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (error) {
    return failFromError(error);
  }
}
