import { store } from "@/lib/db";
import { cardParts, type CardParts } from "./cardParts";

/**
 * The parts line for every card on a page, in one call. Cosmetic, so it fails
 * OPEN (rule 7): a failed read draws no strip and the card is unchanged.
 */
export async function cardPartsFor(sessionIds: string[], nowMs = Date.now()): Promise<Map<string, CardParts>> {
  const plans = await store().liveDelivery.chapterPlansFor(sessionIds).catch(() => new Map<string, never[]>());
  const out = new Map<string, CardParts>();
  for (const [id, plan] of plans) {
    const parts = cardParts(plan, nowMs);
    if (parts) out.set(id, parts);
  }
  return out;
}
