/**
 * 230 and 231 — the hyper recommendation path, mock driver. Every rule is
 * asserted with the hyper flag ON, and the flag-OFF behaviour is asserted
 * unchanged — except the two owner-approved classic truth fixes of 231
 * (a dormant-track partner is absent; "verified" only from a live credential),
 * which are asserted as exactly that and nothing more.
 *
 * Postgres is covered by src/lib/db/pglite/hyperRecommendations230.test.ts and
 * …231.test.ts, which also run the vocabularies and rule outcomes through both drivers.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";
import {
  HYPER_DOMAIN_TERMS, hyperContentLevel, hyperDemandCanonical, hyperDomainForText, hyperOsaDistance, hyperQueryPlan,
} from "./hyperRecommendations";

const LEARNER = "71000000-0000-4000-8000-000000000001";
const DATA_LEARNER = "71000000-0000-4000-8000-000000000002";
const PY_PARTNER = "71000000-0000-4000-8000-000000000003";
const BPSC_ONLY = "71000000-0000-4000-8000-000000000004";
const LOW_RATED = "71000000-0000-4000-8000-000000000005";
const GOOD = "71000000-0000-4000-8000-000000000006";
const GYM_ONLY = "71000000-0000-4000-8000-000000000007";
const FILLER = "71000000-0000-4000-8000-000000000008";

let store: MockStore;
const push = (table: string, rows: Row[]) => store.rows(table).push(...rows);
const rpc = (name: string, params: Record<string, unknown>, uid: string | null) => callRpc(store, name, params, uid);
const day = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * day).toISOString();
const keys = (r: { data: unknown }) => ((r.data ?? []) as Row[]).map((x) => String(x.entity_id ?? x.mentor_id));
const rowOf = (r: { data: unknown }, id: string) => ((r.data ?? []) as Row[]).find((x) => x.entity_id === id || x.mentor_id === id);
const reasonsOf = (r: { data: unknown }, id: string) => ((rowOf(r, id)?.rank_reasons ?? []) as string[]);

function flag(key: string, on: boolean, extra: Partial<Row> = {}): Row {
  return { key, enabled: on, rollout: on ? "all" : "none", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, ...extra };
}
function setHyper(on: boolean) {
  const rows = store.rows("feature_flags");
  const i = rows.findIndex((r) => r.key === "enableHyperPersonalRecommendations");
  if (i >= 0) rows.splice(i, 1);
  rows.push(flag("enableHyperPersonalRecommendations", on, { learner_enabled: on, mentor_enabled: on }));
}
function session(id: string, over: Partial<Row>): Row {
  return {
    id, title: "Untitled", description: "", vertical_key: "tech", language: "en", mentor_id: PY_PARTNER, floor_learners: 1,
    capacity: 20, price_paise: 0, scheduled_at: at(10), status: "scheduled", visibility: "public", ...over,
  };
}

beforeEach(() => {
  store = new MockStore();
  push("profiles", [
    { id: LEARNER, full_name: "Lata Learner" }, { id: DATA_LEARNER, full_name: "Aditya Analyst" },
    { id: PY_PARTNER, full_name: "Ishaan Bose" }, { id: BPSC_ONLY, full_name: "Vikram Sharma" },
    { id: LOW_RATED, full_name: "Manoj Gupta" }, { id: GOOD, full_name: "Anita Sinha" },
    { id: GYM_ONLY, full_name: "Ravi Coach" }, { id: FILLER, full_name: "Filler" },
  ]);
  push("role_memberships", [
    ...[LEARNER, DATA_LEARNER, GOOD, FILLER].map((u) => ({ user_id: u, role: "learner", status: "active" })),
    ...[PY_PARTNER, BPSC_ONLY, LOW_RATED, GOOD, GYM_ONLY].map((u) => ({ user_id: u, role: "mentor", status: "active" })),
  ]);
  push("verticals", [
    { key: "tech", label: "Technology", category: "tech", enabled: true },
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true },
    { key: "gym", label: "Fitness", category: "wellness", enabled: false },
  ]);
  push("feature_flags", [
    flag("enableSmartRecommendations", true, { anonymous_enabled: true }),
    flag("enableStrictDomainRecommendations", true, { learner_enabled: true }),
    flag("enableTrustWeightedPartnerRanking", true),
    flag("enablePersonalizedPartnerHome", true),
    flag("enableHyperPersonalRecommendations", false),
  ]);
  push("learning_domain_terms", [
    { term: "bpsc", domain_key: "competitive_civil_service", level: 1, active: true },
    { term: "sql", domain_key: "data_analytics", level: 1, active: true },
    { term: "data analyst", domain_key: "data_analytics", level: 2, active: true },
  ]);
  push("learner_profiles", [
    { user_id: LEARNER, primary_vertical_key: "tech", area_of_study: "Python programming", current_level: 2 },
    { user_id: DATA_LEARNER, primary_vertical_key: "tech", area_of_study: "Data analyst", current_level: 2 },
    { user_id: GOOD, primary_vertical_key: "bpsc", current_level: 1 },
  ]);
  push("mentor_profiles", [
    { user_id: PY_PARTNER, verified_title: "Software Engineer (Python), Zoho", domain: "tech", bio: "Patient with beginners.", rating_avg: 4.6, rating_count: 10, sessions_completed: 4 },
    { user_id: BPSC_ONLY, verified_title: "BPSC 66th Mains Qualified", domain: "bpsc", bio: "Data analyst and SQL coach, ex-FAANG.", rating_avg: 4.0, rating_count: 8, sessions_completed: 10 },
    { user_id: LOW_RATED, verified_title: "BPSC 64th Prelims Qualified", domain: "bpsc", bio: "Shortcuts.", rating_avg: 2.0, rating_count: 15, sessions_completed: 12 },
    { user_id: GOOD, verified_title: "BPSC 68th Revenue Officer", domain: "bpsc", bio: "Polity.", rating_avg: 4.6, rating_count: 40, sessions_completed: 60 },
    { user_id: GYM_ONLY, verified_title: "Certified strength coach", domain: "gym", bio: "Python-paced workouts for coders.", rating_avg: 4.0, rating_count: 3, sessions_completed: 3 },
  ]);
  push("mentor_credentials", [
    { user_id: PY_PARTNER, domain: "tech", verified_title: "Software Engineer (Python), Zoho" },
    { user_id: BPSC_ONLY, domain: "bpsc", verified_title: "BPSC 66th Mains Qualified" },
    { user_id: LOW_RATED, domain: "bpsc", verified_title: "BPSC 64th Prelims Qualified" },
    { user_id: GOOD, domain: "bpsc", verified_title: "BPSC 68th Revenue Officer" },
    { user_id: GYM_ONLY, domain: "gym", verified_title: "Certified strength coach" },
  ]);
  push("mentor_topics", [{ user_id: BPSC_ONLY, topic_slug: "sql" }]);
  push("sessions", [
    session("s-open", { title: "Python Interview Bootcamp" }),
    session("s-run-2", { title: "Python Interview Bootcamp", scheduled_at: at(11) }),
    session("s-done", { title: "Python Interview Warm-up", status: "completed", scheduled_at: at(-10) }),
    session("s-full", { title: "Python Sprint Weekend", capacity: 1 }),
    session("s-joined", { title: "Python Data Structures Clinic" }),
    session("s-soon", { title: "Python Interview Mock Panel", scheduled_at: at(3) }),
    session("s-far", { title: "Python Interview Long Prep", scheduled_at: at(40) }),
    session("s-sql", { title: "Advanced SQL Case Interviews", vertical_key: "tech", mentor_id: PY_PARTNER }),
    session("s-bpsc-low", { title: "BPSC Polity Shortcut Batch", vertical_key: "bpsc", mentor_id: LOW_RATED }),
    session("s-bpsc-good", { title: "BPSC Prelims Polity Crash Course", vertical_key: "bpsc", mentor_id: GOOD }),
  ]);
  push("session_participants", [
    { session_id: "s-full", user_id: FILLER, seat_status: "confirmed" },
    { session_id: "s-joined", user_id: LEARNER, seat_status: "confirmed" },
  ]);
  push("campaigns", [
    { id: "c-py", title: "Python interview practice group", vertical_key: "tech", status: "gathering_learners", expires_at: at(20), floor_learners: 3, visibility: "public" },
    { id: "c-sql", title: "SQL case interview prep group", vertical_key: "tech", status: "open_to_mentors", expires_at: at(20), floor_learners: 3, visibility: "public" },
    { id: "c-old", title: "Python weekend pool", vertical_key: "tech", status: "expired", expires_at: at(-2), floor_learners: 3, visibility: "public" },
  ]);
});

describe("230 vocabulary and markers (mock)", () => {
  it("places python and its siblings in a field, without touching exam names", () => {
    expect(hyperDomainForText(store, "Python Django developer")?.domain).toBe("python_programming");
    expect(hyperDomainForText(store, "Pandas for data analysis")?.domain).toBe("data_analytics");
    expect(hyperDomainForText(store, "AWS and Docker for DevOps")?.domain).toBe("cloud_devops");
    expect(hyperDomainForText(store, "BPSC Prelims Polity")?.domain).toBe("competitive_civil_service");
    expect(HYPER_DOMAIN_TERMS.some((t) => t.term === "data structures")).toBe(false);
  });
  it("reads explicit level markers only", () => {
    expect(hyperContentLevel("Advanced SQL Case Interviews")).toBe(3);
    expect(hyperContentLevel("Intermediate SQL")).toBe(2);
    expect(hyperContentLevel("SQL Basics for Beginners")).toBe(1);
    expect(hyperContentLevel("SQL for analysts")).toBeNull();
  });
});

describe("230 — the classic path is unchanged with the flag off (mock)", () => {
  it("explore still returns finished classes and both identical runs, as before 230", async () => {
    const r = await rpc("recommend_learning_feed_explore", { p_query: "python interview", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(r.error).toBeNull();
    expect(keys(r)).toEqual(expect.arrayContaining(["s-done", "s-open", "s-run-2"]));
  });
  it("the partner strip still classifies by bio when the flag is off", async () => {
    const r = await rpc("recommended_mentors_for_learner", { p_limit: 6 }, DATA_LEARNER);
    expect(r.error).toBeNull();
    // Pre-230 behaviour, deliberately preserved: "data analyst" in the BIO
    // made a BPSC-verified partner a data match. Hyper (below) refuses it.
    expect(keys(r)).toContain(BPSC_ONLY);
  });
  it("231 (7): a partner verified only in a dormant track is absent from classic search — and nothing else moves", async () => {
    // With the gym track enabled the same partner is ordinary supply; the
    // dormant run must be exactly that list with the partner taken out.
    const gym = store.rows("verticals").find((v) => v.key === "gym") as Row;
    gym.enabled = true;
    const live = keys(await rpc("recommend_learning_feed_explore", { p_query: "python", p_limit: 30, p_offset: 0 }, DATA_LEARNER));
    gym.enabled = false;
    const dormant = keys(await rpc("recommend_learning_feed_explore", { p_query: "python", p_limit: 30, p_offset: 0 }, DATA_LEARNER));
    expect(live).toContain(GYM_ONLY);
    expect(dormant).toEqual(live.filter((k) => k !== GYM_ONLY));
  });
  it("231 (8): the classic reason says 'verified' only for a live credential; the score is unchanged", async () => {
    const before = await rpc("recommend_learning_feed_explore", { p_query: "data analyst", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(reasonsOf(before, BPSC_ONLY)).toContain("matches the Learning Partner's description");
    expect(reasonsOf(before, BPSC_ONLY)).not.toContain("their verified profile matches your words");
    const py = await rpc("recommend_learning_feed_explore", { p_query: "python", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(reasonsOf(py, PY_PARTNER)).toContain("their verified profile matches your words");
    // A revoked credential is not a live one.
    (store.rows("mentor_credentials").find((c) => c.user_id === PY_PARTNER) as Row).revoked_at = at(-1);
    const revoked = await rpc("recommend_learning_feed_explore", { p_query: "python", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(reasonsOf(revoked, PY_PARTNER)).toContain("matches the Learning Partner's profile");
    expect(rowOf(revoked, PY_PARTNER)?.score).toBe(rowOf(py, PY_PARTNER)?.score);
  });
});

describe("230 — P0-1 eligibility (mock, hyper on)", () => {
  beforeEach(() => setHyper(true));

  it("no finished classes or expired pools in hyper results; sold-out keeps no readiness reason", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "python", p_limit: 50, p_offset: 0, p_use_tone: false, p_use_behavior: false }, LEARNER);
    expect(r.error).toBeNull();
    expect(keys(r)).not.toContain("s-done");
    expect(keys(r)).not.toContain("c-old");
    const full = rowOf(r, "s-full");
    expect(full).toBeDefined();
    expect((full?.metadata as Row).soldOut).toBe(true);
    expect(reasonsOf(r, "s-full")).not.toContain("has reached its learner floor");
  });

  it("automatic shelves drop sold-out and already-joined classes", async () => {
    const r = await rpc("recommend_learning_feed_strict", { p_limit: 30, p_offset: 0, p_use_tone: false, p_use_behavior: false }, LEARNER);
    expect(r.error).toBeNull();
    expect(keys(r).length).toBeGreaterThan(0);
    expect(keys(r)).not.toContain("s-full");
    expect(keys(r)).not.toContain("s-joined");
    expect(keys(r)).toContain("s-open");
  });

  it("a person's own classes and card never appear in their learner results", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "bpsc", p_limit: 50, p_offset: 0 }, GOOD);
    expect(keys(r)).not.toContain("s-bpsc-good");
    expect(keys(r)).not.toContain(GOOD);
  });
});

describe("230 — P0-2 truthful reasons (mock, hyper on)", () => {
  beforeEach(() => setHyper(true));

  it("'their verified profile matches your words' only from a live credential", async () => {
    const py = await rpc("recommend_learning_feed_hyper", { p_query: "python", p_limit: 50, p_offset: 0 }, DATA_LEARNER);
    expect(reasonsOf(py, PY_PARTNER)).toContain("their verified profile matches your words");
    // Vikram's "data analyst" is only in his bio: still listed, claim removed.
    const da = await rpc("recommend_learning_feed_hyper", { p_query: "data analyst", p_limit: 50, p_offset: 0 }, LEARNER);
    expect(keys(da)).toContain(BPSC_ONLY);
    expect(reasonsOf(da, BPSC_ONLY)).not.toContain("their verified profile matches your words");
  });

  it("'Matches your explicit timing words' only on a class within 14 days", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "python interview", p_limit: 50, p_offset: 0, p_use_tone: true }, LEARNER);
    expect(reasonsOf(r, "s-soon")).toContain("Matches your explicit timing words");
    expect(reasonsOf(r, "s-far")).not.toContain("Matches your explicit timing words");
    expect(reasonsOf(r, "c-py")).not.toContain("Matches your explicit timing words");
  });
});

describe("230 — P0-3 the explore opt-out (mock, hyper on)", () => {
  beforeEach(() => setHyper(true));

  it("explore_outside_focus = false returns in-field items only", async () => {
    await rpc("set_search_exploration_preference", { p_enabled: false }, LEARNER);
    const r = await rpc("recommend_learning_feed_explore", { p_query: "interview", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(r.error).toBeNull();
    const domains = ((r.data ?? []) as Row[]).map((x) => (x.metadata as Row).learningDomain);
    expect(domains.length).toBeGreaterThan(0);
    expect(new Set(domains)).toEqual(new Set(["python_programming"]));
    expect(keys(r)).not.toContain("s-sql");
  });

  // 269 (owner suites S8 D15, S7 A4): with NOTHING in the field for a query,
  // the matches are the results — not an empty list beside "Also worth a look".
  it("a query answered only outside the learner's field returns those answers as results", async () => {
    const r = await rpc("recommend_learning_feed_explore", { p_query: "crash course", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(r.error).toBeNull();
    const rows = (r.data ?? []) as Row[];
    expect(rows.filter((x) => !(x.metadata as Row)?.section).map((x) => x.entity_id)).toContain("s-bpsc-good");
    expect(rows.filter((x) => (x.metadata as Row)?.section)).toEqual([]);
  });

  it("…but a learner who asked to stay inside their field still gets only their field", async () => {
    await rpc("set_search_exploration_preference", { p_enabled: false }, LEARNER);
    const r = await rpc("recommend_learning_feed_explore", { p_query: "crash course", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(keys(r)).not.toContain("s-bpsc-good");
  });
});

describe("230 — P1 trust and coverage (mock, hyper on)", () => {
  beforeEach(() => setHyper(true));

  it("partners are classified by live credentials, never the bio", async () => {
    const data = await rpc("recommended_mentors_for_learner", { p_limit: 6 }, DATA_LEARNER);
    expect(keys(data)).not.toContain(BPSC_ONLY);
    const py = await rpc("recommended_mentors_for_learner", { p_limit: 6 }, LEARNER);
    expect(keys(py)).toContain(PY_PARTNER);
  });

  it("the partner feed offers pools only in the partner's verified field", async () => {
    const vikram = await rpc("mentor_opportunity_feed", { p_limit: 20, p_offset: 0 }, BPSC_ONLY);
    expect(keys(vikram)).not.toContain("c-sql");
    const ishaan = await rpc("mentor_opportunity_feed", { p_limit: 20, p_offset: 0 }, PY_PARTNER);
    expect(keys(ishaan)).toContain("c-py");
  });

  it("a partner rated below 3.0 by 3+ learners never leads on lexical relevance", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "bpsc polity", p_limit: 50, p_offset: 0 }, DATA_LEARNER);
    const order = keys(r);
    expect(order).toContain("s-bpsc-low");
    expect(order.indexOf("s-bpsc-low")).toBeGreaterThan(order.indexOf("s-bpsc-good"));
  });

  it("a partner verified only in a dormant track is not recommended", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "python", p_limit: 50, p_offset: 0 }, DATA_LEARNER);
    expect(keys(r)).not.toContain(GYM_ONLY);
  });
});

describe("230 — P2 (mock, hyper on)", () => {
  beforeEach(() => setHyper(true));

  it("identical runs collapse into one card that says how many more dates exist", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "python interview bootcamp", p_limit: 50, p_offset: 0 }, LEARNER);
    const runs = keys(r).filter((k) => k === "s-open" || k === "s-run-2");
    expect(runs).toHaveLength(1);
    expect(reasonsOf(r, runs[0]!)).toContain("1 more upcoming date of this class");
  });
});

// ── 231 ────────────────────────────────────────────────────────────────
const JAVA_LEARNER = "71000000-0000-4000-8000-000000000009";
const JAVA_PARTNER = "71000000-0000-4000-8000-000000000010";
const GUIDE = "71000000-0000-4000-8000-000000000011";

function add231Fixture() {
  push("profiles", [
    { id: JAVA_LEARNER, full_name: "Imran Ali" }, { id: JAVA_PARTNER, full_name: "Rohit Verma" }, { id: GUIDE, full_name: "Lina Dsouza" },
  ]);
  push("role_memberships", [
    { user_id: JAVA_LEARNER, role: "learner", status: "active" },
    { user_id: JAVA_PARTNER, role: "mentor", status: "active" }, { user_id: GUIDE, role: "mentor", status: "active" },
  ]);
  push("verticals", [{ key: "general", label: "Anything else", category: "research", enabled: true }]);
  push("learning_domain_terms", [
    { term: "java", domain_key: "software_development", level: 1, active: true },
    { term: "java developer", domain_key: "software_development", level: 2, active: true },
    { term: "full stack", domain_key: "software_development", level: 3, active: true },
  ]);
  push("learner_profiles", [{ user_id: JAVA_LEARNER, primary_vertical_key: "tech", area_of_study: "Java developer", current_level: 2 }]);
  push("mentor_profiles", [
    { user_id: JAVA_PARTNER, verified_title: "Java Developer, TCS Digital", domain: "tech", bio: "Core Java.", rating_avg: 4.4, rating_count: 12, sessions_completed: 15 },
    { user_id: GUIDE, verified_title: "Licensed tour guide", domain: "general", bio: "Budget travel.", rating_avg: 4.2, rating_count: 5, sessions_completed: 6 },
  ]);
  push("mentor_credentials", [{ user_id: JAVA_PARTNER, domain: "tech", verified_title: "Java Developer, TCS Digital" }]);
  push("sessions", [
    session("s-java", { title: "Core Java Interview Questions", mentor_id: JAVA_PARTNER, level: 2 }),
    session("s-fullstack", { title: "Full Stack Web Development with React", mentor_id: JAVA_PARTNER }),
    session("s-island", { title: "Exploring Java Island: Indonesia Travel Planning", vertical_key: "general", mentor_id: GUIDE }),
    session("s-sql-good", { title: "BPSC Polity Revision with Anita", vertical_key: "bpsc", mentor_id: GOOD, scheduled_at: at(12) }),
    session("s-sql-vik", { title: "BPSC Polity Revision with Vikram", vertical_key: "bpsc", mentor_id: BPSC_ONLY, scheduled_at: at(12) }),
    session("s-py-hi", { title: "Python Interview Drill (Hindi)", language: "hi" }),
    session("s-self-py", { title: "Python Data Analyst Interview Mastery", vertical_key: "general", mentor_id: BPSC_ONLY }),
  ]);
}

describe("231 — helpers (mock)", () => {
  beforeEach(add231Fixture);

  it("a homonym in its other sense is not the term", () => {
    expect(hyperDomainForText(store, "Exploring Java Island: Indonesia Travel Planning")).toBeNull();
    expect(hyperDomainForText(store, "Core Java Interview Questions")?.domain).toBe("software_development");
  });
  it("corrects misspellings against the vocabulary, never a plural or a catalogue word", () => {
    expect(hyperOsaDistance("pyhton", "python")).toBe(1);
    expect(hyperOsaDistance("intervw", "interview")).toBe(2);
    const plan = hyperQueryPlan(store, "pyhton analitics intervw");
    expect(plan).toEqual({ hq: "pyhton analitics intervw", cq: "python analytics interview", corrected: true, concepts: ["python", "analytics", "interview"] });
    expect(hyperQueryPlan(store, "Python interviews on weekends").corrected).toBe(false);
    expect(hyperQueryPlan(store, "vikram polity").corrected).toBe(false);
  });
  it("one need however it was typed", () => {
    expect(hyperDemandCanonical("SQL case interviews")).toBe("sql case interview");
    expect(hyperDemandCanonical("sql case interview prep")).toBe("sql case interview");
    expect(hyperDemandCanonical("SQL Case Interview practice help")).toBe("sql case interview");
  });
});

describe("231 — the rules (mock, hyper on)", () => {
  beforeEach(() => { add231Fixture(); setHyper(true); });

  it("#28: a 'java' search never returns Java Island; a travel query still can", async () => {
    const java = await rpc("recommend_learning_feed_explore", { p_query: "java", p_limit: 30, p_offset: 0 }, JAVA_LEARNER);
    expect(keys(java)).toContain("s-java");
    expect(keys(java)).not.toContain("s-island");
    const trip = await rpc("recommend_learning_feed_hyper", { p_query: "java island", p_limit: 30, p_offset: 0 }, JAVA_LEARNER);
    expect(keys(trip)).toContain("s-island");
  });
  it("#59: a misspelled query finds the corrected words, and says which", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "pyhton intervw", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(keys(r)).toContain("s-soon");
    expect(reasonsOf(r, "s-soon")).toContain("matches your search words: python, interview");
    expect((rowOf(r, "s-soon")?.metadata as Row).correctedQuery).toBe("python interview");
    // A correctly spelled query with no supply still returns nothing.
    const none = await rpc("recommend_learning_feed_hyper", { p_query: "kotlin", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(keys(none)).toEqual([]);
  });
  it("#54: with the same words, the better-rated partner's class leads", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "bpsc polity revision", p_limit: 30, p_offset: 0 }, DATA_LEARNER);
    const order = keys(r);
    expect(order.indexOf("s-sql-good")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("s-sql-good")).toBeLessThan(order.indexOf("s-sql-vik"));
  });
  it("#10: a non-default profile language lifts that medium when no filter is chosen", async () => {
    (store.rows("profiles").find((p) => p.id === LEARNER) as Row).preferred_language = "hi";
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "python interview", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(reasonsOf(r, "s-py-hi")).toContain("runs in your preferred language");
    const filtered = await rpc("recommend_learning_feed_hyper", { p_query: "python interview", p_language: "hi", p_limit: 30, p_offset: 0 }, LEARNER);
    expect(reasonsOf(filtered, "s-py-hi")).not.toContain("runs in your preferred language");
  });
  it("trust: an open-track class on a subject its partner holds no credential for ranks below the verified one", async () => {
    const r = await rpc("recommend_learning_feed_hyper", { p_query: "python interview", p_limit: 30, p_offset: 0 }, LEARNER);
    const order = keys(r);
    expect(order).toContain("s-self-py");
    expect(order.indexOf("s-self-py")).toBeGreaterThan(order.indexOf("s-soon"));
  });
  it("#5: 'Same learning field' only for the learner's subject; 'Related' for the broad field", async () => {
    const r = await rpc("recommend_learning_feed_strict", { p_limit: 30, p_offset: 0 }, JAVA_LEARNER);
    expect(reasonsOf(r, "s-java")).toContain("Same learning field");
    expect(reasonsOf(r, "s-fullstack").some((x) => x === "Related to your learning field")).toBe(true);
    expect(keys(r)).not.toContain("s-island");
  });
  it("#51: partner demand buckets one need typed three ways; under three learners stays hidden", async () => {
    const signal = (user: string, q: string) => ({ id: `sig-${user.slice(-2)}-${q.length}`, user_id: user, query_text: q, vertical_key: "tech",
      last_searched_at: at(-1), expires_at: at(20), visibility: "private" });
    push("learner_search_signals", [
      signal(LEARNER, "Python interview prep"), signal(DATA_LEARNER, "python interviews"), signal(FILLER, "PYTHON INTERVIEW"),
      signal(JAVA_LEARNER, "python flask for acme traders"),
    ]);
    const r = await rpc("partner_demand_summary", { p_days: 30, p_min_learners: 3 }, PY_PARTNER);
    expect(r.error).toBeNull();
    expect(r.data).toEqual([expect.objectContaining({ query_term: "python interview", learner_count: 3 })]);
  });
});
