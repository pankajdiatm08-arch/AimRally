/**
 * 110 — a search becomes a standing pool-forming request.
 *
 * The SQL layer only records data and matches: `check_pool_matches` never
 * sends anything itself, matching every other RPC in this codebase (SQL
 * owns data, TypeScript owns dispatch — same split as
 * `notifyTopicFollowersOfFirstSession`). This is the thin service that
 * does the dispatching.
 */
import { store, type PoolMatch } from "@/lib/db";
import { notify } from "@/lib/notifications/service";

// Feature-flag and ownership checks live in `hold_pool_request` itself —
// this is a thin passthrough, same shape as every other repository call
// in this file. `expiryDays` is honoured only when the admin-configured
// settings allow a learner override; otherwise it is silently ignored in
// favour of the platform default (see 110's own migration comment).
export async function holdPoolRequest(signalId: string, expiryDays: number | null = null): Promise<string> {
  return store().recommendations.holdPoolRequest(signalId, expiryDays);
}

export async function poolRequestSettings() {
  return store().recommendations.poolRequestSettings();
}

export async function cancelPoolRequest(signalId: string): Promise<void> {
  return store().recommendations.cancelPoolRequest(signalId);
}

export async function myPoolRequests() {
  return store().recommendations.myPoolRequests();
}

export async function linkPoolRequestCampaign(signalId: string, campaignId: string): Promise<void> {
  return store().recommendations.linkPoolRequestCampaign(signalId, campaignId);
}

/**
 * Call this right after the CALLER'S OWN signal is promoted via
 * `holdPoolRequest` — never after a plain search. Mutual consent: a
 * search that was never explicitly marked discoverable cannot match or
 * be matched, and `check_pool_matches` itself refuses to run otherwise
 * (see 110's own migration comment) — this function does not re-derive
 * that rule, it relies on the RPC enforcing it.
 *
 * ⚠️  ENTITY ID IS PER (anchor, participant) PAIR, DELIBERATELY. A second,
 *     later match against the SAME anchor is a genuinely new event (a
 *     different person joined) and must notify again — `notify()`'s
 *     idempotency is keyed on (user, event, entity), so reusing just the
 *     anchor's signal id here would silently dedupe every match after the
 *     first.
 */
export async function checkAndNotifyPoolMatches(signalId: string, participantUserId: string): Promise<PoolMatch[]> {
  const matches = await store().recommendations.checkPoolMatches(signalId);
  if (matches.length === 0) return matches;

  const status = await store().recommendations.poolRequestStatus(signalId);
  const queryText = status?.queryText;

  await Promise.all(matches.map(async (match) => {
    const anchorStatus = await store().recommendations.poolRequestStatus(match.anchorSignalId).catch(() => null);
    const matchCount = anchorStatus?.matchCount ?? 1;
    const anchorQueryText = anchorStatus?.queryText ?? queryText;

    await notify({
      userId: match.anchorUserId,
      eventType: "pool_match_found",
      entityId: `pool-match:${match.anchorSignalId}:${participantUserId}`,
      payload: { role: "anchor", matchCount, queryText: anchorQueryText },
    });
    await notify({
      userId: participantUserId,
      eventType: "pool_match_found",
      entityId: `pool-match:${match.anchorSignalId}:${participantUserId}`,
      payload: { role: "participant", queryText: anchorQueryText },
    });
  }));

  return matches;
}
