import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { updateNoteSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/** Readable signed out, same as the feed — RLS/the RPC's own predicate decides visibility, not this route. */
export async function GET(_request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  try {
    const note = await store().notes.detail(noteId);
    if (!note) return fail("NOT_FOUND", "No such note.", 404);
    return ok(note);
  } catch (error) { return failFromError(error); }
}

/** Author-only — the RPC itself enforces that. */
export async function PATCH(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = updateNoteSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().notes.update(noteId, {
      title: parsed.data.title,
      body: parsed.data.body ?? null,
      vertical: parsed.data.vertical ?? null,
      topicSlug: parsed.data.topicSlug ?? null,
      attachmentPath: parsed.data.attachmentPath ?? null,
      attachmentContentType: parsed.data.attachmentContentType ?? null,
      removeAttachment: parsed.data.removeAttachment,
    });
    return ok(null);
  } catch (error) { return failFromError(error); }
}
