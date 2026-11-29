import { ok, fail, failFromError } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { avatarUrlFor, myAvatars } from "@/lib/media/service";
import {
  ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, MEDIA_BUCKET, imageExtensionFor, mediaAssetPath, storage,
} from "@/lib/storage";

/**
 * What state is this person's photograph in?
 *
 * ⚠️  RETURNS THE REJECTION REASON. THAT IS THE POINT OF THE ENDPOINT.
 *
 *     A refused photograph that simply disappears reads as a bug, and the
 *     person re-uploads the same image — so the reviewer's sentence is sent
 *     back here and shown. Only the most recent attempt: a list of every
 *     refusal is a record of being told off, not something anybody needs.
 *
 *     `storagePath` is deliberately NOT in the payload. It is an object key,
 *     it is useless to a browser, and a key in a JSON response is a key
 *     somebody eventually renders into an `src`.
 */
export async function GET() {
  const guard = await requireAuth();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const enabled = await isEnabled("enableProfilePhotos");
  if (!enabled) return ok({ enabled: false, current: null, latest: null });

  const [assets, url, profile] = await Promise.all([
    myAvatars(guard.identity.userId),
    avatarUrlFor(guard.identity.userId),
    // The name and id drive the lettermark, which is what this screen shows
    // for every state except "approved". Sent from here so the editor makes
    // one request rather than two that can disagree with each other.
    (await store()).identity.getProfile(guard.identity.userId),
  ]);

  const latest = assets[0] ?? null;
  return ok({
    enabled: true,
    userId: guard.identity.userId,
    name: profile?.fullName ?? "You",
    current: url,
    latest: latest
      ? {
          id: latest.id,
          moderationStatus: latest.moderationStatus,
          rejectionReason: latest.rejectionReason,
          createdAt: latest.createdAt,
        }
      : null,
  });
}

/**
 * Upload a profile photograph. It does not appear until a human approves it.
 *
 * ⚠️  THE OBJECT IS WRITTEN BEFORE THE ROW, AND THE ID IS MINTED HERE.
 *
 *     The key must contain the asset id to be immutable, and the id must
 *     therefore exist before the bytes are written — so this mints a UUID,
 *     writes to `media/avatars/{userId}/{assetId}/original.{ext}`, and only
 *     then registers the row.
 *
 *     If registration fails the object is deleted, so a failed upload does
 *     not leave an unreferenced blob paid for forever. If THAT delete also
 *     fails the object is orphaned — acceptable, because an orphan under a
 *     key no row references is invisible to every reader, whereas the
 *     opposite order (row first) would give a `pending` row pointing at
 *     bytes that do not exist, which a reviewer would open and see nothing.
 */
export async function POST(req: Request) {
  const guard = await requireAuth();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  // Fails closed: an unreadable flag means no upload, not an open door.
  if (!(await isEnabled("enableProfilePhotos"))) {
    return fail("FEATURE_DISABLED", "Profile photographs are not switched on.", 403);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("VALIDATION_FAILED", "Expected a multipart upload.", 422);
  }

  const file = form.get("file");
  if (!(file instanceof File)) return fail("VALIDATION_FAILED", "Choose an image.", 422, "file");
  if (file.size === 0) return fail("VALIDATION_FAILED", "That file is empty.", 422, "file");
  if (file.size > MAX_IMAGE_BYTES) {
    return fail("VALIDATION_FAILED", "A photograph must be 5 MB or smaller.", 422, "file");
  }

  const extension = imageExtensionFor(file.type);
  if (!extension) {
    return fail(
      "VALIDATION_FAILED",
      `Upload a JPEG, PNG or WebP image (got ${file.type || "an unknown type"}). Allowed: ${ALLOWED_IMAGE_TYPES.join(", ")}`,
      422,
      "file"
    );
  }

  const assetId = crypto.randomUUID();
  const path = mediaAssetPath({
    kind: "avatar",
    userId: guard.identity.userId,
    assetId,
    extension,
  });

  try {
    const body = await file.arrayBuffer();
    await storage(MEDIA_BUCKET).put({ path, body, contentType: file.type });

    try {
      const { assetId: registeredId } = await (await store()).media.register({
        assetId,
        kind: "avatar",
        storagePath: path,
        contentType: file.type,
        fileSize: file.size,
      });
      return ok({ assetId: registeredId, moderationStatus: "pending" }, 201);
    } catch (registerError) {
      await storage(MEDIA_BUCKET).remove(path).catch(() => {});
      throw registerError;
    }
  } catch (error) {
    return failFromError(error);
  }
}
