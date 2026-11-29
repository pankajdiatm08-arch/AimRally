import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

const MATERIALS_BUCKET = "session-materials";

/** Generous — a marked answer script or a recording clip is not a 5 MB PDF. */
const MAX_MATERIAL_BYTES = 25 * 1024 * 1024;

/**
 * Session materials tend to be documents and images. Deliberately an
 * ALLOWLIST, not a denylist: a mentor uploading `.html` or `.svg` would be
 * serving active content to their learners from our signed URLs.
 */
const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "text/plain": "txt",
  "text/markdown": "md",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "video/mp4": "mp4",
  "audio/mpeg": "mp3",
  // Recordings and their captions share this same bucket and route (see the
  // recording route's own comment) — a caption sidecar is text, not video.
  "text/vtt": "vtt",
};

/**
 * Put a material into the PRIVATE bucket and hand back its PATH.
 *
 * ⚠️  RETURNS A PATH, NEVER A URL (rule 9). The path is stored against the
 *     session; a short-lived signed URL is issued per download request, so
 *     access ends when permission does rather than when a link is forgotten.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("VALIDATION_FAILED", "Expected a multipart upload.", 422);
  }

  const sessionId = String(form.get("sessionId") ?? "");
  if (!sessionId) {
    return fail("VALIDATION_FAILED", "sessionId is required.", 422, "sessionId");
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return fail("VALIDATION_FAILED", "A file is required.", 422, "file");
  }
  if (file.size === 0) {
    return fail("VALIDATION_FAILED", "That file is empty.", 422, "file");
  }
  if (file.size > MAX_MATERIAL_BYTES) {
    return fail("VALIDATION_FAILED", "Materials must be 25 MB or smaller.", 422, "file");
  }

  const extension = EXTENSIONS[file.type];
  if (!extension) {
    return fail(
      "VALIDATION_FAILED",
      `That file type is not accepted (got ${file.type || "an unknown type"}).`,
      422,
      "file"
    );
  }

  try {
    // ⚠️  Ownership is checked BEFORE anything is written. Uploading first
    //     and authorising afterwards leaves a file in the bucket belonging to
    //     somebody who was refused.
    const session = await store().sessions.summary(sessionId);
    if (!session) return fail("NOT_FOUND", "No such class.", 404);
    if (session.mentorId !== identity.userId) {
      return fail("FORBIDDEN", "Only the mentor who runs this class can add files.", 403);
    }

    // Path includes the session so the bucket stays browsable by a human,
    // and a random segment so one path cannot be guessed from another.
    const storagePath =
      `${sessionId}/${crypto.randomUUID()}.${extension}`;

    await storage(MATERIALS_BUCKET).put({
      path: storagePath,
      body: Buffer.from(await file.arrayBuffer()),
      contentType: file.type,
    });

    return ok({ storagePath, sizeBytes: file.size, contentType: file.type }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
