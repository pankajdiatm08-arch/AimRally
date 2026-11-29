import { inferDomainFamily, type DomainFamily } from "@/components/discovery/DomainArtwork";

/**
 * ONE source for the example topic a page offers ("e.g. BPSC answer writing"),
 * resolved from what the page already knows about the person (outside review,
 * 13 Oct: a learner whose home says "Stay focused on BPSC" was offered "SQL
 * interview practice" — the leak 252 had fixed on the landing page only, and
 * the same habit sat in three more inputs). Callers resolve, in this order:
 * the signed-in learner's track, the field a visitor chose, the admin's
 * featured field (262) — and only ENABLED tracks. Nothing known: `null`, and
 * the caller shows neutral words, never one field's example.
 *
 * The WORDS are data: a track's own example is `verticals.config.searchExample`
 * (282), editable without a deploy. The map below is only the generic
 * fallback per field, for a track that has not been given one.
 */
const BY_FAMILY: Partial<Record<DomainFamily, string>> = {
  exam: "BPSC answer writing",
  tech: "SQL interview practice",
  vocational: "solar panel installation",
  career: "interview confidence",
  research: "research methods",
  wellness: "fitness goals",
};

/** A field's example, or null for the catch-all / unknown. */
export function searchTopicForCategory(category: string | null | undefined): string | null {
  return category ? BY_FAMILY[category as DomainFamily] ?? null : null;
}

/** A track's example: its own (`config.searchExample`), else its field's, else null. */
export function searchTopicFor(verticalKey?: string | null, label?: string | null, own?: string | null): string | null {
  if (!verticalKey || verticalKey === "general") return null;
  return own?.trim() || BY_FAMILY[inferDomainFamily({ key: verticalKey, label })] || null;
}

/** "For example …" for a topic hint, neutral when nothing is known. */
export function topicHintFor(topic: string | null): string {
  return topic ? `For example ${topic}.` : "For example a subject, a paper or a skill you want to practise.";
}
