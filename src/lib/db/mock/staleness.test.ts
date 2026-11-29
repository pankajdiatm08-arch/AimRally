/**
 * Guards the two halves of one decision, because they pull in opposite
 * directions and getting either wrong is invisible until much later.
 *
 *   · The APP's shared store MUST reload a table another module instance
 *     wrote. Next.js dev gives route handlers and server components
 *     separate module copies, so without this a write through an API route
 *     is invisible to every server-component render until restart — the
 *     page says "nothing here" about a row sitting in the CSV.
 *
 *   · A TEST's store must NOT. Every test shares one MOCK_DATA_DIR, so
 *     reloading makes one test file's persisted rows appear inside
 *     another's. That is not hypothetical: turning it on unconditionally
 *     made two passing tests fail with a session in the wrong state.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { MockStore, TABLE_SCHEMAS } from "./store";
import { toCsv } from "./csv";

/**
 * ⚠️  ITS OWN DIRECTORY, NOT THE SUITE'S. This is the only test file that
 *     runs a store with cross-instance reload ON — which is precisely the
 *     mode that picks up whatever another module instance wrote. Sharing
 *     .vitest-mock-data with community.test.ts and rpc.test.ts, which also
 *     persist `topics`, meant a parallel worker's write could land between
 *     the write here and the read here. It passed alone and failed in the
 *     full run, which is the signature of exactly that race.
 */
const OWN_DIR = ".vitest-mock-data-staleness";
const DIR = join(process.cwd(), OWN_DIR);
const FILE = join(DIR, "topics.csv");
let previousDir: string | undefined;

/** Write the file as another module instance would have. */
function writeTopics(rows: Record<string, unknown>[]) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(FILE, toCsv(rows, TABLE_SCHEMAS.topics), "utf8");
}

beforeEach(() => {
  previousDir = process.env.MOCK_DATA_DIR;
  process.env.MOCK_DATA_DIR = OWN_DIR;
  if (existsSync(FILE)) rmSync(FILE);
});
afterEach(() => {
  if (existsSync(FILE)) rmSync(FILE);
  // Restore, or a later file sharing this worker inherits our directory.
  if (previousDir === undefined) delete process.env.MOCK_DATA_DIR;
  else process.env.MOCK_DATA_DIR = previousDir;
});

describe("cross-instance staleness", () => {
  it("the app store picks up a table another instance wrote", () => {
    const store = new MockStore(true);

    // Prime: the instance has seen this table and holds it in memory.
    store.rows("topics").push({ slug: "mine", label: "Mine", usage_count: 0, status: "active" });
    store.persist("topics");
    expect(store.rows("topics")).toHaveLength(1);

    // Somebody else writes the file — an API route in the other module
    // graph, in the real case.
    writeTopics([
      { slug: "mine", label: "Mine", usage_count: 0, status: "active" },
      { slug: "theirs", label: "Theirs", usage_count: 0, status: "active" },
    ]);

    const slugs = store.rows("topics").map((t) => t.slug);
    expect(slugs).toContain("theirs");
  });

  it("mutates the array IN PLACE, because callers hold the reference", () => {
    const store = new MockStore(true);
    store.rows("topics").push({ slug: "a", label: "A", usage_count: 0, status: "active" });
    store.persist("topics");

    // The pattern used everywhere: `store.rows("x").push(...)`. Replacing
    // the array on reload would leave those writes landing on an orphan.
    const held = store.rows("topics");

    writeTopics([{ slug: "b", label: "B", usage_count: 0, status: "active" }]);
    store.rows("topics");

    expect(held.map((t) => t.slug)).toEqual(["b"]);
  });

  it("a test store does NOT reload — this is what keeps tests independent", () => {
    const store = new MockStore(); // default: off
    store.rows("topics").push({ slug: "mine", label: "Mine", usage_count: 0, status: "active" });
    store.persist("topics");

    // Another test file persists something entirely different.
    writeTopics([
      { slug: "from-another-test", label: "Foreign", usage_count: 0, status: "active" },
    ]);

    const slugs = store.rows("topics").map((t) => t.slug);
    expect(slugs).toEqual(["mine"]);
    expect(slugs).not.toContain("from-another-test");
  });

  it("the default is off, so a bare `new MockStore()` is always isolated", () => {
    // Pins the default. Flipping it would reintroduce cross-test
    // contamination, which shows up as an unrelated test failing later.
    writeTopics([{ slug: "preexisting", label: "Pre", usage_count: 0, status: "active" }]);

    const store = new MockStore();
    store.rows("topics").push({ slug: "fresh", label: "Fresh", usage_count: 0, status: "active" });
    store.persist("topics");

    writeTopics([{ slug: "changed", label: "Changed", usage_count: 0, status: "active" }]);
    expect(store.rows("topics").map((t) => t.slug)).toEqual(["fresh"]);
  });
});
