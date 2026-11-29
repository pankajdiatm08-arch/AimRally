import { ok, fail, failFromError } from "@/lib/api/response";
import { store } from "@/lib/db";
import { NOTE_ATTACHMENTS_BUCKET, SIGNED_URL_TTL_SECONDS, storage } from "@/lib/storage";

/**
 * The RPC's own visibility predicate (published, or the caller is the
 * author or a safety-scoped admin) decides whether a path comes back at
 * all — this route just turns a path it was allowed to see into a
 * short-lived signed URL. Readable signed out, same as the note itself.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  try {
    const path = await store().notes.attachmentPath(noteId);
    if (!path) return fail("NOT_FOUND", "No such attachment.", 404);
    return ok({ url: await storage(NOTE_ATTACHMENTS_BUCKET).signedUrl(path, SIGNED_URL_TTL_SECONDS) });
  } catch (error) { return failFromError(error); }
}
