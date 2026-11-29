import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { MockQuery } from "./query";
import { MockStore } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE MOCK QUERY BUILDER MUST IMPLEMENT WHAT THE REPOSITORIES CALL
 * ═══════════════════════════════════════════════════════════════════════
 *  A third instance of the same drift class as codes.test.ts and
 *  seed.test.ts: two things that must agree, kept in two files.
 *
 *  Repositories type-check against the REAL supabase-js types, so calling
 *  `.lte()` compiles perfectly. Underneath, `DB_DRIVER=mock` hands back
 *  MockQuery, which implemented `gte` and `lt` but not `lte` — so the call
 *  became "sb.lte is not a function" at runtime, surfaced as a 500, and
 *  looked like a broken endpoint rather than a missing three-line method.
 *
 *  Typecheck cannot catch this. Only a scan can.
 * ═══════════════════════════════════════════════════════════════════════
 */

/**
 * The supabase-js query-builder surface. A name here is one the mock is
 * REQUIRED to implement if any repository uses it. Anything else — `map`,
 * `then`, domain helpers — is ignored so the scan does not trip over
 * ordinary JavaScript.
 *
 * Deliberately EXCLUDED, because a regex cannot tell them from JavaScript
 * of the same name: `filter` (Array.prototype.filter appears in four
 * repositories), `not`, `or`. If a repository ever needs the Supabase
 * versions of those, the mock will throw at runtime and the smoke pass
 * will find it — this guard covers everything a name collision does not
 * hide, which is the rest of the surface.
 */
const BUILDER_METHODS = [
  "select", "insert", "update", "upsert", "delete",
  "eq", "neq", "is", "gt", "gte", "lt", "lte", "in", "like", "ilike",
  "contains", "overlaps",
  "order", "range", "limit", "single", "maybeSingle", "csv",
];

function repositorySources(): { file: string; text: string }[] {
  const dir = join(process.cwd(), "src", "lib", "db", "repositories");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => ({ file: f, text: readFileSync(join(dir, f), "utf8") }));
}

describe("the mock query builder keeps up with the repositories", () => {
  const sources = repositorySources();

  it("finds the repositories, so the scan is not vacuous", () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  it("implements every builder method any repository calls", () => {
    const used = new Map<string, string[]>();

    for (const { file, text } of sources) {
      for (const m of text.matchAll(/\.([a-zA-Z]+)\s*\(/g)) {
        const name = m[1]!;
        if (!BUILDER_METHODS.includes(name)) continue;
        if (!used.has(name)) used.set(name, []);
        if (!used.get(name)!.includes(file)) used.get(name)!.push(file);
      }
    }

    const proto = MockQuery.prototype as unknown as Record<string, unknown>;
    const missing = [...used.entries()]
      .filter(([name]) => typeof proto[name] !== "function")
      .map(([name, files]) => `${name}() — called in ${files.join(", ")}`);

    expect(
      missing,
      "These compile against the real Supabase types but throw " +
      "'not a function' at runtime under DB_DRIVER=mock:\n  " + missing.join("\n  ")
    ).toEqual([]);
  });
});

describe("range comparisons", () => {
  const store = new MockStore();

  // ISO-8601 sorts lexicographically in chronological order, which is what
  // both the mock and the real column rely on.
  const rows = store.rows("payment_orders");
  rows.push(
    { id: "a", created_at: "2026-07-30T10:00:00.000Z" },
    { id: "b", created_at: "2026-08-01T10:00:00.000Z" },
    { id: "c", created_at: "2026-08-02T10:00:00.000Z" }
  );

  const ids = async (build: (q: MockQuery) => MockQuery) => {
    const { data } = await build(new MockQuery(store, "payment_orders").select("*"));
    return (data as { id: string }[]).map((r) => r.id).sort();
  };

  it("lte includes the boundary, lt excludes it", async () => {
    const bound = "2026-08-01T10:00:00.000Z";
    expect(await ids((q) => q.lte("created_at", bound))).toEqual(["a", "b"]);
    expect(await ids((q) => q.lt("created_at", bound))).toEqual(["a"]);
  });

  it("gte includes the boundary, gt excludes it", async () => {
    const bound = "2026-08-01T10:00:00.000Z";
    expect(await ids((q) => q.gte("created_at", bound))).toEqual(["b", "c"]);
    expect(await ids((q) => q.gt("created_at", bound))).toEqual(["c"]);
  });

  it("an end-of-day bound catches everything on that day", async () => {
    // The shape allOrdersUpTo() uses for reconciliation.
    expect(await ids((q) => q.lte("created_at", "2026-08-01T23:59:59.999Z")))
      .toEqual(["a", "b"]);
  });
});
