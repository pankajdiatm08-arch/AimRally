import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { voteNoteSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function POST(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  const guard = await requireRole(["learner", "mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = voteNoteSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().notes.vote(noteId, parsed.data.vote);
    return ok(null);
  } catch (error) { return failFromError(error); }
}
