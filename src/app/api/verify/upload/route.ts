import { randomUUID } from "crypto";
import { createHash } from "crypto";
import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import {
  ALLOWED_DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, extensionFor, storage,
  verificationDocumentPath,
} from "@/lib/storage";

export const dynamic = "force-dynamic";

const KINDS = new Set(["result", "government_id", "sanction_letter", "admit_card", "work_proof", "certificate", "degree"]);

/**
 * Upload one verification document into the PRIVATE bucket and hand back
 * its path plus content hash.
 *
 * The response is a PATH, never a URL: the client stores the path with the
 * submission, and reviewers get a short-lived signed URL issued per
 * request. Nothing here is world-readable at any point.
 *
 * The sha256 is what makes Feature 41's duplicate-document detection
 * possible. It flags a reused result document for a human; it never
 * auto-rejects anyone.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  // The page sends an unverified person to /settings/phone before it renders
  // this form. Repeat the same prerequisite at this direct upload endpoint:
  // a forged request must not leave private evidence in storage when the
  // later submission endpoint would necessarily refuse it.
  const profile = await store().identity.getProfile(identity.userId);
  if (!profile?.phoneVerified) {
    return fail(
      "PHONE_VERIFICATION_REQUIRED",
      "Verify your phone number before uploading mentor documents.",
      403,
      "phone",
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("VALIDATION_FAILED", "Expected a multipart upload.", 422);
  }

  const kind = String(form.get("kind") ?? "");
  if (!KINDS.has(kind)) {
    return fail("VALIDATION_FAILED", `kind must be one of: ${[...KINDS].join(", ")}`, 422, "kind");
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return fail("VALIDATION_FAILED", "A file is required.", 422, "file");
  }
  if (file.size === 0) {
    return fail("VALIDATION_FAILED", "That file is empty.", 422, "file");
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return fail("VALIDATION_FAILED", "Documents must be 5 MB or smaller.", 422, "file");
  }

  const extension = extensionFor(file.type);
  if (!extension) {
    return fail(
      "VALIDATION_FAILED",
      `Upload a PDF, JPEG or PNG (got ${file.type || "an unknown type"}).`,
      422,
      "file"
    );
  }

  const body = await file.arrayBuffer();
  const sha256 = createHash("sha256").update(Buffer.from(body)).digest("hex");

  // Per-upload folder: a resubmission never silently overwrites the
  // document a previous review was based on.
  const path = verificationDocumentPath({
    userId: identity.userId,
    submissionId: randomUUID(),
    kind,
    extension,
  });

  try {
    await storage().put({ path, body, contentType: file.type });
    return ok({ kind, storagePath: path, sha256 }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
