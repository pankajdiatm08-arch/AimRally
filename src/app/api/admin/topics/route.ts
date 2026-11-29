import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { topicModerationSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Block or unblock a topic (safety scope).
 *
 * `block_topic`/`unblock_topic` (032) both require a reason and enforce the
 * scope independently — this route only carries the arguments. There is no
 * "approve" action: a topic is active and usable the moment it is created
 * (032's "usable immediately, reviewed after"), so one that is fine needs
 * nothing from an admin at all — only BLOCK changes anything.
 */
export async function POST(req: Request) {
  const guard = await requireScope("safety");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = topicModerationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { slug, action, reason } = parsed.data;

  try {
    const data = store();
    if (action === "block") {
      const result = await data.community.blockTopic(slug, reason);
      return ok({ status: "blocked", ...result });
    }
    await data.community.unblockTopic(slug, reason);
    return ok({ status: "active" });
  } catch (e) {
    return failFromError(e);
  }
}
