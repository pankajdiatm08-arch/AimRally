import { inferDomainFamily } from "@/components/discovery/DomainArtwork";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A NOVEL NEED MUST NOT BE SILENTLY FILED UNDER THE FIRST TRACK IN A LIST
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  REPORTED FROM THE SCREENSHOT SET:
 *
 *          Title:  Forward Deployment Engineer interview prep
 *          Track:  BPSC
 *
 *      `NewCampaignForm` initialised the select to `verticals[0]?.key`.
 *      BPSC is simply first in the list, so EVERY pool with no track
 *      supplied was born as a BPSC pool.
 *
 *      This is worse than leaving it blank. A blank field gets filled in;
 *      a plausible-looking wrong one gets submitted. And the damage is not
 *      cosmetic — the whole demand-led mechanic is "state a need, let
 *      matching need aggregate, recruit a partner to it". Demand filed
 *      under the wrong track never aggregates with its own kind and is
 *      shown to partners who cannot teach it. Forcing novel demand through
 *      an existing taxonomy is exactly what a rare-query product must not
 *      do.
 *
 *  ⚠️  SO THIS SUGGESTS, AND REFUSES TO GUESS.
 *
 *      It returns a track only when the title actually evidences one, and
 *      the reason is rendered next to the field so the suggestion is
 *      visible rather than silent. When nothing matches — the interesting
 *      case, a genuinely new kind of need — it returns null and the form
 *      asks the person. "I don't know" is a correct answer here.
 */

export type VerticalOption = { key: string; label: string; category?: string | null };

export type VerticalSuggestion = {
  key: string;
  /** Shown to the learner, so the inference is never silent. */
  reason: string;
};

/** Word-boundary matching on a normalised string — `ai` must not match "training". */
function tokens(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
}

export function suggestVertical(
  title: string,
  verticals: readonly VerticalOption[]
): VerticalSuggestion | null {
  const titleTokens = new Set(tokens(title));
  if (titleTokens.size === 0 || verticals.length === 0) return null;

  /*
   * 1. THE TITLE NAMES THE TRACK. "BPSC Mains answer structure" is a BPSC
   *    pool, and no inference is needed or wanted.
   *
   *    Matched on whole words from the vertical's own key and label, so
   *    "GATE" does not match "gathering" and "PO" does not match "pool".
   */
  const named = verticals.filter((v) =>
    [...tokens(v.key), ...tokens(v.label)]
      // Single letters and very short fragments are noise, not evidence.
      .filter((t) => t.length >= 3)
      .some((t) => titleTokens.has(t))
  );

  if (named.length === 1) {
    return { key: named[0]!.key, reason: `“${named[0]!.label}” appears in the title.` };
  }
  if (named.length > 1) {
    // Two tracks both named. Guessing between them is exactly the failure
    // this exists to prevent.
    return null;
  }

  /*
   * 2. THE TITLE EVIDENCES A FAMILY. "Forward Deployment Engineer
   *    interview prep" is recognisably tech, and if exactly one track in
   *    the list is a tech track, that is a defensible suggestion.
   *
   *    `inferDomainFamily` is the same classifier the artwork uses, so a
   *    pool and its card cannot disagree about what kind of thing it is.
   */
  const family = inferDomainFamily({ label: title });
  if (family === "general") return null;

  const inFamily = verticals.filter(
    (v) => inferDomainFamily({ key: v.key, label: v.label, category: v.category }) === family
  );

  if (inFamily.length === 1) {
    return {
      key: inFamily[0]!.key,
      reason: `This reads like a ${family} topic, and ${inFamily[0]!.label} is the only ${family} track.`,
    };
  }

  /*
   * Several tracks share the family, or none does. Both are "ask the
   * person": picking one of five exam tracks by hash is how BPSC got
   * attached to an engineering interview in the first place.
   */
  return null;
}
