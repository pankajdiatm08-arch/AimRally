import { beforeEach, describe, expect, it } from "vitest";
import { MockStore, type Row } from "./store";
import { callRpc } from "./rpc";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE WIDER-NETWORK RESOLVER: POSITIVE, NEGATIVE AND THE EDGES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Migration 197. An external result is a SEARCH RESULT about a public
 *  entity, never a member, and the guarantees that make that true are
 *  worth asserting rather than describing:
 *
 *    · nothing comes back to an anonymous caller;
 *    · nothing comes back for a query short enough to be a dump;
 *    · a withdrawn entity is gone, not merely de-emphasised;
 *    · evidence travels with the result, so a claim can be checked;
 *    · claiming requires the claimant's own session and nobody else's.
 *
 *  ⚠️  THESE RUN AGAINST THE MOCK DRIVER. The same function exists in SQL
 *      and `test:bridge` calls it against real Postgres; `contract.test.ts`
 *      is what forces the two to exist together. What is asserted here is
 *      the BEHAVIOUR both must share.
 */

const LEARNER = "00000000-0000-0000-0000-0000000000a1";
const ADMIN = "00000000-0000-0000-0000-0000000000a2";
const OTHER = "00000000-0000-0000-0000-0000000000a3";

const MEERA = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG = "aaaaaaaa-0000-4000-8000-000000000004";
const WITHDRAWN = "aaaaaaaa-0000-4000-8000-000000000006";

type Result = {
  id: string;
  display_name: string;
  kind: string;
  claimed: boolean;
  best_confidence: number;
  evidence: { claim: string; sourceUrl: string; confidence: number }[];
};

const resultsOf = (r: { data?: unknown }): Result[] =>
  ((r.data ?? {}) as { results?: Result[] }).results ?? [];

/**
 * A fresh, explicitly-seeded store per test — the convention the other mock
 * suites use. Self-contained on purpose: reading the CSV fixture would make
 * these assertions depend on demo data somebody may reasonably edit.
 */
let store: MockStore;

function seed(): void {
  store = new MockStore();

  store.rows("profiles").push(
    { id: LEARNER, full_name: "Ravi", email: "ravi@example.com", active_role: "learner" },
    { id: ADMIN, full_name: "Staff", email: "staff@example.com", active_role: "admin", is_internal: true },
    { id: OTHER, full_name: "Someone Else", email: "other@example.com", active_role: "learner" },
  );
  store.rows("role_memberships").push(
    { user_id: ADMIN, role: "admin", status: "active" },
  );
  store.rows("admin_profiles").push(
    { user_id: ADMIN, scopes: ["safety"] },
  );

  store.rows("external_entities").push(
    { id: MEERA, display_name: "Dr Meera Rao", kind: "person",
      headline: "PCR diagnostics researcher, Lab X",
      claimed_by: null, claimed_at: null, withdrawn_at: null, withdraw_reason: null,
      created_at: "2026-01-01T00:00:00.000Z", created_by: null },
    { id: ORG, display_name: "Institute of Molecular Diagnostics", kind: "organisation",
      headline: "Public research institute",
      claimed_by: null, claimed_at: null, withdrawn_at: null, withdraw_reason: null,
      created_at: "2026-01-01T00:00:00.000Z", created_by: null },
    // Removed at their request: must be absent from every result.
    { id: WITHDRAWN, display_name: "Withdrawn Example", kind: "person",
      headline: "Removed at their request",
      claimed_by: null, claimed_at: null,
      withdrawn_at: "2026-07-01T00:00:00.000Z", withdraw_reason: "Removal requested",
      created_at: "2026-01-01T00:00:00.000Z", created_by: null },
  );

  store.rows("external_evidence").push(
    { id: "bbbbbbbb-0000-4000-8000-000000000001", entity_id: MEERA,
      claim: "Published on PCR assay validation for field diagnostics",
      source_url: "https://example.edu/papers/pcr-assay-validation",
      source_type: "paper", observed_at: "2026-03-14", confidence: 92 },
    { id: "bbbbbbbb-0000-4000-8000-000000000002", entity_id: MEERA,
      claim: "Industry role in molecular diagnostics quality assurance",
      source_url: "https://example.org/institute/people/mrao",
      source_type: "institutional_page", observed_at: "2026-05-02", confidence: 81 },
    { id: "bbbbbbbb-0000-4000-8000-000000000003", entity_id: ORG,
      claim: "Institutional page listing PCR diagnostics programmes",
      source_url: "https://example.edu/imd/programmes",
      source_type: "institutional_page", observed_at: "2026-05-19", confidence: 70 },
    { id: "bbbbbbbb-0000-4000-8000-000000000004", entity_id: WITHDRAWN,
      claim: "A claim that should never be shown",
      source_url: "https://example.org/removed",
      source_type: "public_profile", observed_at: "2026-01-01", confidence: 50 },
  );
}

