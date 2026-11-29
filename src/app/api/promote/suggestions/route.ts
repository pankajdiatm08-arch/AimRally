/**
 * 228 — suggest a public place for the catalog. It lands PENDING: nobody
 * else sees it until a platform admin approves it, and the suggestion is
 * written to the audit log.
 */
import { failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { suggestChannelSchema } from "@/lib/promote/schemas";
import { promoteFail, promoteGate } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const gate = await promoteGate();
  if (!gate.ok) return gate.response;

  const parsed = suggestChannelSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const suggestion = await store().promote.suggest(parsed.data);
    return ok({ suggestion }, 201);
  } catch (error) {
    return promoteFail(error, {
      CONFLICT: "That place is already listed or waiting for review — no need to suggest it again.",
    });
  }
}
