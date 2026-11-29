/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — THE POST AN ORGANISER COPIES
 * ═══════════════════════════════════════════════════════════════════════
 *  An admin writes one post per language for each place, with three
 *  placeholders. The organiser copies the version in the pool's language;
 *  if the place has none, English; if it has no English, whatever version
 *  it has; if it has none at all, a plain default. Nothing is ever posted
 *  for them — this only fills in text they paste themselves.
 *
 *  Pure and client-safe: the panel calls it in the browser at the moment of
 *  copying, with the browser's own origin, so the link in the post is the
 *  link the organiser is looking at.
 */
import { rupees } from "@/lib/format/money";

export const PLACEHOLDERS = ["title", "url", "price"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];
export type TemplateValues = Record<Placeholder, string>;

const TOKEN = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;

/**
 * Used only when a place has no template at all. Says what is true of every
 * pool — a fixed price, and that it runs only once enough people join — and
 * names no product, because the product name is not settled (`brand.name`
 * is a UI concern; this is text a person pastes elsewhere).
 */
export const DEFAULT_POST_TEMPLATE =
  "{{title}}\n\nA small group is forming to learn this together. {{price}} per person, the same for everyone, and it only goes ahead once enough people join.\n\nDetails and how to join: {{url}}";

/** Every placeholder name used in a template, in order of appearance, without repeats. */
export function placeholdersIn(text: string): string[] {
  const seen: string[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const name = (match[1] ?? "").toLowerCase();
    if (name && !seen.includes(name)) seen.push(name);
  }
  return seen;
}

/** Placeholders an admin wrote that will never be filled — refused at the boundary. */
export function unknownPlaceholders(text: string): string[] {
  return placeholdersIn(text).filter((name) => !(PLACEHOLDERS as readonly string[]).includes(name));
}

export type PickedTemplate = {
  /** Which version was used, or null for the built-in default. */
  language: string | null;
  text: string;
  /** exact = the pool's language; english / other = a fallback; default = none stored. */
  source: "exact" | "english" | "other" | "default";
};

export function pickTemplate(templates: Readonly<Record<string, string>>, language: string): PickedTemplate {
  const usable = (code: string): string | null => {
    const value = templates[code];
    return typeof value === "string" && value.trim().length > 0 ? value : null;
  };

  const exact = usable(language);
  if (exact !== null) return { language, text: exact, source: "exact" };

  const english = usable("en");
  if (english !== null) return { language: "en", text: english, source: "english" };

  const other = Object.keys(templates).sort().find((code) => usable(code) !== null);
  if (other !== undefined) return { language: other, text: usable(other) ?? "", source: "other" };

  return { language: null, text: DEFAULT_POST_TEMPLATE, source: "default" };
}

/** Fill the three placeholders. Anything unknown is left exactly as written. */
export function fillTemplate(text: string, values: TemplateValues): string {
  return text.replace(TOKEN, (whole, rawName: string) => {
    const name = rawName.toLowerCase();
    return (PLACEHOLDERS as readonly string[]).includes(name) ? values[name as Placeholder] : whole;
  });
}

/** How a pool's price reads in a post. Integer paise in, display text out. */
export function priceForPost(perLearnerPaise: number): string {
  return perLearnerPaise === 0 ? "Free" : rupees(perLearnerPaise);
}
