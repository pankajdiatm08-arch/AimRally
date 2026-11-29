import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { announceNewNote } from "@/lib/mentors/follows";
import { noteFeedQuerySchema, publishNoteSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/** Readable signed out — a shared note link must work for a visitor who never logs in. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = noteFeedQuerySchema.safeParse({
    vertical: url.searchParams.get("vertical"),
    topicSlug: url.searchParams.get("topicSlug"),
    sort: url.searchParams.get("sort") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
  });
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().notes.feed({
      vertical: parsed.data.vertical ?? null,
      topicSlug: parsed.data.topicSlug ?? null,
      sort: parsed.data.sort,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    }));
  } catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireRole(["learner", "mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = publishNoteSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const noteId = await store().notes.publish({
      title: parsed.data.title,
      body: parsed.data.body ?? null,
      vertical: parsed.data.vertical ?? null,
      topicSlug: parsed.data.topicSlug ?? null,
      attachmentPath: parsed.data.attachmentPath ?? null,
      attachmentContentType: parsed.data.attachmentContentType ?? null,
    });

    /*
     * ⚠️  ANNOUNCED AFTER THE NOTE EXISTS, AND NEVER AT ITS EXPENSE.
     *
     *     `void` with a `.catch`: a notification failure must not turn a
     *     successfully published article into an error the author sees,
     *     with the row already written. Rule 7 — fail open on cosmetics.
     *
     *     No-ops unless `enableMentorFollows` is on and somebody follows
     *     this author, so the ordinary path is one cheap read.
     */
    void announceNewNote({
      mentorId: guard.identity.userId,
      noteId,
      noteTitle: parsed.data.title,
    }).catch((e) => {
      console.error("[notes] could not announce to followers", e);
    });

    return ok({ noteId }, 201);
  } catch (error) { return failFromError(error); }
}
