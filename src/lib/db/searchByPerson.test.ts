/**
 * 199 — searching a person's NAME finds their work, not just their card.
 *
 * `/search?q=Anita` answered "1 relevant option" — her profile — while she
 * ran several public classes. `recommend_learning_feed` matched a session on
 * its title, description and topics and never on `profiles.full_name`, even
 * though that join was already there supplying the card's own subtitle.
 *
 * ⚠️  THESE TESTS COVER THE MOCK. Real Postgres is covered over HTTP by
 *     `npm run probe:search-by-person`, which is where the `or` added inside
 *     150's where-clause can be shown not to have opened a visibility hole.
 *     Both matter: the mock is the default driver and 1400+ tests run on it,
 *     and a divergence between the two is the class of defect 199's own
 *     migration comment warns about.
 *
 * ⚠️  EVERY `callRpc` IS AWAITED. A pending Promise has no `.data`, so
 *     `expect(result.data).toHaveLength(0)` passes trivially without the
 *     await — which is exactly how 13 privacy assertions in
 *     `externalDiscovery.test.ts` passed while testing nothing.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const LEARNER = "70000000-0000-4000-8000-000000000002";
const ANITA = "70000000-0000-4000-8000-000000000003";
const OTHER = "70000000-0000-4000-8000-000000000004";

let store: MockStore;

const push = (table: string, rows: Row[]): void => { store.rows(table).push(...rows); };

async function feed(query: string, uid: string | null = LEARNER) {
  const result = await callRpc(
    store, "recommend_learning_feed", { p_query: query, p_limit: 30, p_offset: 0 }, uid
  );
  expect(result.error).toBeNull();
  return result.data as Array<{
    kind: string; title: string; entity_id: string; score: number; rank_reasons: string[];
  }>;
}

const titles = (rows: Array<{ title: string }>) => rows.map((r) => r.title);

/** Indexing a possibly-empty array is exactly the case these tests are about. */
function first<T>(rows: T[]): T {
  if (rows.length === 0) throw new Error("expected at least one row, got none");
  return rows[0] as T;
}

function futureSession(overrides: Partial<Row>): Row {
  return {
    id: `session-${overrides.title ?? Math.random()}`,
    title: "Untitled class", description: "", vertical_key: "bpsc", language: "en",
    mentor_id: ANITA, floor_learners: 1, price_paise: 0, visibility: "public",
    scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    status: "scheduled", ...overrides,
  };
}

beforeEach(() => {
  store = new MockStore();
  push("profiles", [
    { id: LEARNER, full_name: "Ravi Learner" },
    { id: ANITA, full_name: "Anita Qualifier" },
    { id: OTHER, full_name: "Bhavesh Kumar" },
  ]);
  push("role_memberships", [
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: ANITA, role: "mentor", status: "active" },
    { user_id: OTHER, role: "mentor", status: "active" },
  ]);
  push("mentor_profiles", [
    { user_id: ANITA, verified_title: "BPSC 2024 Mains Qualifier", domain: "bpsc", sessions_completed: 4 },
  ]);
  push("verticals", [{ key: "bpsc", label: "BPSC", category: "exam", enabled: true }]);
  push("feature_flags", [
    { key: "enableSmartRecommendations", enabled: true, learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
  ]);
});

describe("a class is findable by the name of the person teaching it", () => {
  it("returns Anita's classes for the query 'Anita', not just her profile", async () => {
    push("sessions", [
      futureSession({ title: "Answer writing under time pressure" }),
      futureSession({ title: "Bihar geography sprint" }),
      futureSession({ title: "Somebody else's class", mentor_id: OTHER }),
    ]);

    const rows = await feed("Anita");
    const sessions = rows.filter((r) => r.kind === "session");

    expect(titles(sessions).sort()).toEqual([
      "Answer writing under time pressure", "Bihar geography sprint",
    ]);
    // Her card is still there. The fix ADDS retrieval; it replaces nothing.
    expect(rows.some((r) => r.kind === "mentor" && r.title === "Anita Qualifier")).toBe(true);
  });

  it("says why each one appeared — the page promises every result explains itself", async () => {
    push("sessions", [futureSession({ title: "Answer writing under time pressure" })]);
    const row = first((await feed("Anita")).filter((r) => r.kind === "session"));
    expect(row.rank_reasons).toContain("taught by the Learning Partner you named");
  });

  it("does not claim a name match when the TITLE is what matched", async () => {
    push("sessions", [futureSession({ title: "Bihar geography sprint" })]);
    const row = first((await feed("geography")).filter((r) => r.kind === "session"));
    expect(row.rank_reasons).toContain("matches your words in the title");
    expect(row.rank_reasons).not.toContain("taught by the Learning Partner you named");
  });

  /*
   * ⚠️  A NAME MATCH MUST NOT OUTRANK A TITLE MATCH. Otherwise a prolific
   *     partner's whole catalogue buries the one class that is literally
   *     about the thing you asked for.
   */
  it("ranks a title match above a class merely taught by the named person", async () => {
    push("sessions", [
      futureSession({ title: "Anita's method explained", mentor_id: OTHER }),
      futureSession({ title: "Bihar geography sprint", mentor_id: ANITA }),
    ]);
    const sessions = (await feed("anita")).filter((r) => r.kind === "session");
    // Both must be RETRIEVED, or this asserts ordering over one row and
    // passes with the name predicate removed entirely — which it did, until
    // a mutation run showed it up.
    expect(titles(sessions)).toHaveLength(2);
    expect(first(sessions).title).toBe("Anita's method explained");
    expect(first(sessions).score).toBeGreaterThan(first(sessions.slice(1)).score);
  });

  it("finds nothing for a name nobody has — the predicate is a filter, not a passthrough", async () => {
    push("sessions", [futureSession({ title: "Bihar geography sprint" })]);
    expect(await feed("Zzzqwx")).toHaveLength(0);
  });
});

