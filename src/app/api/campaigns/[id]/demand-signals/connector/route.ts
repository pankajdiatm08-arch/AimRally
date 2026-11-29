/**
 * 235 — bring posts in through an official API the organiser holds
 * credentials for.
 *
 * ⚠️  THE CREDENTIALS ARE USED FOR THIS ONE CALL AND NEVER STORED, LOGGED OR
 *     RETURNED. They are not in the response, not in the run summary, not in
 *     the audit row. There is no column anywhere that could hold one.
 *
 * Each source is read on its own; a failed source is reported and the run is
 * PARTIAL, never "all succeeded". Every post goes through the same pipeline
 * as a pasted one; posts that are not relevant, or still carry contact
 * details, are counted and not stored.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { demandConnector } from "@/lib/demandSignals/connectors/registry";
import { runConnector } from "@/lib/demandSignals/connectors/run";
import { prepareSignalWithAi, type SignalRow } from "@/lib/demandSignals/pipeline";
import { campaignIdSchema, connectorRunSchema } from "@/lib/demandSignals/schemas";
import { demandAi, demandFail, demandGate, poolContext } from "@/lib/demandSignals/server";
import { DEMAND_LIMITS } from "@/lib/demandSignals/vocabulary";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await demandGate();
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);
  const parsed = connectorRunSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const connector = demandConnector(parsed.data.provider);
  if (!connector) return fail("NOT_FOUND", "That source is not available on this server.", 404);

  try {
    // Authority first: a stranger learns nothing about the run, and no
    // provider is called on their behalf.
    await store().demandSignals.board(campaignId.data);
    const pool = await poolContext(campaignId.data);
    if (!pool) return fail("NOT_FOUND", "That pool does not exist.", 404);
    if (pool.vocabulary.degraded) {
      return fail("VOCABULARY_UNAVAILABLE", "Matching is unavailable for a moment. Nothing was fetched — try again shortly.", 503);
    }

    const run = await runConnector({
      connector,
      credentials: parsed.data.credentials,
      sources: parsed.data.sources,
      query: parsed.data.query,
      maxPosts: DEMAND_LIMITS.connectorMaxPosts,
    });

    const rows: SignalRow[] = [];
    let notRelevant = 0;
    let refused = 0;
    const ai = demandAi();
    for (const post of run.posts) {
      const outcome = await prepareSignalWithAi(
        { url: post.url, platform: post.platform ?? null, text: post.text, postedAt: post.postedAt ?? null },
        pool.understanding,
        pool.title,
        pool.vocabulary,
        { ai, synonyms: pool.synonyms },
      );
      if (outcome.ok) rows.push(outcome.signal.row);
      else if (outcome.code === "NOT_RELEVANT") notRelevant += 1;
      else refused += 1;
    }

    const result = await store().demandSignals.importBatch(campaignId.data, "connector", connector.key, rows, {
      received: run.posts.length,
      notRelevant,
      refused,
      sourceResults: run.sourceResults,
    });
    return ok({ run: result });
  } catch (error) {
    return demandFail(error);
  }
}
