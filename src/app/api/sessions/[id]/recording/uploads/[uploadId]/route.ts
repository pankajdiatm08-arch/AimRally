import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { LOCAL_DB, store } from "@/lib/db";
import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";
const BUCKET = "session-materials";

type Context = { params: Promise<{ id: string; uploadId: string }> };

async function ownedUpload(id: string, uploadId: string, userId: string) {
  const upload = await store().liveDelivery.recordingUpload(uploadId);
  if (!upload || upload.sessionId !== id || upload.uploadedBy !== userId) return null;
  return upload;
}

/** Local lower-environment streaming upload. Production uploads bypass Next.js. */
export async function PUT(req: Request, { params }: Context) {
  const { id, uploadId } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  /**
   * ⚠️  `LOCAL_DB`, NOT `DB_DRIVER !== "mock"`.
   *
   *     This route's own docstring says "local lower-environment streaming
   *     upload" — and `pglite` IS a local lower environment. Testing for the
   *     CSV mock specifically made it answer `404 No such endpoint` on the
   *     driver the test suites actually use, so a recording could not be
   *     uploaded there at all.
   */
  if (!LOCAL_DB) return fail("NOT_FOUND", "No such endpoint.", 404);

  try {
    const upload = await ownedUpload(id, uploadId, identity.userId);
    if (!upload) return fail("NOT_FOUND", "No such upload.", 404);
    if (upload.status !== "reserved") return fail("UPLOAD_NOT_READY", "This upload is not awaiting bytes.", 409);
    if (!req.body) return fail("VALIDATION_FAILED", "The file body is missing.", 422);

    const contentType = (req.headers.get("content-type") ?? "").split(";")[0]!.trim();
    const rawContentLength = req.headers.get("content-length");
    const contentLength = rawContentLength == null ? null : Number(rawContentLength);
    if (contentType !== upload.contentType ||
        (contentLength != null && contentLength !== upload.sizeBytes)) {
      return fail("UPLOAD_METADATA_MISMATCH", "The uploaded file does not match its reservation.", 409);
    }

    await storage(BUCKET).putStream({
      path: upload.storagePath,
      body: req.body,
      contentType,
    });
    const actual = await storage(BUCKET).stat(upload.storagePath);
    if (actual.contentType !== upload.contentType || actual.sizeBytes !== upload.sizeBytes) {
      const data = store();
      await data.liveDelivery.abandonRecordingUpload(uploadId).catch(() => undefined);
      const removed = await storage(BUCKET).remove(upload.storagePath)
        .then(() => true)
        .catch(() => false);
      if (removed) {
        await data.liveDelivery.markRecordingUploadDeleted(uploadId).catch(() => undefined);
      }
      return fail(
        "UPLOAD_METADATA_MISMATCH",
        "The stored file does not match its upload reservation.",
        409
      );
    }
    await store().liveDelivery.completeRecordingUpload(
      uploadId,
      actual.contentType,
      actual.sizeBytes
    );
    return ok({ uploadId, storagePath: upload.storagePath });
  } catch (error) {
    return failFromError(error);
  }
}

/** Confirm a completed direct TUS upload by reading exact storage metadata. */
export async function PATCH(_req: Request, { params }: Context) {
  const { id, uploadId } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    const upload = await ownedUpload(id, uploadId, identity.userId);
    if (!upload) return fail("NOT_FOUND", "No such upload.", 404);
    const actual = await storage(BUCKET).stat(upload.storagePath);
    if (actual.contentType !== upload.contentType || actual.sizeBytes !== upload.sizeBytes) {
      const data = store();
      await data.liveDelivery.abandonRecordingUpload(uploadId).catch(() => undefined);
      const removed = await storage(BUCKET).remove(upload.storagePath)
        .then(() => true)
        .catch(() => false);
      if (removed) {
        await data.liveDelivery.markRecordingUploadDeleted(uploadId).catch(() => undefined);
      }
      return fail(
        "UPLOAD_METADATA_MISMATCH",
        "The stored file does not match its upload reservation.",
        409
      );
    }
    await store().liveDelivery.completeRecordingUpload(
      uploadId,
      actual.contentType,
      actual.sizeBytes
    );
    return ok({ uploadId, storagePath: upload.storagePath });
  } catch (error) {
    return failFromError(error);
  }
}
