/**
 * 228 — add one of the organiser's own channels. A LINK, nothing more: a
 * name, an https address, a kind and optional tags. No account, no login,
 * no token — there is no field that could hold one.
 */
import { failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { addMyChannelSchema } from "@/lib/promote/schemas";
import { promoteFail, promoteGate } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const gate = await promoteGate();
  if (!gate.ok) return gate.response;

  const parsed = addMyChannelSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const channel = await store().promote.addMyChannel(parsed.data);
    return ok({ channel }, 201);
  } catch (error) {
    return promoteFail(error, { CONFLICT: "That address is already on your list." });
  }
}
