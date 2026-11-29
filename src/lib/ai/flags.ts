/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE AI SWITCHES, READ PLATFORM-WIDE — THE WAY THE SWEEPS READ FLAGS
 * ═══════════════════════════════════════════════════════════════════════
 *  enableAiUnderstanding                  master — off means no AI anywhere
 *    ├─ enableAiSearchUnderstanding       expand_query
 *    └─ enableAiDemandUnderstanding       understand_post, match_campaign
 *
 *  ⚠️  NO VIEWER. The layer runs for signed-out searches and for background
 *      sweeps, where there is nobody to resolve a flag FOR, so it reads the
 *      rows through `serviceStore().config.listFlags()` exactly as
 *      `/api/cron/campaign-sweep` reads `enableRecommendationDigests`: on
 *      means `rollout = 'all'` (which is what derives `enabled`), and a child
 *      is suppressed by any ancestor that is off — the resolver's hierarchy
 *      rule (169), walked to the same ten-level bound. The audience switches
 *      do not apply here, and `listed` is off: a list names people, and a
 *      platform read has none.
 *
 *  ⚠️  FAILS CLOSED. A read that throws — no service key, no database —
 *      answers OFF for every task, and is not cached, so the next call asks
 *      again. Cached 5s otherwise, like `getConfig()`.
 */
import { serviceStore } from "@/lib/db";
import { platformFlagOn, type PlatformFlagRow } from "@/lib/config/flags";
import type { AiTask } from "./contract";
import { AI_MASTER_FLAG, AI_TASK_FLAG } from "./tasks";

/** @deprecated Use PlatformFlagRow from @/lib/config/flags for non-AI work. */
export type AiFlagRow = PlatformFlagRow;
export { platformFlagOn } from "@/lib/config/flags";
export type AiSwitches = { master: boolean; search: boolean; demand: boolean };

const CACHE_MS = 5_000;
let cached: { at: number; rows: Map<string, AiFlagRow> } | null = null;

async function flagRows(): Promise<Map<string, AiFlagRow> | null> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.rows;
  try {
    const all = await serviceStore().config.listFlags();
    const rows = new Map(all.map((f) => [f.key, { key: f.key, enabled: f.enabled === true, rollout: f.rollout, parentKey: f.parentKey }]));
    cached = { at: Date.now(), rows };
    return rows;
  } catch (error) {
    console.error("[ai] flag read failed - AI is off until it succeeds", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function aiTaskEnabled(task: AiTask): Promise<boolean> {
  const rows = await flagRows();
  const key = AI_TASK_FLAG[task];
  return Boolean(rows && key && platformFlagOn(key, rows));
}

export async function aiMasterEnabled(): Promise<boolean> {
  const rows = await flagRows();
  return Boolean(rows && platformFlagOn(AI_MASTER_FLAG, rows));
}

export async function aiSwitches(): Promise<AiSwitches & { rows: AiFlagRow[] }> {
  const rows = await flagRows();
  if (!rows) return { master: false, search: false, demand: false, rows: [] };
  return {
    master: platformFlagOn(AI_MASTER_FLAG, rows),
    search: platformFlagOn(AI_TASK_FLAG.expand_query, rows),
    demand: platformFlagOn(AI_TASK_FLAG.understand_post, rows),
    rows: [AI_MASTER_FLAG, AI_TASK_FLAG.expand_query, AI_TASK_FLAG.understand_post]
      .map((k) => rows.get(k))
      .filter((r): r is AiFlagRow => Boolean(r)),
  };
}

/** After an admin flips a switch in this process. Other instances catch up within 5s. */
export function invalidateAiFlags(): void {
  cached = null;
}
