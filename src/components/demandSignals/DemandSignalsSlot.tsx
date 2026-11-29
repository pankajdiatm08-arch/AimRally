/**
 * 235 — the one thing the pool page mounts for demand signals.
 *
 * The page renders this behind its own `enableCampaignDemandSignals` check;
 * this checks the flag again so it is safe to mount anywhere.
 *
 *   flag off                → nothing
 *   flag on, not organiser  → nothing (signals are the organiser's own)
 *   flag on, organiser      → "People asking for this"
 *
 * Postgres decides what is allowed: `demand_signals_board` refuses anyone
 * else, and on any refusal the panel is simply absent — fail closed.
 */
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { demandConnectors } from "@/lib/demandSignals/connectors/registry";
import { matchedOn } from "@/lib/demandSignals/match";
import { poolContext } from "@/lib/demandSignals/server";
import { DEMAND_SIGNALS_FLAG } from "@/lib/demandSignals/vocabulary";
import DemandSignalsPanel from "./DemandSignalsPanel";

type Pool = { id: string; originatorId: string; mentorId: string | null; status: string };

export default async function DemandSignalsSlot({ campaign }: { campaign: Pool }) {
  const config = await getConfig();
  if (config.flags[DEMAND_SIGNALS_FLAG] !== true) return null;
  const identity = await getIdentity();
  if (!identity) return null;
  const organiser =
    campaign.originatorId === identity.userId ||
    (campaign.mentorId === identity.userId && campaign.status === "mentor_accepted");
  if (!organiser) return null;

  const board = await store().demandSignals.board(campaign.id).catch(() => null);
  if (!board || !board.canManage) return null;
  const pool = await poolContext(campaign.id).catch(() => null);

  return (
    <DemandSignalsPanel
      initial={board}
      matchedOn={pool ? matchedOn(pool.understanding) : []}
      connectors={demandConnectors().map((c) => ({ key: c.key, label: c.label, credentialFields: [...c.credentialFields] }))}
    />
  );
}
