/**
 * Campaign-reach is one marketplace-wide fact, not a personalised feature.
 *
 * The write happens while somebody else is viewing a pool and the read
 * happens while its creator manages it. Resolving the switch for either
 * person's active role would make the two sides disagree, so it follows the
 * platform-wide `rollout = all` convention used by pool-partner choice.
 */
import { DB_CONFIGURED, serviceStore } from "@/lib/db";
import { platformFlagOn, type AiFlagRow } from "@/lib/ai/flags";

export const CAMPAIGN_CREATOR_INSIGHTS_FLAG = "enableCampaignCreatorInsights";

const CACHE_MS = 5_000;
let cached: { at: number; enabled: boolean } | null = null;

/**
 * OFF is the only safe answer when configuration cannot be read. The database
 * RPCs repeat this check as their authority; this helper only decides whether
 * the browser is offered a beacon or a private Views card.
 */
export async function campaignCreatorInsightsOn(): Promise<boolean> {
  if (!DB_CONFIGURED) return false;
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.enabled;

  let enabled = false;
  try {
    const flags = await serviceStore().config.listFlags();
    const rows = new Map<string, AiFlagRow>(flags.map((flag) => [flag.key, {
      key: flag.key,
      enabled: flag.enabled === true,
      rollout: flag.rollout,
      parentKey: flag.parentKey,
    }]));
    // This switch deliberately has no parent: the database treats a parent
    // as disabled so a partial hierarchy can never start recording views.
    const root = rows.get(CAMPAIGN_CREATOR_INSIGHTS_FLAG);
    enabled = root?.parentKey == null
      && platformFlagOn(CAMPAIGN_CREATOR_INSIGHTS_FLAG, rows);
  } catch (error) {
    console.error(
      "[campaign-insights] flag read failed - campaign reach stays off",
      error instanceof Error ? error.message : error,
    );
  }

  cached = { at: Date.now(), enabled };
  return enabled;
}
