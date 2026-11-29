import { fail, failFromError, failValidation, ok,failDisabled } from "@/lib/api/response";
import { cohortSpaceMutationSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

async function allowed() {
  return (await isEnabled("enableCohorts")) && (await isEnabled("enableCohortSpaces"));
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await allowed())) return failDisabled();
  const { id } = await params;
  const postId = new URL(req.url).searchParams.get("postId");

  try {
    const data = store();
    if (postId) return ok({ replies: await data.cohortSpaces.replies(postId) });
    return ok({
      posts: await data.cohortSpaces.posts(id),
      notes: await data.cohortSpaces.notes(id),
    });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await allowed())) return failDisabled();
  const parsed = cohortSpaceMutationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await params;

  try {
    const spaces = store().cohortSpaces;
    switch (parsed.data.action) {
      case "createPost":
        return ok(await spaces.createPost({
          cohortId: id,
          kind: parsed.data.kind,
          body: parsed.data.body,
          resourceUrl: parsed.data.resourceUrl ?? null,
        }), 201);
      case "reply":
        return ok(await spaces.reply(parsed.data.postId, parsed.data.body), 201);
      case "saveNote":
        if (parsed.data.format === "code" && !(await isEnabled("enableCohortCodePads"))) {
          return failDisabled();
        }
        return ok(await spaces.saveNote({
          cohortId: id,
          noteId: parsed.data.noteId ?? null,
          title: parsed.data.title,
          content: parsed.data.content,
          expectedVersion: parsed.data.expectedVersion ?? null,
          format: parsed.data.format,
          language: parsed.data.format === "code" ? parsed.data.language ?? null : null,
        }));
      case "moderate":
        await spaces.moderate(parsed.data.kind, parsed.data.id, parsed.data.reason);
        return ok({ moderated: true });
    }
  } catch (error) {
    return failFromError(error);
  }
}
