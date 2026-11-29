import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { commentOnNoteSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/** Readable signed out, same as the note itself. */
export async function GET(_request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  try {
    return ok(await store().notes.comments(noteId));
  } catch (error) { return failFromError(error); }
}

export async function POST(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  const guard = await requireRole(["learner", "mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = commentOnNoteSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const commentId = await store().notes.comment(noteId, parsed.data.body);
    return ok({ commentId }, 201);
  } catch (error) { return failFromError(error); }
}
