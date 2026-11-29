/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  THE CSV FIXTURES MUST REFER TO ROWS THAT EXIST
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE MOCK HAS NO FOREIGN KEYS, SO NOTHING EVER CHECKED THIS.
 *
 *      `role_memberships.csv` carried four rows for two user ids that
 *      appeared in no other fixture and had no `profiles` row — runtime
 *      litter, timestamped, left behind by somebody exercising the app. On
 *      the mock they were invisible: a membership for a person who does not
 *      exist simply never matches a join.
 *
 *      They surfaced the moment the fixtures were loaded into real Postgres,
 *      as orphans against `role_memberships_user_id_fkey`. That is a slow and
 *      expensive way to learn something a file-level check catches in
 *      milliseconds, with no database at all.
 *
 *  ⚠️  DELIBERATELY NOT A FULL SCHEMA CHECK. The real foreign-key graph lives
 *      in Postgres and has hundreds of edges; reproducing it here would be a
 *      second copy that drifts. This checks the handful of references that
 *      actually carry the personas — who exists, and what they are attached
 *      to — because that is where litter accumulates and where a dangling
 *      reference does visible damage.
 *
 *      A fixture referencing a row in a file this test does not know about is
 *      SKIPPED, not failed. The check is a floor, not a ceiling.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "mock-data");

/** Minimal CSV reader: quoted fields, embedded commas, doubled quotes. */
function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);   // sessions.csv has a BOM
  const rows: string[][] = [];
  let row: string[] = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false; }
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ""));
}

function read(table: string): { header: string[]; rows: string[][] } | null {
  const path = join(DIR, `${table}.csv`);
  if (!existsSync(path)) return null;
  const parsed = parseCsv(readFileSync(path, "utf8"));
  if (parsed.length < 2) return null;
  return { header: parsed[0]!, rows: parsed.slice(1) };
}

/** The id values present in a fixture's own `id` column. */
function idsOf(table: string): Set<string> | null {
  const f = read(table);
  if (!f) return null;
  const at = f.header.indexOf("id");
  if (at < 0) return null;
  return new Set(f.rows.map((r) => r[at]).filter((v): v is string => Boolean(v)));
}

/**
 * column -> the fixture whose `id` it must appear in.
 *
 * Only the person-and-thing references, for the reason in the header. A
 * column absent from a fixture is skipped, so adding a table cannot break
 * this test — only a genuinely dangling reference can.
 */
const REFERENCES: Record<string, string> = {
  user_id: "profiles",
  mentor_id: "profiles",
  learner_id: "profiles",
  granted_by: "profiles",
  reviewer_id: "profiles",
  session_id: "sessions",
  campaign_id: "campaigns",
};

const TABLES = readdirSync(DIR)
  .filter((f) => f.endsWith(".csv"))
  .map((f) => f.replace(/\.csv$/, ""))
  .sort();

describe("mock-data fixtures refer to rows that exist", () => {
  const idCache = new Map<string, Set<string> | null>();
  const idsFor = (t: string) => {
    if (!idCache.has(t)) idCache.set(t, idsOf(t));
    return idCache.get(t)!;
  };

  it("has fixtures to check", () => {
    expect(TABLES.length).toBeGreaterThan(100);
  });

  it.each(TABLES)("%s has no dangling references", (table) => {
    const f = read(table);
    if (!f) return;

    const dangling: string[] = [];
    for (const [column, target] of Object.entries(REFERENCES)) {
      if (table === target && column === "id") continue;
      const at = f.header.indexOf(column);
      if (at < 0) continue;

      const known = idsFor(target);
      if (!known || known.size === 0) continue;   // no fixture for the target

      f.rows.forEach((r, i) => {
        const value = r[at];
        if (!value) return;                        // null reference is fine
        if (known.has(value)) return;
        // Line number is the CSV line, so the report points at the row.
        dangling.push(`line ${i + 2}: ${column}=${value} is not an id in ${target}.csv`);
      });
    }

    expect(dangling, `${table}.csv\n  ${dangling.slice(0, 8).join("\n  ")}`).toEqual([]);
  });
});
