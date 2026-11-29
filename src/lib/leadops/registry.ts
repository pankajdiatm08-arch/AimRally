/**
 * The connector registry — a CLOSED set, not an open plugin point.
 *
 * ⚠️  ADDING A CONNECTOR IS A MIGRATION, NOT AN IMPORT.
 *
 *     `lead_sources.connector` is CHECK-constrained in 215, so a source
 *     naming a connector that is not in that list cannot be stored. This
 *     map and that constraint have to agree, and the constraint wins.
 *     That is deliberate: a registry anybody can `register()` into at
 *     runtime is how an unauthorised source arrives without review, and
 *     "if a source cannot be reached through an authorised API, an
 *     approved export or a signed webhook, it does not get a connector"
 *     is a rule that needs somewhere to actually live.
 *
 *  The three INBOUND kinds (`telegram_bot`, `whatsapp_inbound`,
 *  `signed_webhook`) and `authorized_export` are absent on purpose: there
 *  is nothing to pull. They arrive at a webhook route or an upload and
 *  are translated by `./connectors/inbound.ts`.
 */
import { RedditSearchConnector } from "./connectors/reddit";
import { YouTubeCommentsConnector } from "./connectors/youtube";
import type { LeadConnector, LeadConnectorKind } from "./types";

const PULL_CONNECTORS: ReadonlyMap<LeadConnectorKind, LeadConnector> = new Map<
  LeadConnectorKind,
  LeadConnector
>([
  ["youtube_comments", new YouTubeCommentsConnector()],
  ["reddit_search", new RedditSearchConnector()],
]);

/** Kinds that arrive by push rather than by pull. */
export const INBOUND_CONNECTORS: ReadonlyArray<LeadConnectorKind> = [
  "telegram_bot",
  "whatsapp_inbound",
  "signed_webhook",
  "authorized_export",
];

export function isInbound(kind: LeadConnectorKind): boolean {
  return INBOUND_CONNECTORS.includes(kind);
}

/** Null rather than a throw: a caller running several sources should skip one it cannot pull, not abandon the run. */
export function pullConnector(kind: LeadConnectorKind): LeadConnector | null {
  return PULL_CONNECTORS.get(kind) ?? null;
}
