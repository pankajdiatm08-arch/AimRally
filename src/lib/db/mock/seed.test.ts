import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

/**
 * Guards a drift class that has already bitten twice in this codebase: two
 * lists that must agree, kept in two files, updated by hand.
 *
 * Here it is feature flags. Migration 019 inserts the payment flags into
 * Postgres; the mock seeds its own list. When only one was updated, an
 * admin toggling `enablePayments` got a 404 in dev for a flag that exists
 * in production — and the failure looked like a broken admin screen rather
 * than a missing seed row.
 *
 * The test scans the migrations rather than restating the list, so adding
 * a flag to SQL and forgetting the mock fails here.
 */
function flagsDeclaredInMigrations(): string[] {
  const dir = join(process.cwd(), "supabase", "migrations");
  const found = new Set<string>();

  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
    const sql = readFileSync(join(dir, file), "utf8");

    // Only look inside statements that insert into feature_flags, so an
    // unrelated string in quotes elsewhere is not mistaken for a flag.
    for (const block of sql.matchAll(
      /insert\s+into\s+public\.feature_flags[\s\S]*?;/gi
    )) {
      for (const m of block[0].matchAll(/\(\s*'([A-Za-z][A-Za-z0-9_]*)'\s*,/g)) {
        found.add(m[1]!);
      }
    }
  }
  return [...found];
}

function flagsInMockSeed(): string[] {
  const store = readFileSync(
    join(process.cwd(), "src", "lib", "db", "mock", "store.ts"),
    "utf8"
  );
  // The seed block: `{ key: "enableX", enabled: ..., description: ... }`
  return [...store.matchAll(/\{\s*key:\s*"([A-Za-z][A-Za-z0-9_]*)",\s*enabled:/g)]
    .map((m) => m[1]!);
}

describe("mock seed mirrors the migrations", () => {
  const declared = flagsDeclaredInMigrations();
  const seeded = flagsInMockSeed();

  it("finds flags in both places, so the scan is not vacuous", () => {
    expect(declared.length, "no flags found in migrations").toBeGreaterThan(0);
    expect(seeded.length, "no flags found in the mock seed").toBeGreaterThan(5);
  });

  it("seeds every flag the migrations declare", () => {
    const missing = declared.filter((f) => !seeded.includes(f));
    expect(
      missing,
      `These exist in Postgres but not in the mock, so toggling them 404s in dev: ${missing.join(", ")}`
    ).toEqual([]);
  });

  it("keeps money flags OFF by default in the mock", () => {
    // Fail closed (rule 7). A payments flag that ships on is a payments
    // flag nobody decided to turn on.
    const store = readFileSync(
      join(process.cwd(), "src", "lib", "db", "mock", "store.ts"),
      "utf8"
    );
    for (const flag of ["enablePayments", "enableEscrow", "enablePayouts", "enableRefunds"]) {
      /**
       * ⚠️  MATCH `{ key:`, NOT `key:`. Migration 160 added a `parent_key`
       *     column, and `parent_key: "enableRefunds"` CONTAINS the substring
       *     `key: "enableRefunds"`. The looser matcher found the first child
       *     row instead of the flag itself and failed on that row's
       *     `enabled: true` — reporting a money flag as shipping on when
       *     `enableRefunds` was, and still is, seeded `false`.
       *
       *     The assertion below is unchanged; only the row it looks at is
       *     now the right one.
       */
      const line = store
        .split("\n")
        .find((l) => l.includes(`{ key: "${flag}"`));
      expect(line, `${flag} is not seeded`).toBeTruthy();
      expect(line, `${flag} must default to disabled`).toContain("enabled: false");
    }
  });
  it("keeps connected feature metadata aligned across mock and forward migrations", () => {
    const store = readFileSync(
      join(process.cwd(), "src", "lib", "db", "mock", "store.ts"),
      "utf8"
    );
    const alignment = readFileSync(
      join(process.cwd(), "supabase", "migrations", "050_feature_metadata_alignment.sql"),
      "utf8"
    );

    const supportLine = store.split("\n").find((line) => line.includes('key: "enableSupportBot"'));
    expect(supportLine).toContain("is_connected: true");
    // Order-independent: the migration's `set is_connected = true` clause
    // comes before its `where key = 'enableSupportBot'` clause, which an
    // earlier version of this assertion assumed was the other way round.
    expect(alignment).toContain("enableSupportBot");
    expect(alignment).toMatch(/is_connected\s*=\s*true/i);
    // Existing CSVs are reconciled from the seed, not trusted to have every
    // newly-added column populated.
    expect(store).toContain("is_connected: f.is_connected ?? true");
    expect(store).toContain("row.is_connected !== source.is_connected");
  });

});