/*
 * ⚠️  THE HIGHEST-VALUE TEST HERE. 199 adds an `or` INSIDE the where-clause
 *     that 150 had just narrowed for visibility. An `or` in the wrong pair of
 *     brackets is exactly how a hidden class becomes searchable again, and it
 *     would be invisible — the class simply appears, looking correct.
 */
describe("the name match does not reopen anything 150 closed", () => {
  it("still hides an unlisted class, even from a search for its partner", async () => {
    push("sessions", [
      futureSession({ title: "Private cohort revision", visibility: "unlisted" }),
      futureSession({ title: "Open to anybody" }),
    ]);
    const sessions = (await feed("Anita")).filter((r) => r.kind === "session");
    expect(titles(sessions)).toEqual(["Open to anybody"]);
  });

  it("still hides a cancelled class from a search for its partner", async () => {
    push("sessions", [
      futureSession({ title: "Called off", status: "cancelled" }),
      futureSession({ title: "Open to anybody" }),
    ]);
    const sessions = (await feed("Anita")).filter((r) => r.kind === "session");
    expect(titles(sessions)).toEqual(["Open to anybody"]);
  });
});

describe("the same rule for pools and notes, where the name is also on the card", () => {
  it("finds a pool by the partner who ACCEPTED it", async () => {
    push("campaigns", [
      {
        id: "pool-accepted", title: "Group we formed ourselves", description: "",
        vertical_key: "bpsc", status: "mentor_accepted", mentor_id: ANITA,
        visibility: "public", per_learner_paise: 59900, floor_learners: 3,
        expires_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      },
    ]);
    const pools = (await feed("Anita")).filter((r) => r.kind === "campaign");
    expect(titles(pools)).toEqual(["Group we formed ourselves"]);
    expect(first(pools).rank_reasons).toContain("the Learning Partner you named has taken this group");
  });

  /*
   * A pool still looking for somebody has no partner, so no name can reach
   * it. Worth asserting rather than assuming: a `coalesce(…,'')` compared
   * with `like '%'||q||'%'` would match EVERY pool if `q` were empty, and
   * this is the row that would show it.
   */
  it("does not find a pool that has no partner yet, by anyone's name", async () => {
    push("campaigns", [
      {
        id: "pool-open", title: "Still gathering", description: "",
        vertical_key: "bpsc", status: "gathering_learners", mentor_id: null,
        visibility: "public", per_learner_paise: 59900, floor_learners: 3,
        expires_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      },
    ]);
    expect((await feed("Anita")).filter((r) => r.kind === "campaign")).toHaveLength(0);
    expect((await feed("Bhavesh")).filter((r) => r.kind === "campaign")).toHaveLength(0);
  });

  it("finds a published note by its author's name", async () => {
    push("published_notes", [
      {
        id: "note-1", title: "How I structured my answers", body: "…",
        author_id: ANITA, vertical_key: "bpsc", status: "published", attachment_path: null,
      },
    ]);
    const notes = (await feed("Anita")).filter((r) => r.kind === "note");
    expect(titles(notes)).toEqual(["How I structured my answers"]);
    expect(first(notes).rank_reasons).toContain("written by the member you named");
  });

  it("does not find a draft note by its author's name", async () => {
    push("published_notes", [
      {
        id: "note-draft", title: "Unfinished thoughts", body: "…",
        author_id: ANITA, vertical_key: "bpsc", status: "draft", attachment_path: null,
      },
    ]);
    expect((await feed("Anita")).filter((r) => r.kind === "note")).toHaveLength(0);
  });
});
