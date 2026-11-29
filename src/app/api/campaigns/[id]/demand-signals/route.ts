/**
 * 235 — a pool's demand signals: read the board, add a post.
 *
 * Signed out → 401. Flag off → the shared "not available". Anyone who is not
 * this pool's organiser (or platform staff) → 403 from Postgres, which is the
 * authority; this route only refuses early where it can.
 *
 * Adding runs the whole pipeline here — link, privacy, language, match,
 * relevance — and only a post that passes is sent to `demand_signal_add`,
 * which re-checks its shape. A post about something else is refused with
 * NOT_RELEVANT and the reason, not stored with a low score.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { demandConnectors } from "@/lib/demandSignals/connectors/registry";
import { matchedOn } from "@/lib/demandSignals/match";
import { prepareSignalWithAi } from "@/lib/demandSignals/pipeline";
import { describeRemoved } from "@/lib/demandSignals/privacy";
import { addSignalSchema, campaignIdSchema } from "@/lib/demandSignals/schemas";
import { demandAi, demandFail, demandGate, poolContext } from "@/lib/demandSignals/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await demandGate();
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);

  try {
    const board = await store().demandSignals.board(campaignId.data);
    const pool = await poolContext(campaignId.data);
    return ok({
      board,
      matchedOn: pool ? matchedOn(pool.understanding) : [],
      poolLanguageRule: pool?.understanding.languageRule ?? null,
      vocabulary: pool ? { degraded: pool.vocabulary.degraded, size: pool.vocabulary.size } : null,
      connectors: demandConnectors().map((c) => ({ key: c.key, label: c.label, credentialFields: c.credentialFields })),
    });
  } catch (error) {
    return demandFail(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await demandGate();
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);
  const parsed = addSignalSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const pool = await poolContext(campaignId.data);
    if (!pool) return fail("NOT_FOUND", "That pool does not exist.", 404);
    if (pool.vocabulary.degraded) {
      return fail("VOCABULARY_UNAVAILABLE", "Matching is unavailable for a moment. Nothing was saved — try again shortly.", 503);
    }
    const outcome = await prepareSignalWithAi(
      { url: parsed.data.url ?? null, platform: parsed.data.platform ?? null, text: parsed.data.text, postedAt: parsed.data.postedAt ?? null },
      pool.understanding,
      pool.title,
      pool.vocabulary,
      { ai: demandAi(), synonyms: pool.synonyms },
    );
    if (!outcome.ok) {
      return Response.json(
        { ok: false, error: { code: outcome.code, message: outcome.message, ...(outcome.detail ? { detail: outcome.detail } : {}) } },
        { status: outcome.status },
      );
    }
    const saved = await store().demandSignals.add(campaignId.data, outcome.signal.row);
    return ok(
      {
        created: saved.created,
        signal: saved.signal,
        removed: outcome.signal.removed,
        removedNotice: describeRemoved(outcome.signal.removed),
        truncated: outcome.signal.truncated,
      },
      saved.created ? 201 : 200,
    );
  } catch (error) {
    return demandFail(error);
  }
}
