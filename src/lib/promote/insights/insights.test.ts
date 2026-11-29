import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { seedSynonyms, seedVocabulary } from "@/lib/demandSignals/seedVocabulary.testkit";
import { compileVocabulary, EMPTY_RAW_VOCABULARY } from "@/lib/demandSignals/vocabularyModel";
import { DEFAULT_FIT_SETTINGS } from "./scoring";
import { placeFactsSchema } from "./schemas";
import { buildInsights, funnelTotals, poolConcepts } from "./service";
import type { FunnelRow, InsightPlace, RawInsights } from "./types";
import { INSIGHT_LIMITS, PROMOTE_INSIGHTS_FLAG } from "./vocabulary";

/**
 * 246 — the pure half of Promote insights. The real-Postgres half, with the
 * owner's fourteen cases, is `src/lib/db/pglite/promoteInsights.test.ts`.
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const sql246 = readFileSync(
  join(MIGRATIONS, readdirSync(MIGRATIONS).find((f) => f.startsWith("246_")) ?? "missing-246.sql"),
  "utf8",
);

const NOW = Date.parse("2026-10-06T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

const place = (over: Partial<InsightPlace> & { id: string }): InsightPlace => ({
  ref: `ch_${over.id}`,
  name: over.id,
  kind: "telegram",
  languages: ["hi"],
  sortWeight: 100,
  joinMode: "open",
  topics: [],
  linksAllowed: true,
  memberCount: 10_000,
  lastActivityAt: daysAgo(3),
  lastVerifiedAt: daysAgo(1),
  activityNote: null,
  history: { pools: 0, visits: 0, healthy: 0 },
  ...over,
});

const funnelRow = (over: Partial<FunnelRow> & { ref: string }): FunnelRow => ({
  name: null, own: false, visits: 0, visitors: 0, joins: 0, assists: 0, multiTouchJoins: 0, paid: 0, capturedPaise: 0,
  refunded: 0, refundedPaise: 0, healthy: 0, healthyPaise: 0, attended: 0, completed: 0, repeatBuyers: 0,
  repeatValuePaise: 0, repeatValueWithheld: false, partnersApplied: 0, partnersApproved: 0, partnerAccepted: false,
  ...over,
});

const raw = (places: InsightPlace[], funnel: FunnelRow[] = []): RawInsights => ({
  campaign: {
    id: "pool", title: "BPSC Mains answer writing group", description: "Daily answer writing for BPSC Mains, explained in Hindi.",
    mentorOutline: null, verticalKey: "zz_track", verticalLabel: "Test track", status: "gathering_learners",
    hasPartner: false, perLearnerPaise: 9900,
  },
  language: "hi",
  languageSource: "class",
  settings: { ...DEFAULT_FIT_SETTINGS, repeatValueMinPeople: 3 },
  places,
  funnel,
  paths: [],
  attributionWindowDays: 30,
  canEditFacts: false,
  generatedAt: daysAgo(0),
});

describe("246 — the flag and the limits are the migration's", () => {
  it("ships the flag off, as a child of Promote", () => {
    expect(PROMOTE_INSIGHTS_FLAG).toBe("enablePromoteInsights");
    expect(sql246).toMatch(/'enablePromoteInsights',[\s\S]*?'none', false, false, false,\s*false, true, 'enablePromoteChannels'/);
    expect(sql246).toMatch(/parent_key = 'enablePromoteChannels',\s*rollout = 'none';/);
  });

  it("pins every limit to the number the SQL enforces", () => {
    expect(sql246).toContain(`cardinality(v_topics) > ${INSIGHT_LIMITS.maxTopics}`);
    expect(sql246).toContain(`length(v_note) > ${INSIGHT_LIMITS.noteMax}`);
    expect(sql246).toContain(`length(v_reason) < ${INSIGHT_LIMITS.reasonMin}`);
    expect(sql246).toMatch(new RegExp(`between 1 and ${INSIGHT_LIMITS.noteMax}\\)`));
  });

  it("keeps the fit settings' defaults equal to the scorer's", () => {
    const d = DEFAULT_FIT_SETTINGS;
    for (const [column, value] of [
      ["stale_after_days", d.staleAfterDays], ["stale_penalty", d.stalePenalty], ["unknown_activity_penalty", d.unknownActivityPenalty],
      ["min_sample_visits", d.minSampleVisits], ["prior_visits", d.priorVisits], ["history_boost_cap", d.historyBoostCap],
      ["full_boost_rate_bp", d.fullBoostRateBp], ["size_points_max", d.sizePointsMax],
    ] as const) {
      expect(sql246, column).toMatch(new RegExp(`${column}\\s+integer not null default ${value}\\b`));
    }
  });
});

describe("246 — the pool's concepts come from its own words, through 235's reader", () => {
  it("finds the exam, the stage and the skill; leaves out the generic wants", () => {
    const keys = poolConcepts(raw([]).campaign, seedVocabulary(), seedSynonyms()).map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(["bpsc", "mains", "answer_writing"]));
    expect(keys).not.toContain("study_group");
    expect(keys).not.toContain("preparation");
  });

  it("an unreadable vocabulary is reported, not guessed", () => {
    // Exactly what `demandVocabulary()` falls back to when the tables cannot be read.
    const empty = compileVocabulary(EMPTY_RAW_VOCABULARY, { degraded: true });
    const built = buildInsights(raw([place({ id: "a", topics: ["bpsc"] })]), empty, [], NOW);
    expect(built.concepts).toEqual([]);
    expect(built.conceptsDegraded).toBe(true);
    expect(built.ranked[0]?.fit.parts.topic).toBe(0);
  });
});

describe("246 — ranking and totals", () => {
  it("ranks a targeted place above a broad one and a forbidding one last", () => {
    const built = buildInsights(
      raw([
        place({ id: "broad", memberCount: 1_000_000, languages: [], topics: ["bpsc", "upsc", "ssc", "bank_po", "railway", "cuet", "jee", "neet"] }),
        place({ id: "targeted", memberCount: 20_000, topics: ["bpsc", "mains", "answer_writing"] }),
        place({ id: "nolinks", linksAllowed: false, topics: ["bpsc", "mains", "answer_writing"] }),
      ]),
      seedVocabulary(),
      seedSynonyms(),
      NOW,
    );
    expect(built.ranked.map((r) => r.place.id)).toEqual(["targeted", "broad", "nolinks"]);
    expect(built.ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(built.ranked[2]?.fit.unsuitable).toBe(true);
  });

  it("adds a funnel up without inventing people", () => {
    const t = funnelTotals([
      funnelRow({ ref: "ch_a", visits: 5, joins: 3, paid: 3, capturedPaise: 29_700, healthy: 2, refunded: 1, partnerAccepted: true }),
      funnelRow({ ref: "ch_b", visits: 4, joins: 1, paid: 1, capturedPaise: 9_900, healthy: 1 }),
    ]);
    expect(t).toMatchObject({ visits: 9, joins: 4, paid: 4, capturedPaise: 39_600, healthy: 3, refunded: 1, partnerAccepted: 1 });
  });
});

describe("246 — the boundary", () => {
  const ok = { linksAllowed: null, memberCount: null, lastActivityAt: null, lastVerifiedAt: null, activityNote: null, topics: [], reason: "checked it" };

  it("accepts an honest unknown for every fact", () => {
    expect(placeFactsSchema.safeParse(ok).success).toBe(true);
  });

  it("refuses what Postgres would refuse, with a sentence a person can act on", () => {
    const first = (body: Record<string, unknown>) => {
      const r = placeFactsSchema.safeParse({ ...ok, ...body });
      return r.success ? null : r.error.issues[0]?.message;
    };
    expect(first({ memberCount: -1 })).toBe("A member count cannot be negative.");
    expect(first({ memberCount: 1.5 })).toBe("A member count is a whole number.");
    expect(first({ reason: "x" })).toMatch(/Say why/);
    expect(first({ topics: ["Not a key!"] })).toBe("That is not a topic.");
    expect(first({ topics: Array.from({ length: 21 }, (_, n) => `topic_${n}`) })).toMatch(/at most 20 topics/);
    expect(first({ lastActivityAt: "2999-01-01T00:00:00Z" })).toBe("That date is in the future.");
    expect(first({ activityNote: "x".repeat(301) })).toMatch(/at most 300 characters/);
  });

  it("normalises topic keys and blank notes", () => {
    const r = placeFactsSchema.parse({ ...ok, topics: [" BPSC "], activityNote: "   " });
    expect(r.topics).toEqual(["bpsc"]);
    expect(r.activityNote).toBeNull();
  });
});