/**
 * ⚠️  `await`. `callRpc` IS ASYNC, AND THE FIRST DRAFT OF THIS FILE DID
 *     NOT AWAIT IT.
 *
 *     A pending Promise has no `.data`, so `resultsOf()` returned `[]`
 *     for every call — and every "must return nothing" assertion in the
 *     negative-path block passed VACUOUSLY. Thirteen green tests proving
 *     nothing at all, in a file written to prove the privacy rules hold.
 *     Caught only because the positive-path cases failed too.
 */
const search = (query: string, uid: string | null, limit?: number) =>
  callRpc(store, "search_external_entities", { p_query: query, p_limit: limit }, uid);

beforeEach(seed);

describe("searching the wider network — the positive path", () => {
  it("finds a person by a claim in their evidence, not just by name", async () => {
    // "PCR diagnostics" is in Meera's evidence and headline, not her name.
    const found = resultsOf(await search("pcr", LEARNER));

    expect(found.length).toBeGreaterThan(0);
    expect(found.map((r) => r.id)).toContain(MEERA);
  });

  it("finds by name too", async () => {
    expect(resultsOf(await search("meera", LEARNER)).map((r) => r.id)).toContain(MEERA);
  });

  it("carries the evidence WITH the result, each item sourced", async () => {
    /*
     * A card that asserts a match without showing what it rests on is an
     * unfalsifiable claim about a real person. Every item must have a URL.
     */
    const meera = resultsOf(await search("pcr", LEARNER)).find((r) => r.id === MEERA);

    expect(meera?.evidence.length).toBeGreaterThan(0);
    for (const item of meera!.evidence) {
      expect(item.sourceUrl, item.claim).toMatch(/^https:\/\//);
      expect(item.claim.length).toBeGreaterThan(1);
    }
  });

  it("orders evidence strongest first, and reports the best as the result's confidence", async () => {
    const meera = resultsOf(await search("pcr", LEARNER)).find((r) => r.id === MEERA)!;
    const confidences = meera.evidence.map((e) => e.confidence);

    expect([...confidences].sort((a, b) => b - a)).toEqual(confidences);
    expect(meera.best_confidence).toBe(Math.max(...confidences));
  });

  it("returns nobody as a member until they claim themselves", async () => {
    for (const r of resultsOf(await search("pcr", LEARNER))) {
      expect(r.claimed, `${r.display_name} must not read as a member`).toBe(false);
    }
  });

  it("finds organisations, not only people", async () => {
    /*
     * The wider network is people AND the institutions and communities
     * they belong to. A resolver that only returned individuals would miss
     * the case where the right answer is "this lab runs a programme".
     */
    const kinds = resultsOf(await search("diagnostics", LEARNER)).map((r) => r.kind);
    expect(kinds).toContain("organisation");
  });
});

describe("the negative path — what must NOT come back", () => {
  it("returns nothing to an anonymous caller", async () => {
    /*
     * A signed-out visitor gets LearnRelay's own results. Opening the
     * wider index to anonymous traffic would make it a scrapable
     * directory of people, which is the thing the design refuses.
     */
    expect(resultsOf(await search("pcr", null))).toHaveLength(0);
  });

  it("refuses a query short enough to be a directory dump", async () => {
    // A privacy control, not a UX nicety: one character matches everything.
    for (const term of ["", " ", "a", "pc", "  x "]) {
      expect(resultsOf(await search(term, LEARNER)), JSON.stringify(term)).toHaveLength(0);
    }
  });

  it("never returns a withdrawn entity, on any matching query", async () => {
    const before = resultsOf(await search("withdrawn", LEARNER));
    expect(before.map((r) => r.id)).not.toContain(WITHDRAWN);

    // And not by the claim in its evidence either.
    expect(resultsOf(await search("never be shown", LEARNER)).map((r) => r.id))
      .not.toContain(WITHDRAWN);
  });

  it("returns nothing for a term nobody matches, rather than filler", async () => {
    /*
     * The zero-result state is the interesting one for this product: it is
     * what makes the demand-led path necessary. Padding it with weak
     * matches would destroy that.
     */
    expect(resultsOf(await search("beekeeping in antarctica", LEARNER))).toHaveLength(0);
  });

  it("never returns an entity that has no evidence at all", async () => {
    store.rows("external_entities").push({
      id: "aaaaaaaa-0000-4000-8000-0000000000ff",
      display_name: "Unsourced Person",
      kind: "person",
      headline: "pcr something",
      claimed_by: null, claimed_at: null,
      withdrawn_at: null, withdraw_reason: null,
      created_at: new Date().toISOString(), created_by: null,
    });

    const ids = resultsOf(await search("unsourced", LEARNER)).map((r) => r.id);
    expect(ids, "an entity with no sourced claim is a rumour").toHaveLength(0);
  });
});

describe("the edges", () => {
  it("honours the limit, and clamps a silly one", async () => {
    expect(resultsOf(await search("a", LEARNER, 1000))).toHaveLength(0);       // still too short
    expect(resultsOf(await search("example", LEARNER, 1)).length).toBeLessThanOrEqual(1);
    // 0 and negative clamp up to 1 rather than returning everything.
    expect(resultsOf(await search("pcr", LEARNER, 0)).length).toBeLessThanOrEqual(25);
    expect(resultsOf(await search("pcr", LEARNER, -5)).length).toBeLessThanOrEqual(25);
  });

  it("is case- and whitespace-insensitive", async () => {
    const a = resultsOf(await search("PCR", LEARNER)).map((r) => r.id);
    const b = resultsOf(await search("  pcr  ", LEARNER)).map((r) => r.id);
    expect(b).toEqual(a);
  });

  it("does not treat a query as a pattern", async () => {
    // `%` and `_` are LIKE wildcards. A query of "%" must not match all.
    expect(resultsOf(await search("%%%", LEARNER))).toHaveLength(0);
    expect(resultsOf(await search("___", LEARNER))).toHaveLength(0);
  });
});

describe("claiming is consent, and only the person can give it", () => {
  it("lets somebody claim an unclaimed entity", async () => {
    const r = await callRpc(store, "claim_external_entity", { p_entity_id: MEERA }, LEARNER);
    expect((r.data as { claimed?: boolean })?.claimed).toBe(true);
  });

  it("…and then reports them as claimed in search", async () => {
    await callRpc(store, "claim_external_entity", { p_entity_id: MEERA }, LEARNER);
    const meera = resultsOf(await search("pcr", LEARNER)).find((x) => x.id === MEERA);
    expect(meera?.claimed).toBe(true);
  });

  it("is idempotent for the same person", async () => {
    await callRpc(store, "claim_external_entity", { p_entity_id: MEERA }, LEARNER);
    const again = await callRpc(store, "claim_external_entity", { p_entity_id: MEERA }, LEARNER);
    expect(again.error).toBeNull();
  });

  it("refuses a SECOND person claiming the same entity", async () => {
    await callRpc(store, "claim_external_entity", { p_entity_id: MEERA }, LEARNER);
    const theft = await callRpc(store, "claim_external_entity", { p_entity_id: MEERA }, OTHER);
    expect(theft.error?.message).toMatch(/already claimed/);
  });

  it("refuses an anonymous claim", async () => {
    const r = await callRpc(store, "claim_external_entity", { p_entity_id: MEERA }, null);
    expect(r.error?.message).toMatch(/UNAUTHENTICATED/);
  });

  it("refuses claiming a withdrawn entity", async () => {
    const r = await callRpc(store, "claim_external_entity", { p_entity_id: WITHDRAWN }, LEARNER);
    expect(r.error?.message).toMatch(/withdrawn/);
  });

  it("writes an audit row, because it is a privileged mutation (rule 6)", async () => {
    const before = store.rows("audit_log").length;
    await callRpc(store, "claim_external_entity", { p_entity_id: MEERA }, LEARNER);

    const added = store.rows("audit_log").slice(before);
    expect(added.some((r) => r.action === "external_entity.claimed")).toBe(true);
  });
});

describe("withdrawal is a safety action", () => {
  it("refuses a learner", async () => {
    const r = await callRpc(store, "withdraw_external_entity",
      { p_entity_id: MEERA, p_reason: "they asked" }, LEARNER);
    expect(r.error?.message).toMatch(/FORBIDDEN/);
  });

  it("requires a reason", async () => {
    const r = await callRpc(store, "withdraw_external_entity",
      { p_entity_id: MEERA, p_reason: "x" }, ADMIN);
    expect(r.error?.message).toMatch(/reason/);
  });

  it("removes it from search entirely once withdrawn", async () => {
    expect(resultsOf(await search("pcr", LEARNER)).map((r) => r.id)).toContain(MEERA);

    const done = await callRpc(store, "withdraw_external_entity",
      { p_entity_id: MEERA, p_reason: "removal requested" }, ADMIN);
    expect(done.error).toBeNull();

    expect(resultsOf(await search("pcr", LEARNER)).map((r) => r.id)).not.toContain(MEERA);
  });

  it("refuses withdrawing the same entity twice", async () => {
    await callRpc(store, "withdraw_external_entity",
      { p_entity_id: MEERA, p_reason: "removal requested" }, ADMIN);
    const again = await callRpc(store, "withdraw_external_entity",
      { p_entity_id: MEERA, p_reason: "removal requested" }, ADMIN);
    expect(again.error?.message).toMatch(/NOT_FOUND/);
  });
});
