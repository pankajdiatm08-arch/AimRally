/**
 * 114 — search surfaces past/live/future sessions, active/expired
 * campaigns, and published notes, all without any consent gate. This is
 * deliberately a different rule from 110's pool matching: that opt-in
 * exists to protect a PERSON's private search intent from a stranger; a
 * published note, a completed class or an expired learning-pool request
 * are already public, so surfacing them in search needs no second gate.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const LEARNER = "40000000-0000-4000-8000-000000000001";
const MENTOR = "40000000-0000-4000-8000-000000000002";
const AUTHOR = "40000000-0000-4000-8000-000000000003";

let store: MockStore;

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

async function search(query: string) {
  return callRpc(store, "recommend_learning_feed", { p_query: query, p_limit: 30, p_offset: 0 }, null);
}

function kinds(result: { data: unknown }): string[] {
  return (result.data as { kind: string }[]).map((r) => r.kind);
}

function titles(result: { data: unknown }): string[] {
  return (result.data as { title: string }[]).map((r) => r.title);
}

beforeEach(() => {
  store = new MockStore();
  push("profiles", [
    { id: LEARNER, full_name: "Ravi Learner" },
    { id: MENTOR, full_name: "Anita Mentor" },
    { id: AUTHOR, full_name: "Priya Author" },
  ]);
  push("verticals", [{ key: "bpsc", label: "BPSC", category: "exam", enabled: true }]);
  push("feature_flags", [
    { key: "enableSmartRecommendations", enabled: true, learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
    { key: "enableRecommendationDiversity", enabled: false, learner_enabled: null, mentor_enabled: null, anonymous_enabled: false },
  ]);
});

function baseSession(overrides: Partial<Row>): Row {
  return {
    id: `session-${Math.random()}`, title: "GATE CSE crash course", description: "Interview practice",
    vertical_key: "bpsc", language: "en", mentor_id: MENTOR, floor_learners: 1,
    price_per_learner_paise: 10000, scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    status: "scheduled", ...overrides,
  };
}

function baseCampaign(overrides: Partial<Row>): Row {
  return {
    id: `campaign-${Math.random()}`, title: "GATE CSE learning pool", description: "Group request",
    vertical_key: "bpsc", per_learner_paise: 10000, floor_learners: 3,
    expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), status: "gathering_learners", ...overrides,
  };
}

describe("session lifecycle in search", () => {
  it("finds a future scheduled session", async () => {
    push("sessions", [baseSession({ status: "scheduled" })]);
    const result = await search("gate cse");
    expect(kinds(result)).toContain("session");
  });

  it("finds a live session and scores it above a future one", async () => {
    push("sessions", [
      baseSession({ id: "future", status: "scheduled" }),
      baseSession({ id: "live", status: "live" }),
    ]);
    const result = await search("gate cse");
    const rows = result.data as { entity_id: string; score: number }[];
    const live = rows.find((r) => r.entity_id === "live")!;
    const future = rows.find((r) => r.entity_id === "future")!;
    expect(live.score).toBeGreaterThan(future.score);
  });

  it("finds a completed session with a distinct rank reason", async () => {
    push("sessions", [baseSession({ status: "completed" })]);
    const result = await search("gate cse");
    const rows = result.data as { rank_reasons: string[] }[];
    expect(rows.some((r) => r.rank_reasons.includes("a completed class — see how it went"))).toBe(true);
  });

  it("excludes a cancelled, no-show, or not-held session", async () => {
    push("sessions", [
      baseSession({ id: "a", status: "cancelled" }),
      baseSession({ id: "b", status: "mentor_no_show" }),
      baseSession({ id: "c", status: "not_held" }),
    ]);
    const result = await search("gate cse");
    expect(kinds(result)).not.toContain("session");
  });
});

describe("campaign lifecycle in search", () => {
  it("finds an active, unexpired campaign", async () => {
    push("campaigns", [baseCampaign({ status: "gathering_learners" })]);
    const result = await search("gate cse");
    expect(kinds(result)).toContain("campaign");
  });

  it("finds an expired campaign with a demand-signal rank reason", async () => {
    push("campaigns", [baseCampaign({ status: "expired", expires_at: new Date(Date.now() - 86_400_000).toISOString() })]);
    const result = await search("gate cse");
    const rows = result.data as { rank_reasons: string[] }[];
    expect(rows.some((r) => r.rank_reasons.includes("similar demand existed before — you could start a new one"))).toBe(true);
  });

  it("excludes a cancelled campaign", async () => {
    push("campaigns", [baseCampaign({ status: "cancelled" })]);
    const result = await search("gate cse");
    expect(kinds(result)).not.toContain("campaign");
  });

  it("excludes an active-status campaign that has already expired without being swept", async () => {
    push("campaigns", [baseCampaign({ status: "gathering_learners", expires_at: new Date(Date.now() - 86_400_000).toISOString() })]);
    const result = await search("gate cse");
    expect(kinds(result)).not.toContain("campaign");
  });
});

describe("published notes in search — no consent gate, unlike pool matching", () => {
  it("finds a published note matching the query in its title", async () => {
    push("published_notes", [{
      id: "note-1", author_id: AUTHOR, vertical_key: "bpsc", title: "GATE CSE derivative shortcuts",
      body: "Product rule, chain rule.", status: "published", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }]);
    const result = await search("gate cse");
    expect(kinds(result)).toContain("note");
    expect(titles(result)).toContain("GATE CSE derivative shortcuts");
  });

  it("finds a published note matching the query only in its body", async () => {
    push("published_notes", [{
      id: "note-2", author_id: AUTHOR, vertical_key: "bpsc", title: "Interview prep notes",
      body: "Covers GATE CSE mock interview structure in depth.", status: "published", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }]);
    const result = await search("gate cse");
    expect(kinds(result)).toContain("note");
  });

  it("excludes a hidden note", async () => {
    push("published_notes", [{
      id: "note-3", author_id: AUTHOR, vertical_key: "bpsc", title: "GATE CSE removed note",
      body: "Body text.", status: "hidden", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }]);
    const result = await search("gate cse");
    expect(kinds(result)).not.toContain("note");
  });

  it("ranks a more-upvoted note above an equally relevant less-upvoted one", async () => {
    push("published_notes", [
      { id: "low", author_id: AUTHOR, vertical_key: "bpsc", title: "GATE CSE notes A", body: "x", status: "published", created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      { id: "high", author_id: AUTHOR, vertical_key: "bpsc", title: "GATE CSE notes B", body: "x", status: "published", created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    ]);
    push("note_votes", [
      { note_id: "high", user_id: LEARNER, vote: 1, created_at: new Date().toISOString() },
    ]);
    const result = await search("gate cse");
    const rows = result.data as { entity_id: string; score: number }[];
    const low = rows.find((r) => r.entity_id === "low")!;
    const high = rows.find((r) => r.entity_id === "high")!;
    expect(high.score).toBeGreaterThan(low.score);
  });
});
