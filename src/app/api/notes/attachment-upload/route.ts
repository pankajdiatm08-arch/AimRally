import { ok, fail, failFromError } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import {
  ALLOWED_DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, NOTE_ATTACHMENTS_BUCKET, extensionFor,
  noteAttachmentPath, storage,
} from "@/lib/storage";

/**
 * Upload an optional note attachment (a photographed handwritten page
 * counts) into the private bucket and hand back its path — never a URL.
 * The path is attached to a note afterwards via `POST /api/notes`; this
 * route knows nothing about which note it will end up on.
 */
export async function POST(req: Request) {
  const guard = await requireRole(["learner", "mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("VALIDATION_FAILED", "Expected a multipart upload.", 422);
  }

  const file = form.get("file");
  if (!(file instanceof File)) return fail("VALIDATION_FAILED", "A file is required.", 422, "file");
  if (file.size === 0) return fail("VALIDATION_FAILED", "That file is empty.", 422, "file");
  if (file.size > MAX_DOCUMENT_BYTES) return fail("VALIDATION_FAILED", "Attachments must be 5 MB or smaller.", 422, "file");

  const extension = extensionFor(file.type);
  if (!extension) {
    return fail(
      "VALIDATION_FAILED",
      `Upload a PDF, JPEG or PNG (got ${file.type || "an unknown type"}). Allowed: ${ALLOWED_DOCUMENT_TYPES.join(", ")}`,
      422,
      "file"
    );
  }

  const path = noteAttachmentPath({ userId: guard.identity.userId, extension });

  try {
    const body = await file.arrayBuffer();
    await storage(NOTE_ATTACHMENTS_BUCKET).put({ path, body, contentType: file.type });
    return ok({ storagePath: path, contentType: file.type }, 201);
  } catch (error) {
    return failFromError(error);
  }
}
