/**
 * 235 — for tests only: the SEEDED vocabulary, read from the mock CSVs that
 * `scripts/export-demand-vocabulary.ts` writes from migration 235. The words
 * come from the data files, exactly as the mock driver reads them.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fromCsv } from "@/lib/db/mock/csv";
import { TABLE_SCHEMAS } from "@/lib/db/mock/store";
import { compileVocabulary, type RawVocabulary, type Vocabulary } from "./vocabularyModel";

function read(table: "demand_topic_concepts" | "demand_topic_terms" | "demand_lexicon_terms") {
  return fromCsv(readFileSync(join(process.cwd(), "mock-data", `${table}.csv`), "utf8"), TABLE_SCHEMAS[table]);
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? (JSON.parse(v || "[]") as string[]) : []);

export function seedRawVocabulary(): RawVocabulary {
  return {
    concepts: read("demand_topic_concepts").map((c) => ({
      key: String(c.key),
      label: String(c.label),
      kind: String(c.kind) as RawVocabulary["concepts"][number]["kind"],
      families: list(c.families),
      implies: list(c.implies),
      verticals: list(c.verticals),
    })),
    terms: read("demand_topic_terms").map((t) => ({ conceptKey: String(t.concept_key), term: String(t.term), languageCode: String(t.language_code) })),
    lexicon: read("demand_lexicon_terms").map((l) => ({
      kind: String(l.kind),
      term: String(l.term),
      value: l.value == null || l.value === "" ? null : String(l.value),
      weight: Number(l.weight ?? 1),
      languageCode: String(l.language_code),
    })),
  };
}

let compiled: Vocabulary | null = null;
export function seedVocabulary(): Vocabulary {
  compiled ??= compileVocabulary(seedRawVocabulary());
  return compiled;
}

/** `search_synonyms` (111) as the mock driver holds it — read from its CSV, like the server reads the table. */
export function seedSynonyms(): Array<{ term: string; canonical: string }> {
  return fromCsv(readFileSync(join(process.cwd(), "mock-data", "search_synonyms.csv"), "utf8"), TABLE_SCHEMAS.search_synonyms).map((r) => ({
    term: String(r.term),
    canonical: String(r.canonical),
  }));
}