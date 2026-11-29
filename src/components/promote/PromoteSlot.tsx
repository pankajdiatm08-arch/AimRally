/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — THE ONE THING THE POOL PAGE MOUNTS FOR PROMOTE
 * ═══════════════════════════════════════════════════════════════════════
 *  The pool page renders this behind its own `enablePromoteChannels` check,
 *  so with the flag off it is not even invoked. It checks the flag again
 *  anyway — this file must be safe to mount anywhere.
 *
 *    flag off                      → nothing at all
 *    flag on, not the organiser    → the invisible `?src=` beacon only
 *    flag on, the organiser        → the Promote panel (no beacon: their
 *                                    own visits are not attribution)
 *
 *  The organiser check here only decides what to RENDER. Postgres decides
 *  what is ALLOWED: `promote_board` refuses anyone else, and if it refuses
 *  (or fails for any reason) the panel is simply absent — fail closed.
 */
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { isOrganizerOf, poolIsOver, type OrganisedPool } from "@/lib/promote/organizer";
import { PROMOTE_FLAG } from "@/lib/promote/vocabulary";
import { CONNECTION_PLATFORMS, PROMOTE_CONNECTIONS_FLAG } from "@/lib/promote/connections/vocabulary";
import { connectorFor } from "@/lib/promote/connections/registry";
import { promoteInsightsFor } from "@/lib/promote/insights/server";
import { PROMOTE_INSIGHTS_FLAG } from "@/lib/promote/insights/vocabulary";
import PromotePanel from "./PromotePanel";
import PromoteConnectionsPanel, { type PlatformAvailability } from "./PromoteConnectionsPanel";
import PromoteInsightsPanel from "./PromoteInsightsPanel";
import PromoteVisitBeacon from "./PromoteVisitBeacon";

export default async function PromoteSlot({
  campaign,
}: {
  campaign: OrganisedPool & { id: string; verticalKey: string };
}) {
  const config = await getConfig();
  if (config.flags[PROMOTE_FLAG] !== true) return null;

  const identity = await getIdentity();
  if (!isOrganizerOf(campaign, identity?.userId)) {
    return <PromoteVisitBeacon campaignId={campaign.id} />;
  }
  if (poolIsOver(campaign.status)) return null;

  const board = await store().promote.board(campaign.id, false).catch(() => null);
  if (!board || !board.canManage) return null;

  /*
   * 237. A SEPARATE section, after the panel and only with its own flag on,
   * so with that flag off this component renders exactly what it did. A
   * refusal or failure reading it leaves the section out (fail closed).
   */
  const connections = config.flags[PROMOTE_CONNECTIONS_FLAG] === true
    ? await store().promoteConnections.board(campaign.id).catch(() => null)
    : null;
  const availability = connections
    ? (Object.fromEntries(
        CONNECTION_PLATFORMS.map((p) => {
          const connector = connectorFor(p);
          return [p, { available: connector.available, mode: connector.mode }];
        }),
      ) as PlatformAvailability)
    : null;

  /*
   * 246. The same rule: its own section, only with its own flag on, left out
   * on any refusal or failure.
   */
  const insights = config.flags[PROMOTE_INSIGHTS_FLAG] === true
    ? await promoteInsightsFor(campaign.id).catch(() => null)
    : null;

  return (
    <>
      <PromotePanel
        initial={board}
        trackLabel={verticalLabel(config.verticals, campaign.verticalKey) || "this track"}
      />
      {connections && availability && (
        <PromoteConnectionsPanel campaignId={campaign.id} initial={connections} availability={availability} />
      )}
      {insights && <PromoteInsightsPanel insights={insights} />}
    </>
  );
}
