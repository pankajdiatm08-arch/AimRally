import { assertOk, type Client } from "./support";
import type { ExternalEvidence, ExternalResult } from "../types";

type ClientGetter = () => Promise<Client>;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RESOLVER 2 — PERMITTED PUBLIC EVIDENCE
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Search resolves in order: LearnRelay's own graph, then this, then (one
 *  day, behind `enableDeepFind`) a wider query-driven lookup. This layer
 *  reads an index that a human put rows into with a source URL. It makes
 *  no network calls of its own.
 *
 *  ⚠️  QUERY-SCOPED BY CONSTRUCTION. There is no `list()` and there will
 *      not be one. `search_external_entities` takes a term and refuses
 *      anything under three characters, so there is no call shape that
 *      returns the whole index. That is the difference between "search
 *      found somebody relevant" and "here is our list of people".
 */
function toEvidence(raw: Record<string, unknown>): ExternalEvidence {
  return {
    claim: String(raw.claim ?? ""),
    sourceUrl: String(raw.sourceUrl ?? ""),
    sourceType: String(raw.sourceType ?? "public_profile") as ExternalEvidence["sourceType"],
    observedAt: String(raw.observedAt ?? ""),
    confidence: Number(raw.confidence ?? 0),
  };
}

export function externalDiscoveryRepo(client: ClientGetter) {
  return {
    /**
     * People, organisations and communities in permitted public sources
     * that match this query.
     *
     * Returns an empty array rather than throwing when the term is too
     * short or the caller is anonymous — both are ordinary states of a
     * search box, not errors, and the SQL already decides them.
     */
    async search(query: string, limit = 10): Promise<ExternalResult[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("search_external_entities", {
        p_query: query,
        p_limit: limit,
      });
      assertOk(error);

      const payload = (data ?? {}) as { results?: unknown };
      const rows = Array.isArray(payload.results) ? payload.results : [];

      return rows.map((r) => {
        const row = r as Record<string, unknown>;
        const evidence = Array.isArray(row.evidence)
          ? (row.evidence as Record<string, unknown>[]).map(toEvidence)
          : [];
        return {
          id: String(row.id),
          displayName: String(row.display_name ?? row.displayName ?? ""),
          kind: String(row.kind ?? "person") as ExternalResult["kind"],
          headline: (row.headline as string | null) ?? null,
          claimed: row.claimed === true,
          bestConfidence: Number(row.best_confidence ?? row.bestConfidence ?? 0),
          evidence,
        };
      });
    },

    /**
     * The person themselves says "that is me".
     *
     * ⚠️  THE ONLY ROUTE FROM THIS INDEX INTO THE IDENTITY MODEL, and it
     *     requires their own session. `claim_external_entity` has no admin
     *     override on purpose: an admin claiming on somebody's behalf
     *     would manufacture consent, which is worse than having none.
     */
    async claim(entityId: string): Promise<{ claimed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("claim_external_entity", {
        p_entity_id: entityId,
      });
      assertOk(error);
      return { claimed: ((data ?? {}) as { claimed?: boolean }).claimed === true };
    },

    /** Removal on request. `safety` scope, audited, keeps the audit trail. */
    async withdraw(entityId: string, reason: string): Promise<{ withdrawn: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("withdraw_external_entity", {
        p_entity_id: entityId,
        p_reason: reason,
      });
      assertOk(error);
      return { withdrawn: ((data ?? {}) as { withdrawn?: boolean }).withdrawn === true };
    },
  };
}

export type ExternalDiscoveryRepo = ReturnType<typeof externalDiscoveryRepo>;
