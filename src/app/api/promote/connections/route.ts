/**
 * 237 — the organiser's connected channels.
 *
 *   GET   ?campaignId=…  their connections, each platform's copy (data), and
 *                        whether this server posts for real or as a dry run.
 *   POST  connect one. The credential is checked with the platform, kept in
 *         the secret store, and never returned — the response describes the
 *         connection, not the token.
 *
 * Signed out → 401. Either flag off → the shared "not available".
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { CONNECTION_PLATFORMS } from "@/lib/promote/connections/vocabulary";
import { connectorFor } from "@/lib/promote/connections/registry";
import { boardQuerySchema, connectSchema } from "@/lib/promote/connections/schemas";
import { allowConnectAttempt, connectionsFail, connectionsGate } from "@/lib/promote/connections/server";
import { connectChannel } from "@/lib/promote/connections/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const gate = await connectionsGate();
  if (!gate.ok) return gate.response;

  const query = boardQuerySchema.safeParse({ campaignId: new URL(req.url).searchParams.get("campaignId") ?? undefined });
  if (!query.success) return failValidation(query.error);

  try {
    const board = await store().promoteConnections.board(query.data.campaignId ?? null);
    const availability = Object.fromEntries(
      CONNECTION_PLATFORMS.map((p) => {
        const connector = connectorFor(p);
        return [p, { available: connector.available, mode: connector.mode }];
      }),
    );
    return ok({ board, availability });
  } catch (error) {
    return connectionsFail(error);
  }
}

export async function POST(req: Request) {
  const gate = await connectionsGate();
  if (!gate.ok) return gate.response;

  const parsed = connectSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  // Only an attempt that will reach the platform counts: the limiter exists
  // so the route cannot be used as a token oracle, and a platform with no
  // connector contacts nobody (found by S4-N11, 5 Oct 2026).
  if (connectorFor(parsed.data.platform).available && !allowConnectAttempt(gate.userId)) {
    return fail("RATE_LIMITED", "Too many attempts. Wait a few minutes and try again.", 429);
  }

  try {
    const { connection, dryRun } = await connectChannel(gate.userId, parsed.data);
    return ok({ connection, dryRun }, 201);
  } catch (error) {
    return connectionsFail(error);
  }
}
