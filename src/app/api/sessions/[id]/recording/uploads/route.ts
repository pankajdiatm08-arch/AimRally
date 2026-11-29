import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import {
  abandonRecordingUploadsSchema,
  reserveRecordingUploadSchema,
} from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";
const BUCKET = "session-materials";

/** Reserve one trusted path and return a direct-to-storage upload target. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableRecordings"))) {
    return failDisabled();
  }

  const parsed = reserveRecordingUploadSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    const session = await data.sessions.summary(id);
    if (!session) return fail("NOT_FOUND", "No such class.", 404);
    if (session.mentorId !== identity.userId) {
      return fail("FORBIDDEN", "Only the mentor who runs this class can upload its recording.", 403);
    }

    const extension = parsed.data.purpose === "recording" ? "mp4" : "vtt";
    const storagePath = `${id}/recordings/${identity.userId}/${crypto.randomUUID()}.${extension}`;
    const uploadId = await data.liveDelivery.reserveRecordingUpload({
      sessionId: id,
      purpose: parsed.data.purpose,
      storagePath,
      contentType: parsed.data.contentType,
      sizeBytes: parsed.data.sizeBytes,
    });

    try {
      const grant = await storage(BUCKET).createUploadGrant(storagePath);
      return ok({
        uploadId,
        storagePath,
        target: grant.driver === "local"
          ? {
              driver: "local",
              uploadUrl: `/api/sessions/${id}/recording/uploads/${uploadId}`,
            }
          : grant,
      }, 201);
    } catch (error) {
      await data.liveDelivery.abandonRecordingUpload(uploadId).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    return failFromError(error);
  }
}

/** Remove incomplete objects and their reservations after a failed attempt. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = abandonRecordingUploadsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    let abandoned = 0;
    let deleted = 0;
    let deferred = 0;
    for (const uploadId of parsed.data.uploadIds) {
      const upload = await data.liveDelivery.recordingUpload(uploadId);
      if (!upload || upload.sessionId !== id || upload.uploadedBy !== identity.userId) continue;
      const path = await data.liveDelivery.abandonRecordingUpload(uploadId);
      abandoned += 1;
      try {
        await storage(BUCKET).remove(path);
        await data.liveDelivery.markRecordingUploadDeleted(uploadId);
        deleted += 1;
      } catch (error) {
        // Leave the row abandoned so the scheduled cleanup can retry. Report
        // it honestly instead of counting a deferred deletion as "removed".
        deferred += 1;
        console.error(`[recording] deferred cleanup for ${uploadId}`, error);
      }
    }
    return ok({ abandoned, deleted, deferred });
  } catch (error) {
    return failFromError(error);
  }
}
