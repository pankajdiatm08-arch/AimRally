/**
 * 237 — "Share this pool to my channel".
 *
 * The organiser's own session authorises it in Postgres (they own the
 * connection, they organise the pool, both flags are on, the hourly limits,
 * the idempotency key); the server then posts through the stored credential
 * and records what the platform answered. The same key twice — a double
 * click, a retry — is the same share, and posts once.
 *
 * The response carries the post that went out and the platform's id for it.
 * It never carries the credential or the reference to it.
 */
import { failValidation, ok } from "@/lib/api/response";
import { connectionIdSchema, shareSchema } from "@/lib/promote/connections/schemas";
import { connectionsFail, connectionsGate, shareFailure } from "@/lib/promote/connections/server";
import { shareToConnection } from "@/lib/promote/connections/service";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ connectionId: string }> }) {
  const gate = await connectionsGate();
  if (!gate.ok) return gate.response;

  const { connectionId } = await ctx.params;
  const id = connectionIdSchema.safeParse(connectionId);
  if (!id.success) return failValidation(id.error);
  const parsed = shareSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const outcome = await shareToConnection({
      connectionId: id.data,
      campaignId: parsed.data.campaignId,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    if (!outcome.replayed && outcome.errorCode) return shareFailure(outcome.errorCode);
    // The platform's post per language is data the browser does not need.
    const { templates: _templates, ...share } = outcome.share;
    void _templates;
    return ok({ ...outcome, share }, outcome.replayed ? 200 : 201);
  } catch (error) {
    return connectionsFail(error);
  }
}
