/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MILESTONES — THE PARTS A CLASS IS BROKEN INTO
 * ═══════════════════════════════════════════════════════════════════════
 *  029 gave chapters their own price; 119 made a learner able to buy only
 *  the ones they need and pay exactly that. This is the authoring side:
 *  until now nothing in the product wrote `session_chapters` at all, so the
 *  only classes with parts were demo rows.
 *
 *  ⚠️  NO ELIGIBILITY RULE, BY CHOICE. A standalone session choosing to sell
 *      itself in priced parts (029's own example: "take the whole thing or
 *      just the chapters you need") and a recurring series choosing to
 *      track progress by part are the same feature used two ways — neither
 *      is a precondition for the other. A mentor decides what shape fits
 *      their class; the product does not pick for them.
 *
 *  ⚠️  EACH SHAPE IS ITS OWN SWITCH. `enableStandaloneChapterPricing` and
 *      `enableSeriesMilestones` (119) gate AUTHORING only — read access
 *      (`listMilestones`) is unaffected, because a class already sold in
 *      parts must not lose its own timetable off an operator's switch;
 *      only adding, changing or removing a part is refused while off.
 *
 *  ⚠️  NO TIME LIMIT ON AUTHORING. A mentor may add or reshape milestones
 *      while setting the class up and while it is running — deciding at the
 *      halfway mark to split what remains is exactly what this is for. What
 *      is fixed is a quote already taken: 029 snapshots the amount, so
 *      repricing never moves a price a learner already agreed to.
 *
 *  ⚠️  AUTO-SPLIT IS A CONVENIENCE, NOT A SEPARATE PRICING MODEL. A mentor
 *      may divide the class's own price and duration evenly across N new
 *      parts in one call, then override any of them individually afterward
 *      through the ordinary `saveMilestone` path — the same row, same
 *      snapshot-on-quote guarantee, nothing special about a part created
 *      this way. Gated by its own flag (`enableMilestoneAutoSplit`),
 *      independent of the two authoring flags above: an operator may allow
 *      manual part-by-part authoring while holding back the bulk shortcut.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { store, DataError } from "@/lib/db";
import type { SessionChapter } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";

export type MilestonePlan = {
  /** Whether AUTHORING (not reading) is currently switched on for this class's shape. */
  enabled: boolean;
  milestones: SessionChapter[];
  totalPaise: number;
  totalMinutes: number;
  /** Admin-configured bounds on auto-split's part count — see `milestone_auto_split_settings`. */
  autoSplitEnabled: boolean;
  autoSplitMinParts: number;
  autoSplitMaxParts: number;
};

/**
 * The floor `session_chapters.duration_minutes` enforces in SQL (029). Named
 * here so the service refuses before Postgres does — the mock cannot enforce a
 * check constraint, so without this the failure only ever appears in
 * production.
 */
const MIN_PART_MINUTES = 5;

function authoringFlag(seriesId: string | null): "enableSeriesMilestones" | "enableStandaloneChapterPricing" {
  return seriesId ? "enableSeriesMilestones" : "enableStandaloneChapterPricing";
}

export async function listMilestones(sessionId: string): Promise<MilestonePlan> {
  const data = store();
  const session = await data.sessions.get(sessionId);
  const [enabled, autoSplitEnabled, autoSplitSettings, milestones] = await Promise.all([
    isEnabled(authoringFlag(session?.seriesId ?? null)),
    isEnabled("enableMilestoneAutoSplit"),
    data.liveDelivery.autoSplitSettings(),
    data.liveDelivery.chapters(sessionId),
  ]);

  return {
    enabled,
    milestones,
    totalPaise: milestones.reduce((sum, m) => sum + m.pricePaise, 0),
    totalMinutes: milestones.reduce((sum, m) => sum + m.durationMinutes, 0),
    autoSplitEnabled,
    autoSplitMinParts: autoSplitSettings.minParts,
    autoSplitMaxParts: autoSplitSettings.maxParts,
  };
}

async function assertMentorMayAuthor(sessionId: string, mentorId: string): Promise<void> {
  const session = await store().sessions.get(sessionId);
  if (!session) throw new DataError("NOT_FOUND", "no such class");
  if (session.mentorId !== mentorId) throw new DataError("FORBIDDEN");
  if (!(await isEnabled(authoringFlag(session.seriesId)))) {
    throw new DataError("FEATURE_DISABLED", "Splitting this class into parts is switched off right now.");
  }
}

export async function saveMilestone(input: {
  sessionId: string; mentorId: string; id?: string | null;
  title: string; description?: string | null;
  pricePaise: number; durationMinutes: number; sortOrder?: number | null;
}): Promise<SessionChapter> {
  await assertMentorMayAuthor(input.sessionId, input.mentorId);

  const data = store();
  const existing = await data.liveDelivery.chapters(input.sessionId);

  // A new milestone lands at the end unless a position is given: appending is
  // what a mentor adding one mid-class means, and it keeps the derived
  // timetable (119) stable for everything already sold.
  const sortOrder = input.sortOrder ?? (
    input.id
      ? existing.find((m) => m.id === input.id)?.sortOrder ?? existing.length + 1
      : existing.length + 1
  );

  return data.liveDelivery.saveChapter({
    id: input.id ?? null,
    sessionId: input.sessionId,
    title: input.title,
    description: input.description ?? null,
    pricePaise: input.pricePaise,
    durationMinutes: input.durationMinutes,
    sortOrder,
  });
}

export async function removeMilestone(input: {
  sessionId: string; mentorId: string; milestoneId: string;
}): Promise<void> {
  await assertMentorMayAuthor(input.sessionId, input.mentorId);
  await store().liveDelivery.deleteChapter(input.sessionId, input.milestoneId);
}

/**
 * Integer paise/minutes only (rule 1) — no division that can strand a
 * fraction. Every share gets the floor; the LAST share absorbs whatever the
 * floor left behind, so the shares always sum to exactly `total`, never a
 * paisa more or less.
 */
function splitEvenly(total: number, parts: number): number[] {
  const base = Math.floor(total / parts);
  const shares = Array<number>(parts).fill(base);
  shares[parts - 1] = base + (total - base * parts);
  return shares;
}

/**
 * ⚠️  PRICES SPLIT IN WHOLE RUPEES, THE LEFTOVER SPREAD OVER THE FIRST PARTS
 *     (9 Oct 2026, outside review). `splitEvenly` on paise put every remainder
 *     on the last part AT PAISE LEVEL: ₹1,899 into five parts was ₹379.80 four
 *     times and ₹380.80 — prices nobody writes, and a last part that looks
 *     like a surcharge. Now ₹380, ₹380, ₹380, ₹380, ₹379. The parts still add
 *     up to the whole EXACTLY (integer paise, `probe:parts`): any paise in the
 *     class price land on the last part, the only place a sub-rupee amount
 *     can come from.
 */
export function splitPriceInRupees(totalPaise: number, parts: number): number[] {
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise - rupees * 100;
  const base = Math.floor(rupees / parts);
  const extra = rupees - base * parts;
  const shares = Array.from({ length: parts }, (_, i) => (base + (i < extra ? 1 : 0)) * 100);
  if (parts > 0) shares[parts - 1] = (shares[parts - 1] ?? 0) + paise;
  return shares;
}

/**
 * Divide the class's own price and duration evenly into `parts` NEW
 * milestones, appended after anything already there. Each one is an
 * ordinary `session_chapters` row the moment it exists — a mentor overrides
 * a title or price afterward through `saveMilestone`, the same as any
 * manually authored part.
 */
export async function autoSplitMilestones(input: {
  sessionId: string; mentorId: string; parts: number;
}): Promise<SessionChapter[]> {
  await assertMentorMayAuthor(input.sessionId, input.mentorId);
  if (!(await isEnabled("enableMilestoneAutoSplit"))) {
    throw new DataError("FEATURE_DISABLED", "Auto-split is switched off right now — add parts one at a time instead.");
  }

  const data = store();
  const bounds = await data.liveDelivery.autoSplitSettings();
  if (!Number.isInteger(input.parts) || input.parts < bounds.minParts || input.parts > bounds.maxParts) {
    throw new DataError("VALIDATION_FAILED", `Split into ${bounds.minParts} to ${bounds.maxParts} parts.`);
  }

  const session = await data.sessions.get(input.sessionId);
  if (!session) throw new DataError("NOT_FOUND", "no such class");
  const existing = await data.liveDelivery.chapters(input.sessionId);

  /**
   * ⚠️  THE PART COUNT IS NOT THE ONLY BOUND — THE RESULTING PART HAS ONE TOO.
   *     `session_chapters.duration_minutes` is `check (between 5 and 480)`
   *     (029). Splitting a 60-minute class into the default maximum of 20
   *     gives 3-minute parts, which Postgres rejects on the first insert.
   *     The mock driver enforces unique constraints and not check
   *     constraints, so this passes every test and fails only against real
   *     Postgres — as an unmapped constraint error, i.e. a 500 rather than
   *     something a mentor can act on.
   *
   *     Refused here with the number that actually works, because "split into
   *     2 to 20 parts" is not useful advice when this class only supports 12.
   */
  const maxByDuration = Math.floor(session.durationMinutes / MIN_PART_MINUTES);
  if (maxByDuration < bounds.minParts) {
    throw new DataError(
      "VALIDATION_FAILED",
      `This class is only ${session.durationMinutes} minutes long, so it cannot be split into parts of at least ${MIN_PART_MINUTES} minutes.`
    );
  }
  if (input.parts > maxByDuration) {
    throw new DataError(
      "VALIDATION_FAILED",
      `Split into at most ${maxByDuration} parts — a ${session.durationMinutes}-minute class cannot make ${input.parts} parts of at least ${MIN_PART_MINUTES} minutes each.`
    );
  }

  const prices = splitPriceInRupees(session.pricePaise, input.parts);
  const minutes = splitEvenly(session.durationMinutes, input.parts);

  const created: SessionChapter[] = [];
  for (let i = 0; i < input.parts; i++) {
    const position = existing.length + i + 1;
    created.push(await data.liveDelivery.saveChapter({
      id: null,
      sessionId: input.sessionId,
      title: `Part ${position}`,
      description: null,
      // `?? 0` is unreachable given the loop bound (i < input.parts, both
      // arrays are exactly input.parts long) — satisfies noUncheckedIndexedAccess.
      pricePaise: prices[i] ?? 0,
      durationMinutes: minutes[i] ?? 0,
      sortOrder: position,
    }));
  }
  return created;
}
