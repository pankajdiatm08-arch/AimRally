/**
 * ═══════════════════════════════════════════════════════════════════════
 *  265 — IS "THE CREATOR CHOOSES THE PARTNER" THE RULE FOR POOLS?
 * ═══════════════════════════════════════════════════════════════════════
 *  `enablePoolPartnerChoice`, read PLATFORM-WIDE — never per viewer.
 *
 *  ⚠️  A POOL HAS TWO SIDES, SO ITS RULE CANNOT DEPEND ON WHO IS LOOKING.
 *      If the creator's audience said "choose" while a partner's said "first
 *      come", the partner could claim the pool from under its creator. So
 *      this reads the rows the way `src/lib/ai/flags.ts` does (241): on means
 *      `rollout = 'all'`, an ancestor that is off suppresses it, the audience
 *      switches do not apply and `listed` is off. The database answers the
 *      same question with `pool_partner_choice_on()` and refuses on its own;
 *      this read only decides what the app offers to do.
 *
 *  ⚠️  FAILS CLOSED. A read that throws answers OFF — the old first-come
 *      behaviour, which the database still guards.
 */
import { serviceStore } from "@/lib/db";
import { platformFlagOn, type AiFlagRow } from "@/lib/ai/flags";

export const POOL_PARTNER_CHOICE_FLAG = "enablePoolPartnerChoice";

export async function poolPartnerChoiceOn(): Promise<boolean> {
  try {
    const all = await serviceStore().config.listFlags();
    const rows = new Map<string, AiFlagRow>(all.map((f) => [f.key, {
      key: f.key, enabled: f.enabled === true, rollout: f.rollout, parentKey: f.parentKey,
    }]));
    return platformFlagOn(POOL_PARTNER_CHOICE_FLAG, rows);
  } catch (error) {
    console.error("[campaigns] flag read failed - the creator does not choose until it succeeds",
      error instanceof Error ? error.message : error);
    return false;
  }
}
