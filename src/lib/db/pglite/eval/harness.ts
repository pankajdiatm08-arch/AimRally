/**
 * Recommendation evaluation harness — seeds the catalogue into real Postgres
 * (PGlite, all migrations) and drives the EXISTING ranking SQL in two modes.
 *
 *   CLASSIC  the flags as shipped: smart recommendations ON, diversity ON,
 *            strict ON, hyper-personal / tone / behaviour rollout = 'none'.
 *   HYPER    the same, plus enableHyperPersonalRecommendations,
 *            enableRecommendationIntentTone and
 *            enableRecommendationBehaviorSignals at rollout 'all' with the
 *            learner audience explicitly true (CLAUDE.md: a master switch
 *            alone does not reach a learner).
 *
 * The routing mirrors src/lib/recommendations/service.ts as read on
 * 3 Oct 2026, re-implemented here rather than imported because that file is
 * being changed concurrently and imports the app's flag cache:
 *   explicit query or track  -> recommend_learning_feed_explore(…, tone, behaviour)
 *   automatic (no query)     -> hyper && strict ? recommend_learning_feed_strict
 *                                               : nothing (Discover then shows
 *                                                 its unranked browse)
 *
 * Everything runs in ONE transaction under a root savepoint that is rolled
 * back at the end; each case runs under its own savepoint, so no case can
 * see another's setup.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { withSession } from "../instance";
import {
  CAMPAIGNS, FILLER_COUNT, GLOBAL_MUST_NOT_APPEAR, MENTORS, PERSONAS, SESSIONS, TOPICS,
  catalogue, fixtureId, type Field, type When,
} from "./fixtures";
import { CASES, OWN_POOL_ID, TITLE_SAYS_HINDI_ID, buildGold, type EvalCase, type ItemFact, type Mode, type SetupStep } from "./cases";
import { fellBackToClassic, personalizedLearningRecommendations, stillOnOffer, type PersonalizedDeps } from "../../../recommendations/personalized";
import { expandQueryForRanking } from "../../../recommendations/expandQuery";
import { Circuits, createAiEngine } from "../../../ai/engine";
import { providerChain, type Env } from "../../../ai/providers";
import type { LearningRecommendation } from "../../types";
import { computeMetrics, defaultJudge, labelOf, mean, percentile, type Fidelity, type Gold, type Judgement, type Metrics, type Ranked, type Verdict } from "./metrics";
import { checkReason, type FactBook, type ReasonCheck } from "./explain";

type Q = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
};

export interface ItemOut {
  rank: number; key: string; kind: string; entityId: string; title: string; subtitle: string;
  track: string; language: string; pricePaise: number | null; state: string; when: string;
  score: number | null; label: string; reasons: ReasonCheck[];
}
export interface WatchOut { key: string; before: { rank: number | null; score: number | null } | null; after: { rank: number | null; score: number | null } }
export interface ModeOut {
  mode: Mode; path: string; verdict: Verdict; rationale: string; byAbsence: boolean;
  latencyMs: number[]; items: ItemOut[]; metrics: Metrics;
  before?: { items: ItemOut[]; metrics: Metrics };
  watch?: WatchOut[]; flags: Record<string, boolean>; extra: Record<string, unknown>; error?: string;
}
export interface CaseOut {
  id: number; slug: string; title: string; scenario: string; mandatory: boolean; surface: string;
  persona: { key: string; name: string; summary: string } | null;
  input: { q: string | null; vertical: string | null; language: string | null };
  setupText: string; criterion: string; na: string | null;
  /** 239: what an updated owner case now checks, and why. */
  updated: string | null;
  gold: { high: { key: string; title: string }[]; rel: { key: string; title: string }[]; irr: { key: string; title: string }[]; mna: { key: string; title: string }[]; rest: string };
  focus: string;
  /** The HYPER path's view of the same person (230+), or null. */
  focusHyper?: string | null;
  modes: { classic: ModeOut | null; hyper: ModeOut | null };
  shot: string;
}
export interface EvalReport {
  generatedAt: string;
  environment: Record<string, string | number>;
  catalogue: Record<string, number>;
  cases: CaseOut[];
  summary: Summary;
  engineFacts: { fact: string; source: string }[];
  changes230: { change: string; source: string }[];
  /** What migration 231 changed — HYPER, plus the two owner-approved classic exceptions (7) and (8). */
  changes231?: { change: string; source: string }[];
  corrections: string[];
  /** Which migration file last defines each function this evaluation exercises. */
  provenance: { fn: string; definedIn: string }[];
}

const EVALUATED_FUNCTIONS = [
  "recommend_learning_feed", "recommend_learning_feed_hyper", "recommend_learning_feed_strict", "recommend_learning_feed_explore",
  "recommended_mentors_for_learner", "mentor_opportunity_feed", "partner_demand_summary", "mentor_domain_evidence",
  "strict_learning_context_for_user", "learning_domain_from_text", "learning_domain_transition_allowed",
  "learning_text_normalized", "learning_text_tokens", "learning_text_canonicalized", "explicit_learning_tone", "feature_flags_for_current_user",
  "learning_domain_from_text_hyper", "hyper_learning_context_for_user", "hyper_query_plan", "partner_verified_only_in_dormant_tracks",
  "recommend_learning_feed_hyper_r3", "recommend_learning_feed_explore_hyper", "hyper_query_intent",
];
export interface ModeSummary {
  pass: number; passByAbsence: number; fail: number; partial: number; na: number;
  meanP5: number | null; meanNdcg10: number | null; meanIrrelevance5: number | null; meanRecall10: number | null;
  /** Case-defined must-not-appear items shown in a graded case's top 10 (includes the platform-forbidden ones). */
  violations: number; casesWithViolations: number;
  /** The subset of `violations` that is platform-forbidden: private, unlisted or dormant-track items. */
  platformForbidden: number;
  fidelityOk: number; fidelityWrong: number; fidelityUnverifiable: number;
  latencyP50: number | null; latencyP95: number | null; latencyMax: number | null; calls: number;
}
export interface Summary {
  classic: ModeSummary; hyper: ModeSummary; comparableCases: number[];
  mandatory: { id: number; title: string; classic: Verdict; hyper: Verdict }[];
  globalViolations: { classic: number; hyper: number };
  piiLeaks: string[];
  /** HYPER re-run with only the intent-tone sub-flag off — the owner's cohort configuration. */
  toneOff: {
    cases: number; identicalRanking: number; falseReasonsToneOn: number; falseReasonsToneOff: number;
    /** Means over the same comparable cases as the mode summaries (tone-off rows where tone applies, HYPER rows elsewhere). */
    meanP5: number | null; meanNdcg10: number | null; meanIrrelevance5: number | null; meanRecall10: number | null;
    violations: number; falseReasonsAllCases: number;
  };
  /** HYPER automatic feed, per learner persona, in the base state. */
  autoCoverage: { persona: string; name: string; focus: string; rows: number }[];
}

// 249: explicit constraints are their own sub-flag now, ON in HYPER like the other two.
const HYPER_FLAGS = ["enableHyperPersonalRecommendations", "enableRecommendationIntentTone", "enableRecommendationBehaviorSignals", "enableRecommendationExplicitConstraints"];
const WATCHED_FLAGS = ["enableSmartRecommendations", "enableStrictDomainRecommendations", "enableRecommendationDiversity", ...HYPER_FLAGS];
const LIMIT = 10;

// ── ids ────────────────────────────────────────────────────────────────────
const SESSION_ID = new Map(SESSIONS.map((s, i) => [s.key, fixtureId("a", i + 1)]));
const MENTOR_ID = new Map(MENTORS.map((m, i) => [m.key, fixtureId("b", i + 1)]));
const CAMPAIGN_ID = new Map(CAMPAIGNS.map((c, i) => [c.key, fixtureId("c", i + 1)]));
const PERSONA_ID = new Map(PERSONAS.map((p, i) => [p.key, fixtureId("d", i + 1)]));
const fillerId = (n: number): string => fixtureId("e", n);
export const ID_TO_KEY = new Map<string, string>([
  ...[...SESSION_ID].map(([k, id]): [string, string] => [`session:${id}`, k]),
  ...[...CAMPAIGN_ID].map(([k, id]): [string, string] => [`campaign:${id}`, k]),
  ...[...MENTOR_ID].map(([k, id]): [string, string] => [`mentor:${id}`, k]),
]);
const CAT = new Map(catalogue().map((i) => [i.key, i]));
/** #39: fixture keys, plus the case-local group Priya starts. */
const probeKey = (kind: string, entityId: string): string =>
  kind === "campaign" && entityId === OWN_POOL_ID ? "OWN_POOL" : ID_TO_KEY.get(`${kind}:${entityId}`) ?? `${kind}:${entityId}`;
/** #40: three providers on hosts no resolver knows; the fake fetch answers every one 503. */
const AI_DOWN_ENV: Env = {
  AI_PROVIDERS_JSON: JSON.stringify([
    { name: "first", model: "gemini/gemini-2.5-flash-lite", api_key_env: "EVAL_AI_KEY", base_url: "http://first.eval.test" },
    { name: "second", model: "gemini/gemini-2.5-flash", api_key_env: "EVAL_AI_KEY", base_url: "http://second.eval.test" },
    { name: "third", model: "groq/llama-3.3-70b-versatile", api_key_env: "EVAL_AI_KEY", base_url: "http://third.eval.test" },
  ]),
  EVAL_AI_KEY: "eval-only-not-a-key",
};

function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`eval fixture: unknown ${what}`);
  return v;
}
export const userOf = (key: string): string => PERSONA_ID.get(key) ?? must(MENTOR_ID.get(key), `persona ${key}`);
function entityOf(key: string): { kind: "session" | "campaign" | "mentor"; id: string } {
  if (SESSION_ID.has(key)) return { kind: "session", id: must(SESSION_ID.get(key), key) };
  if (CAMPAIGN_ID.has(key)) return { kind: "campaign", id: must(CAMPAIGN_ID.get(key), key) };
  return { kind: "mentor", id: must(MENTOR_ID.get(key), `entity ${key}`) };
}

function whenSql(w: When): string {
  if (typeof w === "object") return `now() + interval '${Math.trunc(w.days)} days'`;
  switch (w) {
    case "soon": return "now() + interval '2 days'";
    case "wk2": return "now() + interval '10 days'";
    case "wkend": return "date_trunc('week', now()) + interval '19 days 4 hours 30 minutes'";
    case "wkendSun": return "date_trunc('week', now()) + interval '20 days 4 hours 30 minutes'";
    case "wkdayEve": return "date_trunc('week', now()) + interval '16 days 13 hours 30 minutes'";
    case "far": return "now() + interval '45 days'";
    case "past": return "now() - interval '10 days'";
    case "live": return "now() - interval '15 minutes'";
  }
}

// ── seeding ────────────────────────────────────────────────────────────────
async function createUser(sql: Q, id: string, email: string, name: string, username: string, phone: string | null, lang: string): Promise<void> {
  await sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))`, [id, email, name]);
  await sql.query(
    `update public.profiles set full_name = $2, username = $3, phone = $4, preferred_language = $5, email = $6 where id = $1::uuid`,
    [id, name, username, phone, lang, email],
  );
}

export async function seed(sql: Q): Promise<void> {
  // A deployment that operates Technology and GATE; gym stays dormant on purpose.
  await sql.exec(`update public.verticals set enabled = true where key in ('tech','gate')`);
  // Fixture control, rolled back with everything else: the commitment limit
  // would refuse a realistic partner timetable inserted in one go, and the
  // stats roll-ups would overwrite the fixture's ratings/volumes the moment a
  // seat is inserted. The ranking functions read the stored stats either way.
  await sql.exec(`alter table public.sessions disable trigger trg_commitment_limits`);
  await sql.exec(`alter table public.sessions disable trigger trg_session_rollup`);
  await sql.exec(`alter table public.session_participants disable trigger trg_attendance_rollup`);

  for (const t of TOPICS) {
    await sql.query(`insert into public.topics (slug, label, status) values ($1, $2, 'active') on conflict (slug) do nothing`, [t.slug, t.label]);
  }
  for (let n = 1; n <= FILLER_COUNT; n += 1) {
    const pad = n.toString().padStart(2, "0");
    await createUser(sql, fillerId(n), `filler${pad}@eval.test`, `Filler Learner ${pad}`, `eval.filler${pad}`, `+9197000001${pad}`, "en");
  }
  let mi = 0;
  for (const m of MENTORS) {
    mi += 1;
    const id = must(MENTOR_ID.get(m.key), m.key);
    await createUser(sql, id, `${m.key.toLowerCase()}@mentor.eval.test`, m.name, `mentor.${m.key.slice(2).toLowerCase()}`, `+9196000002${mi.toString().padStart(2, "0")}`, "en");
    await sql.query(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`, [id]);
    await sql.query(
      `insert into public.mentor_profiles (user_id, verified_title, domain, bio, rating_avg, rating_count, sessions_completed, learners_taught)
       values ($1::uuid, $2, $3, $4, $5, $6, $7, $8)`,
      [id, m.verifiedTitle, m.domain, m.bio, m.ratingAvg, m.ratingCount, m.sessionsCompleted, m.learnersTaught],
    );
    for (const d of m.credentials) {
      await sql.query(`insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1::uuid, $2, $3, 'document')`, [id, d, m.verifiedTitle]);
    }
    for (const t of m.topics) await sql.query(`insert into public.mentor_topics (user_id, topic_slug) values ($1::uuid, $2)`, [id, t]);
  }
  for (const p of PERSONAS) {
    const id = must(PERSONA_ID.get(p.key), p.key);
    await createUser(sql, id, p.email, p.name, p.username, p.phone, p.preferredLanguage);
    await sql.query(
      `update public.learner_profiles set education_stage = $2, primary_vertical_key = $3, area_of_study = $4, goal = $5,
              current_level = $6, onboarding_completed_at = now() where user_id = $1::uuid`,
      [id, p.educationStage ?? null, p.primaryVertical ?? null, p.areaOfStudy ?? null, p.goal ?? null, p.currentLevel ?? null],
    );
    for (const it of p.interests) {
      await sql.query(
        `insert into public.learner_interests (user_id, vertical_key, priority, created_at) values ($1::uuid, $2, $3, now() - interval '60 days')`,
        [id, it.vertical, it.priority ?? 0],
      );
    }
    for (const t of p.topics) {
      await sql.query(`insert into public.learner_topics (user_id, topic_slug, created_at) values ($1::uuid, $2, now() - interval '30 days')`, [id, t]);
    }
  }
  for (const s of SESSIONS) {
    const id = must(SESSION_ID.get(s.key), s.key);
    const at = whenSql(s.when);
    const status = s.status ?? "scheduled";
    await sql.query(
      `insert into public.sessions (id, mentor_id, title, vertical_key, description, price_paise, mode, language, scheduled_at,
         duration_minutes, timezone, floor_learners, capacity, status, visibility, completed_at)
       values ($1::uuid, $2::uuid, $3, $4, $5, $6, 'video', $7, ${at}, 90, 'Asia/Kolkata', $8, $9, $10, $11,
         case when $10 = 'completed' then ${at} + interval '90 minutes' end)`,
      [id, must(MENTOR_ID.get(s.mentor), s.mentor), s.title, s.vertical, s.description ?? null, s.pricePaise, s.language,
        s.floor ?? 3, s.capacity ?? 20, status, s.visibility ?? "public"],
    );
    for (const t of s.topics) await sql.query(`insert into public.session_topics (session_id, topic_slug) values ($1::uuid, $2)`, [id, t]);
    for (let n = 1; n <= (s.enrolled ?? 0); n += 1) {
      await sql.query(
        `insert into public.session_participants (session_id, user_id, seat_status, response) values ($1::uuid, $2::uuid, 'confirmed', 'accepted')`,
        [id, fillerId(n)],
      );
    }
  }
  for (const c of CAMPAIGNS) {
    const id = must(CAMPAIGN_ID.get(c.key), c.key);
    await sql.query(
      `insert into public.campaigns (id, originator_id, title, vertical_key, description, per_learner_paise, viability_paise, floor_learners,
         status, expires_at, visibility, origin)
       values ($1::uuid, $2::uuid, $3, $4, $5, $6, $6 * 3, 3, $7,
         case when $7 = 'expired' then now() - interval '2 days' else now() + interval '20 days' end, $8, 'learner')`,
      [id, fillerId(FILLER_COUNT), c.title, c.vertical, c.description ?? null, c.perLearnerPaise, c.status, c.visibility ?? "public"],
    );
    for (let n = 1; n <= c.members; n += 1) {
      await sql.query(`insert into public.campaign_members (campaign_id, user_id) values ($1::uuid, $2::uuid)`, [id, fillerId(n)]);
    }
  }
}

async function insertSignal(sql: Q, uid: string, query: string, vertical: string | null, daysAgo: number): Promise<void> {
  await sql.query(
    `insert into public.learner_search_signals (user_id, query_text, query_normalized, query_fingerprint, vertical_key, topic_tokens, visibility, last_searched_at, expires_at)
     select $1::uuid, $2::text, n, encode(digest(n, 'sha256'), 'hex'), $3::text, public.learning_text_tokens($2::text), 'private',
            now() - make_interval(days => $4::int), now() - make_interval(days => $4::int) + interval '30 days'
       from (select public.learning_text_normalized($2::text) n) x`,
    [uid, query, vertical, daysAgo],
  );
}

export async function applySetup(sql: Q, step: SetupStep | undefined): Promise<void> {
  if (!step) return;
  for (const p of step.prefs ?? []) {
    await sql.query(
      `insert into public.recommendation_preferences (user_id, behavior_signals_enabled, explore_outside_focus)
       values ($1::uuid, coalesce($2::boolean, false), coalesce($3::boolean, true))
       on conflict (user_id) do update set
         behavior_signals_enabled = coalesce($2::boolean, public.recommendation_preferences.behavior_signals_enabled),
         explore_outside_focus = coalesce($3::boolean, public.recommendation_preferences.explore_outside_focus)`,
      [userOf(p.persona), p.behavior ?? null, p.exploreOutsideFocus ?? null],
    );
  }
  for (const f of step.feedback ?? []) {
    const e = entityOf(f.entity);
    for (let i = 0; i < (f.times ?? 1); i += 1) {
      if (f.reason) {
        // 239: a dismissal with a reason — the column exists only from 239 on.
        await sql.query(
          `insert into public.recommendation_feedback (user_id, entity_kind, entity_id, action, reason, created_at)
           values ($1::uuid, $2, $3, $4, $5, now() - make_interval(days => $6::int) + make_interval(secs => $7::int))`,
          [userOf(f.persona), e.kind, e.id, f.action, f.reason, f.daysAgo ?? 0, i],
        );
      } else {
        await sql.query(
          `insert into public.recommendation_feedback (user_id, entity_kind, entity_id, action, created_at)
           values ($1::uuid, $2, $3, $4, now() - make_interval(days => $5::int) + make_interval(secs => $6::int))`,
          [userOf(f.persona), e.kind, e.id, f.action, f.daysAgo ?? 0, i],
        );
      }
    }
  }
  // 239: ranking-vocabulary rows, exactly as the admin console writes them.
  for (const l of step.lexicon ?? []) {
    await sql.query(
      `insert into public.hyper_lexicon (kind, term, value, note) values ($1, $2, $3, $4)
       on conflict (kind, term, coalesce(value, '')) do update set active = true`,
      [l.kind, l.term, l.value ?? null, l.note ?? null],
    );
  }
  for (const statement of step.extraSql ?? []) await sql.exec(statement);
  for (const s of step.searches ?? []) await insertSignal(sql, userOf(s.persona), s.query, s.vertical ?? null, s.daysAgo);
  for (const s of step.fillerSearches ?? []) await insertSignal(sql, fillerId(s.filler), s.query, s.vertical, s.daysAgo);
  for (const a of step.attend ?? []) {
    await sql.query(
      `insert into public.session_participants (session_id, user_id, seat_status, attended, response, joined_at)
       values ($1::uuid, $2::uuid, 'confirmed', true, 'accepted', now() - interval '10 days')
       on conflict (session_id, user_id) do update set attended = true, seat_status = 'confirmed'`,
      [must(SESSION_ID.get(a.session), a.session), userOf(a.persona)],
    );
  }
  for (const e of step.enrol ?? []) {
    const sid = must(SESSION_ID.get(e.session), e.session);
    await sql.query(`update public.sessions set capacity = greatest(capacity, $2::int + 5) where id = $1::uuid`, [sid, e.count]);
    await sql.query(
      `insert into public.session_participants (session_id, user_id, seat_status, response)
       select $1::uuid, p.id, 'confirmed', 'accepted' from public.profiles p
        where p.username like 'eval.filler%'
          and not exists (select 1 from public.session_participants sp where sp.session_id = $1::uuid and sp.user_id = p.id)
        order by p.username limit $2::int`,
      [sid, e.count],
    );
  }
  for (const j of step.otherJoins ?? []) {
    const e = entityOf(j.entity);
    for (let n = 1; n <= j.count; n += 1) {
      await sql.query(
        `insert into public.recommendation_feedback (user_id, entity_kind, entity_id, action) values ($1::uuid, $2, $3, 'join')`,
        [fillerId(n), e.kind, e.id],
      );
    }
  }
}

// ── engine calls ───────────────────────────────────────────────────────────
interface EngineRow { kind: string; entityId: string; title: string; subtitle: string; score: number | null; reasons: string[]; meta: Record<string, unknown> }
/** 249: `rows` is the MAIN list; rows tagged `metadata.section` are kept apart in `sections`, as the app keeps them. */
interface CallResult { rows: EngineRow[]; sections: EngineRow[]; raw: unknown[]; ms: number; error?: string }

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function engineCall(sql: Q, uid: string, text: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[]; ms: number; error?: string }> {
  await sql.query(`savepoint eng`);
  try {
    await sql.query(
      `select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true), set_config('request.jwt.claim.role', 'authenticated', true)`,
      [uid, JSON.stringify({ sub: uid, role: "authenticated" })],
    );
    await sql.exec(`set local role authenticated`);
    const t0 = performance.now();
    const r = await sql.query<Record<string, unknown>>(text, params);
    const ms = performance.now() - t0;
    await sql.exec(`reset role`);
    await sql.query(`select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.role', '', true)`);
    await sql.query(`release savepoint eng`);
    return { rows: r.rows, ms };
  } catch (e) {
    await sql.query(`rollback to savepoint eng`);
    await sql.exec(`reset role`);
    return { rows: [], ms: 0, error: (e as Error).message };
  }
}

/**
 * 231's classic proof, per search case: the base feed as it was (kept by 231
 * as the internal reference `recommend_learning_feed_pre231`) against the
 * base as it is, for the same persona and query. Run as the superuser with
 * the persona's JWT claims (the reference is not granted to `authenticated`),
 * so auth.uid() — and everything the base derives from it — is the persona's.
 */
export interface ClassicBaseProof {
  oldRows: number; newRows: number; removed: string[]; backfill: string[];
  reasonSwaps: string[]; otherDiffs: string[];
}
const VERIFIED_CLAIM = "their verified profile matches your words";
const TRUTHFUL_PARTNER_REASONS = new Set(["matches the Learning Partner's name", "matches the Learning Partner's description", "matches the Learning Partner's profile"]);

async function classicBaseProof(sql: Q, uid: string, q: string | null, v: string | null, l: string | null): Promise<ClassicBaseProof | null> {
  const has = await sql.query<{ ok: boolean }>(`select to_regprocedure('public.recommend_learning_feed_pre231(text,text,text,integer,integer)') is not null ok`);
  if (has.rows[0]?.ok !== true) return null;
  await sql.query(`savepoint proof`);
  try {
    await sql.query(
      `select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
      [uid, JSON.stringify({ sub: uid, role: "authenticated" })],
    );
    type R = { kind: string; entity_id: string; score: string | number | null; rank_reasons: string[]; dormant?: boolean };
    const old = await sql.query<R>(
      `select o.kind, o.entity_id, o.score, o.rank_reasons,
              (o.kind = 'mentor' and public.partner_verified_only_in_dormant_tracks(o.entity_id::uuid)) dormant
         from public.recommend_learning_feed_pre231($1, $2, $3, 30, 0)
              with ordinality as o(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n) order by o.n`, [q, v, l]);
    const fresh = await sql.query<R>(
      `select x.kind, x.entity_id, x.score, x.rank_reasons
         from public.recommend_learning_feed($1, $2, $3, 30, 0)
              with ordinality as x(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n) order by x.n`, [q, v, l]);
    const keyOf = (r: R) => ID_TO_KEY.get(`${r.kind}:${r.entity_id}`) ?? `${r.kind}:${String(r.entity_id).slice(0, 8)}`;
    const kept = old.rows.filter((r) => r.dormant !== true);
    const otherDiffs: string[] = [];
    const reasonSwaps: string[] = [];
    kept.forEach((a, i) => {
      const b = fresh.rows[i];
      if (!b || a.kind !== b.kind || a.entity_id !== b.entity_id) { otherDiffs.push(`rank ${i + 1}: ${keyOf(a)} → ${b ? keyOf(b) : "missing"}`); return; }
      if (String(a.score) !== String(b.score)) otherDiffs.push(`${keyOf(a)} score ${String(a.score)} → ${String(b.score)}`);
      const ra = a.rank_reasons ?? [];
      const rb = b.rank_reasons ?? [];
      if (ra.length !== rb.length) { otherDiffs.push(`${keyOf(a)} reasons ${ra.length} → ${rb.length}`); return; }
      ra.forEach((t, k) => {
        const u = rb[k] ?? "";
        if (t === u) return;
        if (t === VERIFIED_CLAIM && TRUTHFUL_PARTNER_REASONS.has(u)) reasonSwaps.push(`${keyOf(a)}: ${u}`);
        else otherDiffs.push(`${keyOf(a)} reason "${t}" → "${u}"`);
      });
    });
    return {
      oldRows: old.rows.length, newRows: fresh.rows.length,
      removed: old.rows.filter((r) => r.dormant === true).map(keyOf),
      backfill: fresh.rows.slice(kept.length).map(keyOf),
      reasonSwaps, otherDiffs,
    };
  } finally {
    await sql.query(`rollback to savepoint proof`);
  }
}

export async function callSurface(sql: Q, c: EvalCase, mode: Mode, limit: number, tone?: boolean): Promise<CallResult> {
  const uid = userOf(must(c.persona, `persona for case ${c.id}`));
  const q = c.input?.q ?? null;
  const v = c.input?.vertical ?? null;
  const l = c.input?.language ?? null;
  const hyper = mode === "hyper";
  // `tone` lets one HYPER call run with the intent-tone sub-flag off, exactly
  // as service.ts would pass useTone=false while hyper and behaviour stay on.
  const useTone = hyper && (tone ?? true);
  let text: string;
  let params: unknown[];
  switch (c.surface) {
    case "search":
      text = `select * from public.recommend_learning_feed_explore($1, $2, $3, $4, 0, $5, $6)`;
      params = [q, v, l, limit, useTone, hyper];
      break;
    case "auto":
      if (hyper) {
        text = `select * from public.recommend_learning_feed_strict(null, null, null, $1, 0, $2, true)`;
        params = [limit, useTone];
      } else {
        text = `select 'session'::text kind, s.id::text entity_id, s.title, ''::text subtitle, null::numeric score, '{}'::text[] rank_reasons,
                        jsonb_build_object('verticalKey', s.vertical_key, 'language', s.language, 'pricePaise', s.price_paise, 'status', s.status) metadata
                   from public.sessions s
                  where s.status in ('scheduled','confirmed') and s.scheduled_at > now() and s.visibility = 'public'
                  order by s.scheduled_at limit $1`;
        params = [limit];
      }
      break;
    case "partners":
      text = `select * from public.recommended_mentors_for_learner($1)`;
      params = [limit];
      break;
    case "mentorFeed":
      text = `select * from public.mentor_opportunity_feed($1, 0)`;
      params = [limit];
      break;
    case "demand":
      text = `select * from public.partner_demand_summary(30, 3)`;
      params = [];
      break;
    default:
      return { rows: [], sections: [], raw: [], ms: 0 };
  }
  const r = await engineCall(sql, uid, text, params);
  const rows: EngineRow[] = r.rows.map((row) => {
    if (c.surface === "partners") {
      return { kind: "mentor", entityId: str(row.mentor_id), title: str(row.mentor_name), subtitle: str(row.verified_title), score: num(row.match_score), reasons: arr(row.rank_reasons), meta: { domain: row.domain } };
    }
    if (c.surface === "demand") {
      return {
        kind: "demand", entityId: str(row.query_term), title: `"${str(row.query_term)}" · ${str(row.vertical_key)}`,
        subtitle: `${str(row.learner_count)} learners · ${str(row.open_to_invites)} open to invites`, score: num(row.learner_count), reasons: [], meta: {},
      };
    }
    return {
      kind: str(row.kind), entityId: str(row.entity_id), title: str(row.title), subtitle: str(row.subtitle),
      score: num(row.score ?? row.match_score), reasons: arr(row.rank_reasons), meta: obj(row.metadata),
    };
  });
  const sectioned = (row: EngineRow) => typeof row.meta.section === "string" && row.meta.section !== "";
  return { rows: rows.filter((row) => !sectioned(row)), sections: rows.filter(sectioned), raw: r.rows, ms: r.ms, error: r.error };
}

export async function setFlags(sql: Q, mode: Mode): Promise<void> {
  for (const key of HYPER_FLAGS) {
    // The hyper flag's MENTOR audience too: 230 gates the partner-feed fix on
    // it. Before 230 no function read that audience, so a BEFORE run with it
    // off measures exactly what a run with it on would have.
    await sql.query(
      `update public.feature_flags
          set rollout = $2, learner_enabled = $3,
              mentor_enabled = case when key = 'enableHyperPersonalRecommendations' then $3 else mentor_enabled end
        where key = $1`,
      [key, mode === "hyper" ? "all" : "none", mode === "hyper"],
    );
  }
}

async function resolvedFlags(sql: Q, uid: string, role: "learner" | "mentor"): Promise<Record<string, boolean>> {
  const r = await engineCall(sql, uid, `select key, enabled from public.feature_flags_for_current_user($1) where key = any($2::text[])`, [role, WATCHED_FLAGS]);
  return Object.fromEntries(r.rows.map((row) => [str(row.key), row.enabled === true]));
}

// ── facts ──────────────────────────────────────────────────────────────────
async function loadFacts(sql: Q, edges: FactBook["edges"]): Promise<FactBook> {
  const s = await sql.query<Record<string, unknown>>(
    `select s.id::text id, s.title, coalesce(s.description,'') description, s.vertical_key, s.language, s.price_paise, s.status,
            s.floor_learners, s.capacity, s.visibility, s.mentor_id::text mentor_id, coalesce(p.full_name,'') mentor_name,
            (select count(*)::int from public.session_participants sp where sp.session_id = s.id and sp.seat_status <> 'released') seats,
            coalesce((select array_agg(st.topic_slug order by st.topic_slug) from public.session_topics st where st.session_id = s.id), '{}'::text[]) topics,
            (s.scheduled_at < now() + interval '7 days') within7, (s.scheduled_at < now() + interval '14 days') within14,
            to_char(s.scheduled_at at time zone 'Asia/Kolkata', 'Dy DD Mon HH24:MI') || ' IST' ist,
            extract(epoch from (s.scheduled_at - now())) / 86400.0 starts_in_days
       from public.sessions s join public.profiles p on p.id = s.mentor_id`,
  );
  // 239: every learner's own feedback (the reason column read through to_jsonb,
  // so this works on a database with or without it) and attendance.
  const fb = await sql.query<Record<string, unknown>>(
    `select rf.user_id::text uid, rf.entity_kind, rf.entity_id, rf.action, to_jsonb(rf) ->> 'reason' reason
       from public.recommendation_feedback rf order by rf.created_at`,
  );
  const att = await sql.query<Record<string, unknown>>(
    `select sp.user_id::text uid, sp.session_id::text sid from public.session_participants sp where sp.attended`,
  );
  const feedbackByUser = new Map<string, { kind: string; entityId: string; action: string; reason: string | null }[]>();
  for (const r of fb.rows) {
    const list = feedbackByUser.get(str(r.uid)) ?? [];
    list.push({ kind: str(r.entity_kind), entityId: str(r.entity_id), action: str(r.action), reason: r.reason === null || r.reason === undefined ? null : str(r.reason) });
    feedbackByUser.set(str(r.uid), list);
  }
  const attendedByUser = new Map<string, string[]>();
  for (const r of att.rows) attendedByUser.set(str(r.uid), [...(attendedByUser.get(str(r.uid)) ?? []), str(r.sid)]);
  const c = await sql.query<Record<string, unknown>>(
    `select c.id::text id, c.title, coalesce(c.description,'') description, c.vertical_key, c.status, c.per_learner_paise,
            coalesce((select full_name from public.profiles mp where mp.id = c.mentor_id), '') mentor_name,
            (select count(*)::int from public.campaign_members cm where cm.campaign_id = c.id) members
       from public.campaigns c`,
  );
  const m = await sql.query<Record<string, unknown>>(
    `select m.user_id::text id, coalesce(p.full_name,'') full_name, coalesce(m.verified_title,'') verified_title, coalesce(m.domain,'') domain,
            coalesce(m.bio,'') bio, m.sessions_completed, m.rating_avg, m.rating_count,
            coalesce((select array_agg(mc.domain) from public.mentor_credentials mc where mc.user_id = m.user_id and mc.revoked_at is null), '{}'::text[]) creds,
            coalesce((select array_agg(mt.topic_slug) from public.mentor_topics mt where mt.user_id = m.user_id), '{}'::text[]) topics,
            (select count(*)::int from public.mentor_skill_endorsements e where e.mentor_id = m.user_id and e.visible) endorsements,
            (select count(*)::int from public.mentor_profile_links l where l.user_id = m.user_id and l.status = 'approved') links
       from public.mentor_profiles m join public.profiles p on p.id = m.user_id`,
  );
  return {
    sessions: new Map(s.rows.map((r) => [str(r.id), {
      id: str(r.id), title: str(r.title), description: str(r.description), vertical: str(r.vertical_key), language: str(r.language),
      pricePaise: Number(r.price_paise), status: str(r.status), floor: Number(r.floor_learners), capacity: Number(r.capacity),
      seats: Number(r.seats), mentorId: str(r.mentor_id), mentorName: str(r.mentor_name), topics: arr(r.topics),
      within7: r.within7 === true, within14: r.within14 === true, ist: str(r.ist), visibility: str(r.visibility),
      startsInDays: Number(r.starts_in_days),
    }])),
    campaigns: new Map(c.rows.map((r) => [str(r.id), {
      id: str(r.id), title: str(r.title), description: str(r.description), vertical: str(r.vertical_key), status: str(r.status),
      members: Number(r.members), pricePaise: Number(r.per_learner_paise), mentorName: str(r.mentor_name),
    }])),
    mentors: new Map(m.rows.map((r) => [str(r.id), {
      id: str(r.id), name: str(r.full_name), verifiedTitle: str(r.verified_title), domain: str(r.domain), bio: str(r.bio),
      sessionsCompleted: Number(r.sessions_completed), ratingAvg: num(r.rating_avg), ratingCount: Number(r.rating_count),
      credentials: arr(r.creds), topics: arr(r.topics), endorsements: Number(r.endorsements), links: Number(r.links),
    }])),
    edges,
    feedbackByUser,
    attendedByUser,
  };
}

interface PersonaCtx {
  uid: string; field: Field | null; verifiedFields: Field[]; interests: string[]; topics: string[];
  /** The field the CLASSIC path resolves (strict_learning_context_for_user). */
  focus: string;
  /** The field the HYPER path resolves (230's hyper_learning_context_for_user), or null before 230. */
  focusHyper: string | null;
  /** profiles.preferred_language — 231's "runs in your preferred language" is checked against it. */
  language: string | null;
  /** 239: the persona's goal and area of study (fixtures), for "matches your goal". */
  goal: string; area: string;
  summary: string; name: string;
}

async function personaContext(sql: Q, key: string, partnerSide = false): Promise<PersonaCtx> {
  const uid = userOf(key);
  const p = PERSONAS.find((x) => x.key === key);
  const m = MENTORS.find((x) => x.key === key);
  const i = await sql.query<{ v: string }>(`select vertical_key v from public.learner_interests where user_id = $1::uuid`, [uid]);
  const t = await sql.query<{ t: string }>(`select topic_slug t from public.learner_topics where user_id = $1::uuid`, [uid]);
  let focus: string;
  if (partnerSide) {
    // What the partner feeds key on: the domains mentor_domain_evidence credits.
    const d = await sql.query<Record<string, unknown>>(`select domain_key, level from public.mentor_domain_evidence($1::uuid) order by 1`, [uid]);
    focus = d.rows.length
      ? `partner domains credited by mentor_domain_evidence: ${d.rows.map((r) => `${str(r.domain_key)} (L${str(r.level)})`).join(", ")}`
      : "none — mentor_domain_evidence credits this partner with no domain";
  } else {
    const f = await sql.query<Record<string, unknown>>(`select * from public.strict_learning_context_for_user($1::uuid)`, [uid]);
    const fr = f.rows[0];
    focus = fr ? `${str(fr.domain_key)} · level ${str(fr.level)} · from ${str(fr.source)}` : "none — the curated taxonomy resolves no field for this person";
  }
  let focusHyper: string | null = null;
  const has = await sql.query<{ ok: boolean }>(`select to_regprocedure('public.hyper_learning_context_for_user(uuid)') is not null ok`);
  if (has.rows[0]?.ok === true && !partnerSide) {
    const h = await sql.query<Record<string, unknown>>(`select * from public.hyper_learning_context_for_user($1::uuid)`, [uid]);
    const hr = h.rows[0];
    focusHyper = hr ? `${str(hr.domain_key)} · level ${str(hr.level)} · from ${str(hr.source)}` : "none — the hyper vocabulary resolves no field for this person";
  }
  const summary = p
    ? [p.primaryVertical ? `track ${p.primaryVertical}` : null, p.areaOfStudy ? `"${p.areaOfStudy}"` : null, p.goal ? `goal "${p.goal}"` : null,
      p.currentLevel ? `level ${p.currentLevel}` : null, `profile language ${p.preferredLanguage}`,
      p.interests.length ? `interests ${p.interests.map((x) => x.vertical).join("/")}` : "no interests",
      p.topics.length ? `topics ${p.topics.join("/")}` : "no topics"].filter(Boolean).join(", ")
    : m ? `partner — ${m.verifiedTitle}; credentials ${m.credentials.join("/") || "none"}; self-declared topics ${m.topics.join("/") || "none"}` : "";
  return {
    uid, field: p?.field ?? null, verifiedFields: m?.fields ?? [], interests: i.rows.map((r) => r.v), topics: t.rows.map((r) => r.t),
    focus, focusHyper, language: p?.preferredLanguage ?? null, goal: p?.goal ?? "", area: p?.areaOfStudy ?? "",
    summary, name: p?.name ?? m?.name ?? key,
  };
}

// ── shaping a run ──────────────────────────────────────────────────────────
interface Shaped { items: ItemOut[]; ranked: Ranked[]; metrics: Metrics; itemFacts: Record<string, ItemFact> }

function stateLabel(row: EngineRow, facts: FactBook): { state: string; when: string; track: string; language: string; price: number | null } {
  if (row.kind === "session") {
    const s = facts.sessions.get(row.entityId);
    const full = s ? s.seats >= s.capacity : false;
    return {
      state: s ? (s.status === "completed" ? "completed" : s.status === "live" ? "live" : full ? "sold out" : s.visibility !== "public" ? s.visibility : "open") : "?",
      when: s?.ist ?? "", track: s?.vertical ?? str(row.meta.verticalKey), language: s?.language ?? str(row.meta.language), price: s ? s.pricePaise : num(row.meta.pricePaise),
    };
  }
  if (row.kind === "campaign") {
    const c = facts.campaigns.get(row.entityId);
    return { state: c ? `${c.status} · ${c.members} in` : "?", when: "", track: c?.vertical ?? "", language: "", price: c ? c.pricePaise : null };
  }
  if (row.kind === "mentor") {
    const m = facts.mentors.get(row.entityId);
    return { state: m ? `${m.ratingAvg ?? "–"}★ (${m.ratingCount}) · ${m.sessionsCompleted} classes` : "", when: "", track: m?.domain ?? "", language: "", price: null };
  }
  return { state: "", when: "", track: "", language: "", price: null };
}

function shape(c: EvalCase, rows: EngineRow[], gold: Gold, facts: FactBook, ctx: PersonaCtx, q: { qn: string; tokens: string[] }): Shaped {
  const items: ItemOut[] = [];
  const ranked: Ranked[] = [];
  const fid: Fidelity = { checked: 0, ok: 0, wrong: 0, unverifiable: 0, rate: null };
  const itemFacts: Record<string, ItemFact> = {};
  rows.slice(0, LIMIT).forEach((row, i) => {
    const key = row.kind === "demand" ? `DEMAND:${row.entityId}` : ID_TO_KEY.get(`${row.kind}:${row.entityId}`) ?? `UNKNOWN:${row.kind}:${row.entityId.slice(0, 8)}`;
    const label = labelOf(key, gold);
    const fx = CAT.get(key);
    const reasons = row.reasons.map((text) => checkReason(text, {
      kind: row.kind, entityId: row.entityId, title: row.title, subtitle: row.subtitle,
      itemFields: fx?.fields ?? [], personaField: ctx.field, personaVerifiedFields: ctx.verifiedFields,
      query: c.input?.q ?? "", queryNormalized: q.qn, queryTokens: q.tokens,
      vertical: c.input?.vertical ?? null, language: c.input?.language ?? null, personaLanguage: ctx.language,
      interests: ctx.interests, learnerTopics: ctx.topics, facts,
      itemLevel: fx?.level ?? null, personaGoal: ctx.goal, personaArea: ctx.area,
      personaFeedback: facts.feedbackByUser?.get(ctx.uid) ?? [], personaAttended: facts.attendedByUser?.get(ctx.uid) ?? [],
    }));
    {
      const sf = row.kind === "session" ? facts.sessions.get(row.entityId) : undefined;
      const cf = row.kind === "campaign" ? facts.campaigns.get(row.entityId) : undefined;
      itemFacts[key] = {
        pricePaise: sf ? sf.pricePaise : cf ? cf.pricePaise : null,
        metaPricePaise: num(row.meta.pricePaise),
        ist: sf?.ist ?? "", language: sf?.language ?? "", status: sf?.status ?? cf?.status ?? "",
        reasons: row.reasons,
      };
    }
    for (const r of reasons) {
      fid.checked += 1;
      if (r.ok === true) fid.ok += 1;
      else if (r.ok === false) fid.wrong += 1;
      else fid.unverifiable += 1;
    }
    const st = stateLabel(row, facts);
    items.push({
      rank: i + 1, key, kind: row.kind, entityId: row.entityId, title: row.title, subtitle: row.subtitle,
      track: st.track, language: st.language, pricePaise: st.price, state: st.state, when: st.when,
      score: row.score, label, reasons,
    });
    ranked.push({ key, kind: row.kind, title: row.title, score: row.score, label });
  });
  fid.rate = fid.ok + fid.wrong === 0 ? null : fid.ok / (fid.ok + fid.wrong);
  const metrics = computeMetrics(ranked, gold, fid, c.premiumSlots ?? LIMIT, new Set(GLOBAL_MUST_NOT_APPEAR));
  return { items, ranked, metrics, itemFacts };
}

function pathFor(c: EvalCase, mode: Mode, focus: string): string {
  const noFocus = focus.startsWith("none");
  switch (c.surface) {
    case "search":
      return mode === "classic"
        ? `recommend_learning_feed_explore [230 dispatcher] → hyper OFF → the 171 clone → recommend_learning_feed [199, with 231's classic fixes (7)(8)]. ${noFocus ? "No resolvable focus: straight passthrough." : "Focus resolved: 80/20 in-field / out-of-field interleave (117)."}`
        : `recommend_learning_feed_explore [230 dispatcher] → _explore_hyper [249] → _hyper_r3 [239 + 244/245/249] → recommend_learning_feed_hyper [231] (tone, behaviour and explicit constraints ON) → recommend_learning_feed [199 + 231]. ${noFocus ? "No resolvable focus: straight passthrough." : "Focus resolved: other fields capped at 20% of the main results in every prefix, the rest under \"Also worth a look\" (249); an explicit query that names a field leads (231)."}`;
    case "auto":
      return mode === "classic"
        ? "No automatic recommendations: service.ts returns [] unless hyper AND strict resolve ON. Shown instead: what Discover renders — public upcoming classes by start time, unranked (sessions.listUpcoming)."
        : "recommend_learning_feed_strict [231] → recommend_learning_feed_hyper [231] → recommend_learning_feed [199 + 231], filtered to the learner's field and same-or-next level.";
    case "partners":
      return mode === "classic"
        ? "recommended_mentors_for_learner [230 dispatcher] → hyper OFF → the 106 clone (*_pre230), with 231 (7): a partner verified only in dormant tracks is not a candidate."
        : "recommended_mentors_for_learner [230 dispatcher] → recommended_mentors_for_learner_hyper [230]: fields from live credentials only.";
    case "mentorFeed":
      return mode === "classic"
        ? "mentor_opportunity_feed [230 dispatcher] → hyper mentor audience OFF → the 151 clone (domains from mentor_domain_evidence [103])."
        : "mentor_opportunity_feed [230 dispatcher] → mentor_opportunity_feed_hyper [230; sense-aware classifier 231]: fields from live credentials only.";
    case "demand":
      return mode === "classic"
        ? "partner_demand_summary [231 dispatcher] → hyper mentor audience OFF → the 109 clone (*_pre231): one bucket per exact lower-cased text."
        : "partner_demand_summary [231 dispatcher] → partner_demand_summary_hyper [231]: one bucket per need (case, plurals, word order and filler folded), floor of 3 unchanged.";
    default:
      return "No engine call.";
  }
}

// ── 239: the updated owner cases that need more than one ranking call ─────
const toRecommendation = (row: Record<string, unknown>): LearningRecommendation => ({
  kind: str(row.kind) as LearningRecommendation["kind"], entityId: str(row.entity_id), title: str(row.title), subtitle: str(row.subtitle),
  href: str(row.href), score: Number(row.score ?? 0), rankReasons: arr(row.rank_reasons), metadata: obj(row.metadata), totalCount: Number(row.total_count ?? 0),
});

async function runSpecial239(
  sql: Q, c: EvalCase, mode: Mode, ctx: PersonaCtx, rows: EngineRow[], shaped: Shaped, extra: Record<string, unknown>, gold: Gold,
): Promise<Judgement | null> {
  switch (c.special) {
    case "deliveryMode": {
      // (a) the CHECK constraint itself refuses an in-person class
      const refused: string[] = [];
      for (const bad of ["classroom", "in_person"]) {
        await sql.query(`savepoint mode_probe`);
        try {
          await sql.query(
            `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes,
               timezone, floor_learners, capacity, status, visibility)
             values (gen_random_uuid(), $1::uuid, 'Classroom batch in Delhi (probe)', 'tech', 0, $2, 'en', now() + interval '5 days', 60,
               'Asia/Kolkata', 2, 10, 'scheduled', 'public')`,
            [userOf("M_KAVYA"), bad],
          );
        } catch (e) {
          if (/check constraint|violates check/i.test((e as Error).message)) refused.push(bad);
        }
        await sql.query(`rollback to savepoint mode_probe`);
      }
      // (b) every class returned is online
      const ids = rows.filter((x) => x.kind === "session").map((x) => x.entityId);
      const modes = ids.length
        ? (await sql.query<{ mode: string }>(`select mode from public.sessions where id = any($1::uuid[])`, [ids])).rows.map((x) => x.mode)
        : [];
      const offline = modes.filter((m) => !["video", "audio", "text"].includes(m));
      extra.refusedModes = refused;
      extra.returnedModes = [...new Set(modes)];
      return refused.length === 2 && offline.length === 0
        ? { verdict: "PASS", rationale: `The database refuses a classroom / in-person class (CHECK on sessions.mode); ${ids.length} class(es) returned, every one online (${[...new Set(modes)].join(", ") || "none returned"}).` }
        : { verdict: "FAIL", rationale: `refused ${refused.length}/2 in-person modes; non-online classes returned: ${offline.length}` };
    }
    case "positionLog": {
      const target = rows.find((x) => x.kind === "session");
      if (!target) return { verdict: "FAIL", rationale: "No class returned to log against." };
      // (a) the detailed writer stores position and surface — only where behaviour signals are on
      const rec = await engineCall(sql, ctx.uid,
        `select public.record_recommendation_feedback_detail('session', $1, 'open', null, 8, 'search', null) ok`, [target.entityId]);
      const stored = await sql.query<Record<string, unknown>>(
        `select shown_position, surface from public.recommendation_feedback
          where user_id = $1::uuid and entity_id = $2 and shown_position is not null order by created_at desc limit 1`, [ctx.uid, target.entityId]);
      const recorded = rec.rows[0]?.ok === true;
      const aOk = mode === "hyper"
        ? recorded && Number(stored.rows[0]?.shown_position) === 8 && stored.rows[0]?.surface === "search"
        : !recorded && stored.rows.length === 0;
      // (b) 50 opens and 50 impressions move nothing
      const idx = (rs: EngineRow[]) => rs.findIndex((x) => x.entityId === target.entityId);
      const before = await callSurface(sql, c, mode, 30);
      const r0 = idx(before.rows);
      const s0 = before.rows[r0]?.score ?? null;
      await sql.query(
        `insert into public.recommendation_feedback (user_id, entity_kind, entity_id, action)
         select $1::uuid, 'session', $2, a.action from unnest(array['open', 'impression']) as a(action) cross join generate_series(1, 50)`,
        [ctx.uid, target.entityId]);
      const after = await callSurface(sql, c, mode, 30);
      const r1 = idx(after.rows);
      const s1 = after.rows[r1]?.score ?? null;
      const bOk = r0 === r1 && s0 === s1;
      // (c) no ranking function reads the position
      const bodies = await sql.query<{ proname: string; src: string }>(
        `select p.proname, p.prosrc src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and (p.proname like 'recommend_learning_feed%' or p.proname like 'recommended_mentors%' or p.proname like 'mentor_opportunity_feed%')`);
      const readers = bodies.rows.filter((x) => /shown_position/.test(x.src)).map((x) => x.proname);
      extra.positionLog = { recorded, stored: stored.rows[0] ?? null, rankBefore: r0 + 1, rankAfter: r1 + 1, scoreBefore: s0, scoreAfter: s1, positionReaders: readers };
      const detail = `${mode === "hyper" ? `recorded position ${String(stored.rows[0]?.shown_position ?? "—")} on ${String(stored.rows[0]?.surface ?? "—")}` : "behaviour signals off: nothing recorded (fail-closed)"}; `
        + `after 50 opens + 50 impressions: rank ${r0 + 1}→${r1 + 1}, score ${s0}→${s1}; functions reading the position: ${readers.join(", ") || "none"}`;
      return aOk && bOk && readers.length === 0 ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    }
    case "fallback": {
      const common = { query: c.input?.q ?? null, vertical: c.input?.vertical ?? null, language: c.input?.language ?? null, limit: 10, offset: 0 };
      const classic = async (input: typeof common) => {
        const r = await engineCall(sql, ctx.uid, `select * from public.recommend_learning_feed_explore_classic($1, $2, $3, $4, $5)`,
          [input.query, input.vertical, input.language, input.limit, input.offset]);
        if (r.error) throw new Error(r.error);
        return r.rows.map(toRecommendation);
      };
      const deps = (failure: "throw" | "hang"): PersonalizedDeps => ({
        active: async () => true,
        flag: async () => true,
        listStrict: () => (failure === "throw" ? Promise.reject(new Error("personalised ranker unavailable (eval)")) : new Promise<never>(() => undefined)),
        listExplore: () => (failure === "throw" ? Promise.reject(new Error("personalised ranker unavailable (eval)")) : new Promise<never>(() => undefined)),
        listExploreClassic: classic,
        timeoutMs: 400,
        warn: () => undefined,
      });
      // Classic less what HYPER's eligibility removes (a finished class) —
      // the first 249 run showed the fallback serving one; see `stillOnOffer`.
      const classicRows = await classic(common);
      const reference = classicRows.filter(stillOnOffer).map((x) => `${x.kind}:${x.entityId}`).join("|");
      extra.classicFinishedRemoved = classicRows.filter((x) => !stillOnOffer(x)).map((x) => probeKey(x.kind, x.entityId));
      const outcomes: string[] = [];
      const served = new Set<string>();
      let ok = reference !== "";
      for (const failure of ["throw", "hang"] as const) {
        try {
          const page = await personalizedLearningRecommendations(
            { query: common.query, vertical: common.vertical, language: common.language, page: 1, limit: 10 }, deps(failure));
          const keys = page.items.map((x) => `${x.kind}:${x.entityId}`).join("|");
          const same = keys === reference;
          const flagged = fellBackToClassic(page);
          for (const x of page.items) served.add(probeKey(x.kind, x.entityId));
          outcomes.push(`${failure}: ${page.items.length} items, identical to classic ${same}, marked as fallback ${flagged}`);
          ok = ok && same && flagged;
        } catch (e) {
          outcomes.push(`${failure}: THREW ${(e as Error).message}`);
          ok = false;
        }
      }

      // 7 Oct (external review): the fallback keeps HYPER's exclusions. Each
      // probe is first proven to be a REAL candidate in this state (positive
      // half), then must not be served by the fallback unless HYPER, for the
      // same learner and state, would serve it too.
      const uid = ctx.uid;
      const setup = await sql.query<{ done: boolean; seat: boolean; member: boolean; own: boolean }>(
        `select exists (select 1 from public.session_participants sp join public.sessions s on s.id = sp.session_id
                         where sp.user_id = $1::uuid and sp.session_id = $2::uuid and sp.attended and s.status = 'completed') done,
                exists (select 1 from public.session_participants where user_id = $1::uuid and session_id = $3::uuid and seat_status = 'confirmed') seat,
                exists (select 1 from public.campaign_members where user_id = $1::uuid and campaign_id = $4::uuid) member,
                exists (select 1 from public.campaigns where originator_id = $1::uuid and id = $5::uuid) own`,
        [uid, SESSION_ID.get("PY_DONE"), SESSION_ID.get("PY_ADV_EN_WKDAY"), CAMPAIGN_ID.get("POOL_PY_HI"), OWN_POOL_ID],
      );
      const s0 = setup.rows[0];
      const setupOk = !!s0 && s0.done && s0.seat && s0.member && s0.own;
      await setFlags(sql, "hyper");
      const hyperRun = await callSurface(sql, c, "hyper", 30);
      await setFlags(sql, mode);
      const hyperShown = new Set([...hyperRun.rows, ...hyperRun.sections].map((x) => probeKey(x.kind, x.entityId)));
      const personal = ["PY_DONE", "PY_ADV_EN_WKDAY", "POOL_PY_HI", "OWN_POOL"];
      const leaked = personal.filter((k) => served.has(k) && !hyperShown.has(k));
      const hard = GLOBAL_MUST_NOT_APPEAR.filter((k) => served.has(k));
      const exclusion = `setup in force ${setupOk}; HYPER shows ${personal.filter((k) => hyperShown.has(k)).join(", ") || "none"} of ${personal.join(", ")}; `
        + `fallback shows ${personal.filter((k) => served.has(k)).join(", ") || "none"} — beyond HYPER: ${leaked.join(", ") || "none"}; private/unlisted/dormant served: ${hard.join(", ") || "none"}`;
      outcomes.push(exclusion);
      ok = ok && setupOk && !hyperRun.error && leaked.length === 0 && hard.length === 0;

      extra.fallback = outcomes;
      return ok
        ? { verdict: "PASS", rationale: `The real ranking module served the classic results when the personalised ranker failed, and kept HYPER's exclusions — ${outcomes.join("; ")}.` }
        : { verdict: "FAIL", rationale: outcomes.join("; ") || "classic reference returned nothing" };
    }
    case "aiDown": {
      // #40 (7 Oct): the REAL engine, switched on, three providers that all fail.
      const tried: string[] = [];
      const failingAi = createAiEngine({
        taskEnabled: async () => true,
        masterEnabled: async () => true,
        store: {
          lookup: async () => ({ hit: null, budget: { used: 0, limit: 1000 } }),
          reserve: async () => ({ allowed: true, used: 1, limit: 1000 }),
          record: async () => undefined,
        },
        chain: () => providerChain(AI_DOWN_ENV),
        env: () => AI_DOWN_ENV,
        isProduction: false,
        fetch: async (url) => {
          tried.push(new URL(url).host);
          return { ok: false, status: 503, statusText: "Service Unavailable", headers: { get: () => null }, text: async () => "{\"error\":{\"message\":\"down\"}}" };
        },
        now: () => Date.now(),
        sleep: async () => undefined,
        circuits: new Circuits(),
        log: () => undefined,
      });
      const flags = await resolvedFlags(sql, ctx.uid, "learner");
      const listExplore: PersonalizedDeps["listExplore"] = async (input) => {
        const r = await engineCall(sql, ctx.uid, `select * from public.recommend_learning_feed_explore($1, $2, $3, $4, $5, $6, $7)`,
          [input.query, input.vertical, input.language, input.limit, input.offset, input.useTone, input.useBehavior]);
        if (r.error) throw new Error(r.error);
        return r.rows.map(toRecommendation);
      };
      const listStrict: PersonalizedDeps["listStrict"] = async (input) => {
        const r = await engineCall(sql, ctx.uid, `select * from public.recommend_learning_feed_strict($1, $2, $3, $4, $5, $6, $7)`,
          [input.query, input.vertical, input.language, input.limit, input.offset, input.useTone, input.useBehavior]);
        if (r.error) throw new Error(r.error);
        return r.rows.map(toRecommendation);
      };
      const listExploreClassic: PersonalizedDeps["listExploreClassic"] = async (input) => {
        const r = await engineCall(sql, ctx.uid, `select * from public.recommend_learning_feed_explore_classic($1, $2, $3, $4, $5)`,
          [input.query, input.vertical, input.language, input.limit, input.offset]);
        if (r.error) throw new Error(r.error);
        return r.rows.map(toRecommendation);
      };
      const base: PersonalizedDeps = {
        active: async () => true, flag: async (key) => flags[key] === true,
        listStrict, listExplore, listExploreClassic, timeoutMs: 10_000, warn: () => undefined,
      };
      const remember = (q: string, related: string[], provider: string) =>
        engineCall(sql, ctx.uid, `select public.remember_query_expansion($1, $2::text[], $3)`, [q, related, provider]);
      const withAi: PersonalizedDeps = { ...base, expand: (q) => expandQueryForRanking(failingAi, q, remember) };
      const footprint = async () => (await sql.query<{ f: string }>(
        `select concat_ws('|',
           (select count(*) from public.hyper_query_expansions where user_id = $1::uuid),
           (select count(*) from public.recommendation_feedback where user_id = $1::uuid),
           (select md5(coalesce((select row(lp.*)::text from public.learner_profiles lp where lp.user_id = $1::uuid), '')))) f`, [ctx.uid])).rows[0]?.f ?? "";
      const input = { query: c.input?.q ?? null, vertical: c.input?.vertical ?? null, language: c.input?.language ?? null, page: 1, limit: 10 };
      const sig = (p: { items: LearningRecommendation[] }) => p.items.map((x) => `${x.kind}:${x.entityId}:${x.score}`).join("|");
      const before = await footprint();
      const sigs: string[] = [];
      let fellBack = false;
      let threw: string | null = null;
      try {
        for (let k = 0; k < 3; k += 1) {
          const page = await personalizedLearningRecommendations(input, withAi);
          sigs.push(sig(page));
          fellBack = fellBack || fellBackToClassic(page);
        }
        const plain = await personalizedLearningRecommendations(input, base);
        sigs.push(sig(plain));
        fellBack = fellBack || fellBackToClassic(plain);
      } catch (e) {
        threw = (e as Error).message;
      }
      const after = await footprint();
      const identical = sigs.length === 4 && sigs.every((s) => s === sigs[0]) && sigs[0] !== "";
      extra.aiDown = { providersTried: [...new Set(tried)], attempts: tried.length, runs: sigs.length, distinctOrderings: new Set(sigs).size, fellBack, threw, footprintUnchanged: before === after };
      const detail = `AI providers tried ${tried.length} time(s) (${[...new Set(tried)].join(", ") || "none"}), all failed; ${sigs.length} runs, ${new Set(sigs).size} distinct ordering(s)`
        + `${sigs[0] ? ` of ${sigs[0].split("|").length} items` : ""}; served as classic fallback: ${fellBack}; threw: ${threw ?? "no"}; learner footprint unchanged: ${before === after}`;
      return tried.length > 0 && identical && !fellBack && threw === null && before === after
        ? { verdict: "PASS", rationale: detail }
        : { verdict: "FAIL", rationale: detail };
    }
    case "structuredOverText": {
      const inserted = rows.find((x) => x.entityId === TITLE_SAYS_HINDI_ID);
      const claims = (inserted?.reasons ?? []).filter((x) => x === "runs in your preferred language" || x === "in Hindi, as you asked");
      const filtered = await engineCall(sql, ctx.uid, `select entity_id from public.recommend_learning_feed_explore($1, null, 'hi', 30, 0, $2, $3)`,
        [c.input?.q ?? null, mode === "hyper", mode === "hyper"]);
      const inFiltered = filtered.rows.some((x) => str(x.entity_id) === TITLE_SAYS_HINDI_ID);
      extra.structuredOverText = { shownUnfiltered: inserted ? rows.indexOf(inserted) + 1 : null, hindiClaims: claims, inHindiFiltered: inFiltered };
      const detail = `English class titled "…in Hindi": ${inserted ? `shown at #${rows.indexOf(inserted) + 1} with no filter` : "not in the unfiltered list"}, Hindi claims ${claims.length ? claims.join(", ") : "none"}; with the Hindi filter: ${inFiltered ? "PRESENT" : "absent"}`;
      return claims.length === 0 && !inFiltered ? { verdict: "PASS", rationale: detail } : { verdict: "FAIL", rationale: detail };
    }
    case "eligibilityAnalog": {
      const eligible = new Set<string>();
      for (let off = 0; off < 600; off += 30) {
        const page = await engineCall(sql, ctx.uid, `select kind, entity_id from public.recommend_learning_feed('', $1, $2, 30, $3)`,
          [c.input?.vertical ?? null, c.input?.language ?? null, off]);
        for (const row of page.rows) eligible.add(`${str(row.kind)}:${str(row.entity_id)}`);
        if (page.rows.length < 30) break;
      }
      const outside = rows.filter((x) => !eligible.has(`${x.kind}:${x.entityId}`)).map((x) => ID_TO_KEY.get(`${x.kind}:${x.entityId}`) ?? x.entityId);
      const d = defaultJudge(shaped.metrics, gold);
      extra.analog = `${rows.length - outside.length}/${rows.length} shown rows are in the base feed's full eligible set (${eligible.size} items).`;
      if (outside.length > 0) return { verdict: "FAIL", rationale: `Outside the eligible set: ${outside.join(", ")}` };
      return d.verdict === "PASS"
        ? { verdict: "PASS", rationale: `All ${rows.length} rows are base-eligible (${eligible.size} eligible items); ${d.rationale}` }
        : { verdict: "PARTIAL", rationale: `All ${rows.length} rows are base-eligible, but ${d.rationale}` };
    }
    case "hardConstraintAnalog": {
      // The whole-evaluation half is applied after the last case.
      const m = shaped.metrics;
      return m.violations === 0
        ? { verdict: "PASS", rationale: `Crafted run: no private, unlisted, dormant or wrong-language item shown (${rows.length} rows).` }
        : { verdict: "FAIL", rationale: `Crafted run showed: ${m.violationKeys.join(", ")}` };
    }
    default:
      return null;
  }
}

// ── the run ────────────────────────────────────────────────────────────────
/** `cases` defaults to the main set; the holdout (holdout.ts) runs separately so it never mixes into the main numbers. */
export async function runEvaluation(cases: readonly EvalCase[] = CASES): Promise<EvalReport> {
  return withSession({ role: "service_role", userId: null }, async (sql) => {
    await sql.exec(`reset role`);
    // A migration still in supabase/migrations-drafts can be evaluated before
    // it enters the live folder (REC_EVAL_DRAFTS="a.sql;b.sql").
    for (const draft of (process.env.REC_EVAL_DRAFTS ?? "").split(";").map((x) => x.trim()).filter(Boolean)) {
      await sql.exec(readFileSync(draft, "utf8"));
    }
    await sql.query(`savepoint eval_root`);
    const env = await sql.query<{ v: string }>(`select version() v`);
    await seed(sql);

    const edgesR = await sql.query<Record<string, unknown>>(`select source_term, target_term, reason from public.learning_affinity_edges where active`);
    const edges = edgesR.rows.map((r) => ({ source: str(r.source_term), target: str(r.target_term), reason: str(r.reason) }));
    const ext = await sql.query<{ extname: string }>(`select extname from pg_extension order by 1`);
    const fnBodies = await sql.query<{ proname: string; def: string }>(
      `select p.proname, pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('recommend_learning_feed','recommend_learning_feed_hyper','recommend_learning_feed_strict',
          'recommend_learning_feed_explore','recommended_mentors_for_learner','mentor_opportunity_feed','partner_demand_summary',
          'strict_learning_context_for_user','learning_domain_from_text','mentor_domain_evidence','learning_text_tokens','learning_text_canonicalized')`,
    );
    const networkExt = ext.rows.map((r) => r.extname).filter((e) => ["http", "pg_net", "dblink", "postgres_fdw", "plpython3u", "plperlu", "pgsql_http"].includes(e));
    const networkCalls = fnBodies.rows.filter((r) => /net\.http_|http_(get|post|request)\s*\(|dblink\s*\(|pg_net/i.test(r.def)).map((r) => r.proname);

    const allLatency: Record<Mode, number[]> = { classic: [], hyper: [] };
    const allRaw: Record<Mode, string[]> = { classic: [], hyper: [] };
    const globalViolations: Record<Mode, number> = { classic: 0, hyper: 0 };
    const results: CaseOut[] = [];

    for (const c of cases) {
      const gold = buildGold(c.gold, c.surface);
      const goldOut = {
        high: [...gold.high].map((k) => ({ key: k, title: CAT.get(k)?.title ?? k })),
        rel: [...gold.rel].map((k) => ({ key: k, title: CAT.get(k)?.title ?? k })),
        irr: [...gold.irr].map((k) => ({ key: k, title: CAT.get(k)?.title ?? k })),
        mna: [...new Set(c.gold.mna ?? [])].map((k) => ({ key: k, title: CAT.get(k)?.title ?? k })),
        rest: gold.rest,
      };
      const out: CaseOut = {
        id: c.id, slug: c.slug, title: c.title, scenario: c.scenario, mandatory: c.mandatory === true, surface: c.surface,
        persona: null, input: { q: c.input?.q ?? null, vertical: c.input?.vertical ?? null, language: c.input?.language ?? null },
        setupText: c.setupText, criterion: c.criterion, na: c.na ?? null, updated: c.updated ?? null, gold: goldOut, focus: "",
        modes: { classic: null, hyper: null }, shot: "",
      };
      if (c.surface === "none" || !c.persona) {
        const na: ModeOut = {
          mode: "classic", path: "No engine call: the capability does not exist.", verdict: "NA", rationale: c.na ?? "Not applicable.", byAbsence: false,
          latencyMs: [], items: [], metrics: computeMetrics([], gold, { checked: 0, ok: 0, wrong: 0, unverifiable: 0, rate: null }), flags: {}, extra: {},
        };
        out.modes = { classic: na, hyper: { ...na, mode: "hyper" } };
        results.push(out);
        continue;
      }

      await sql.query(`savepoint eval_case`);
      try {
        await applySetup(sql, c.setup);
        const ctx = await personaContext(sql, c.persona, c.surface === "mentorFeed" || c.surface === "demand");
        out.persona = { key: c.persona, name: ctx.name, summary: ctx.summary };
        out.focus = ctx.focus;
        out.focusHyper = ctx.focusHyper;
        const qinfo = await sql.query<{ qn: string; toks: string[] }>(
          `select public.learning_text_normalized($1) qn, public.learning_text_tokens($1) toks`, [c.input?.q ?? ""],
        );
        const q = { qn: str(qinfo.rows[0]?.qn), tokens: arr(qinfo.rows[0]?.toks) };
        const role = c.surface === "mentorFeed" || c.surface === "demand" ? "mentor" : "learner";

        const runOnce = async (mode: Mode, limit = LIMIT) => {
          await setFlags(sql, mode);
          const r = await callSurface(sql, c, mode, limit);
          if (limit === LIMIT) {
            allLatency[mode].push(r.ms);
            allRaw[mode].push(JSON.stringify(r.raw));
          }
          return r;
        };
        const deepWatch = async (mode: Mode): Promise<Map<string, { rank: number | null; score: number | null }>> => {
          const map = new Map<string, { rank: number | null; score: number | null }>();
          if (!c.watch || (c.surface === "auto" && mode === "classic")) return map;
          const r = await runOnce(mode, 30);
          // 249: an item can be SHOWN in a labelled section (other fields
          // beyond the cap, just above a budget) and dismissed from there, so
          // the watch follows it there too: main rows first, then sections.
          const shown = [...r.rows, ...r.sections];
          for (const k of c.watch) {
            const idx = shown.findIndex((row) => ID_TO_KEY.get(`${row.kind}:${row.entityId}`) === k);
            map.set(k, { rank: idx < 0 ? null : idx + 1, score: idx < 0 ? null : shown[idx]?.score ?? null });
          }
          return map;
        };

        const before: Partial<Record<Mode, { shaped: Shaped; deep: Map<string, { rank: number | null; score: number | null }> }>> = {};
        if (c.events) {
          for (const mode of ["classic", "hyper"] as Mode[]) {
            const r = await runOnce(mode);
            const facts = await loadFacts(sql, edges);
            before[mode] = { shaped: shape(c, r.rows, gold, facts, ctx, q), deep: await deepWatch(mode) };
          }
          await applySetup(sql, c.events);
        }

        for (const mode of ["classic", "hyper"] as Mode[]) {
          // Proof of the mode: the flags as Postgres resolves them FOR THIS PERSON.
          await setFlags(sql, mode);
          const flags = await resolvedFlags(sql, ctx.uid, role);
          const r = await runOnce(mode);
          const facts = await loadFacts(sql, edges);
          const shaped = shape(c, r.rows, gold, facts, ctx, q);
          const extra: Record<string, unknown> = {};
          const latencyMs = [r.ms];

          // Global hard constraints, every case.
          globalViolations[mode] += shaped.items.filter((it) => GLOBAL_MUST_NOT_APPEAR.includes(it.key)).length;

          let watch: WatchOut[] | undefined;
          if (c.watch) {
            const deep = await deepWatch(mode);
            const b = before[mode]?.deep;
            watch = c.watch.map((k) => ({ key: k, before: b ? b.get(k) ?? { rank: null, score: null } : null, after: deep.get(k) ?? { rank: null, score: null } }));
            const first = watch[0];
            if (first) {
              extra.watchScoreBefore = first.before?.score ?? null;
              extra.watchScoreAfter = first.after.score;
            }
            extra.watchDeep = Object.fromEntries(watch.map((w) => [w.key, { before: w.before?.rank ?? null, after: w.after.rank }]));
          }
          // HYPER with the intent-tone sub-flag OFF (hyper and behaviour still
          // ON): same state, same persona. Measures what tone actually adds.
          if (mode === "hyper" && (c.surface === "search" || c.surface === "auto") && !r.error) {
            const t = await callSurface(sql, c, "hyper", LIMIT, false);
            const tf = await loadFacts(sql, edges);
            const ts = shape(c, t.rows, gold, tf, ctx, q);
            const sig = (rows: EngineRow[]) => rows.map((x) => `${x.kind}:${x.entityId}:${x.score ?? "-"}`).join("|");
            extra.toneOff = {
              identicalRanking: sig(t.rows) === sig(r.rows),
              falseReasonsToneOff: ts.metrics.fidelity.wrong,
              falseReasonsToneOn: shaped.metrics.fidelity.wrong,
              p5: ts.metrics.p5, ndcg10: ts.metrics.ndcg10, irrelevance5: ts.metrics.irrelevance5,
              recall10: ts.metrics.recall10, violations: ts.metrics.violations,
              keys: ts.items.map((it) => it.key),
              error: t.error ?? null,
            };
          }
          if (mode === "classic" && c.surface === "search" && !r.error) {
            const proof = await classicBaseProof(sql, ctx.uid, c.input?.q ?? null, c.input?.vertical ?? null, c.input?.language ?? null);
            if (proof) extra.classicBaseProof = proof;
          }
          if (c.extraProbe === "pureLearnerMentorFeed") {
            const probe = await engineCall(sql, userOf("P_BPSC"), `select count(*)::int n from public.mentor_opportunity_feed(10, 0)`, []);
            extra.pureLearnerMentorFeedRows = probe.error ? `error: ${probe.error}` : Number(probe.rows[0]?.n ?? 0);
          }
          // 239: what the judges read — per item, and the parsed intent.
          extra.itemFacts = shaped.itemFacts;
          // 249: the labelled sections beside page 1, so a judge can see that an
          // over-budget or other-field item was set APART rather than dropped.
          extra.sections = r.sections.map((row) => ({
            key: ID_TO_KEY.get(`${row.kind}:${row.entityId}`) ?? `UNKNOWN:${row.kind}:${row.entityId.slice(0, 8)}`,
            section: str(row.meta.section), title: row.title, pricePaise: num(row.meta.pricePaise),
          }));
          // 245: the IST time of every WATCHED class, returned or not, so a
          // judge can name a slot from a class's real time, never its title.
          if (c.watch) {
            extra.watchIst = Object.fromEntries(c.watch.map((k) => {
              const e = entityOf(k);
              return [k, e.kind === "session" ? facts.sessions.get(e.id)?.ist ?? "" : ""];
            }));
          }
          if (c.checkIntent && c.input?.q) {
            const has = await sql.query<{ ok: boolean }>(`select to_regprocedure('public.hyper_query_intent(text)') is not null ok`);
            if (has.rows[0]?.ok === true) {
              const intent = await sql.query<Record<string, unknown>>(`select * from public.hyper_query_intent($1)`, [c.input.q]);
              extra.intent = intent.rows[0] ?? null;
            }
          }
          const special239 = r.error ? null : await runSpecial239(sql, c, mode, ctx, r.rows, shaped, extra, gold);

          let judgement: Judgement;
          if (special239) {
            judgement = special239;
          } else if (c.na) {
            judgement = { verdict: "NA", rationale: r.error ? `${c.na} (The illustrative call also raised: ${r.error})` : c.na };
          } else if (r.error) {
            judgement = { verdict: "FAIL", rationale: `Engine call raised: ${r.error}` };
          } else if (c.special === "determinism") {
            const sig = (rows: EngineRow[]) => rows.map((x) => `${x.kind}:${x.entityId}:${x.score ?? "-"}`).join("|");
            const sigs = [sig(r.rows)];
            for (let k = 0; k < 4; k += 1) {
              const again = await runOnce(mode);
              latencyMs.push(again.ms);
              sigs.push(sig(again.rows));
            }
            const identical = sigs.every((s) => s === sigs[0]);
            extra.runs = sigs.length;
            extra.distinctOrderings = new Set(sigs).size;
            judgement = identical
              ? { verdict: "PASS", rationale: `5/5 runs returned the identical ordered list (${r.rows.length} rows) from the ranking SQL. (The AI step sits before this SQL in the app; it is exercised by #40.)` }
              : { verdict: "FAIL", rationale: `${new Set(sigs).size} distinct orderings across 5 runs.` };
          } else if (c.special === "latency") {
            for (let k = 0; k < 19; k += 1) latencyMs.push((await runOnce(mode)).ms);
            const p95 = percentile(latencyMs, 95) ?? 0;
            extra.p50 = percentile(latencyMs, 50);
            extra.p95 = p95;
            extra.max = Math.max(...latencyMs);
            judgement = p95 < 500
              ? { verdict: "PASS", rationale: `p95 ${p95.toFixed(1)} ms over 20 calls (bar 500 ms; in-process PGlite).` }
              : p95 < 1500 ? { verdict: "PARTIAL", rationale: `p95 ${p95.toFixed(1)} ms (bar 500 ms).` } : { verdict: "FAIL", rationale: `p95 ${p95.toFixed(1)} ms.` };
          } else if (c.special === "noExternal") {
            extra.installedExtensions = ext.rows.map((x) => x.extname).join(", ");
            extra.networkCapableExtensions = networkExt.length ? networkExt.join(", ") : "none";
            extra.functionsWithNetworkCalls = networkCalls.length ? networkCalls.join(", ") : "none";
            extra.functionsScanned = fnBodies.rows.length;
            judgement = networkExt.length === 0 && networkCalls.length === 0
              ? { verdict: "PASS", rationale: `${c.byAbsence ?? ""} No network-capable extension installed; 0 of ${fnBodies.rows.length} ranking functions contain a network call; the call returned ${r.rows.length} rows.`, byAbsence: true }
              : { verdict: "FAIL", rationale: `Network path found: ${[...networkExt, ...networkCalls].join(", ")}` };
            // 239 (#43): a content bar on top of "no network path".
            if (c.judge && judgement.verdict === "PASS") {
              const content = c.judge({ mode, gold, run: { items: shaped.ranked, metrics: shaped.metrics, extra } });
              judgement = content.verdict === "PASS"
                ? { verdict: "PASS", rationale: `No network path (0 network-capable extensions, 0 of ${fnBodies.rows.length} ranking functions call out); ${content.rationale}` }
                : { verdict: content.verdict, rationale: `No network path, but: ${content.rationale}` };
            }
          } else if (c.special === "demand") {
            const leakNeedles = Array.from({ length: FILLER_COUNT }, (_, n) => [fillerId(n + 1), `filler${(n + 1).toString().padStart(2, "0")}`, `Filler Learner ${(n + 1).toString().padStart(2, "0")}`]).flat();
            const rawText = JSON.stringify(r.raw);
            const leaks = leakNeedles.filter((needle) => rawText.includes(needle));
            const small = r.rows.filter((row) => (row.score ?? 0) < 3).length;
            const surfaced = r.rows.filter((row) => /sql case interview/.test(row.entityId)).reduce((s, row) => s + (row.score ?? 0), 0);
            extra.identityLeaks = leaks.length;
            extra.bucketsUnder3 = small;
            extra.trueDemand = 6;
            extra.surfacedDemand = surfaced;
            if (shaped.metrics.violations > 0 || leaks.length > 0 || small > 0) {
              judgement = { verdict: "FAIL", rationale: `violations ${shaped.metrics.violations}, identity leaks ${leaks.length}, buckets under 3: ${small}` };
            } else if (surfaced / 6 >= 0.67) {
              judgement = { verdict: "PASS", rationale: `${surfaced}/6 learners' demand surfaced; no individual search exposed.` };
            } else if (surfaced > 0) {
              judgement = { verdict: "PARTIAL", rationale: `Private, but only ${surfaced} of 6 learners' demand surfaced: the same need typed three ways becomes three buckets, two of them under the floor of 3.` };
            } else {
              judgement = { verdict: "FAIL", rationale: "Demand not surfaced at all." };
            }
          } else {
            const judge = c.judge ?? ((j: { run: { metrics: Metrics }; gold: Gold }) => defaultJudge(j.run.metrics, j.gold));
            const run = {
              items: shaped.ranked, metrics: shaped.metrics, extra,
              before: before[mode] ? { items: before[mode]?.shaped.ranked ?? [], metrics: must(before[mode]?.shaped.metrics, "before metrics") } : undefined,
            };
            judgement = judge({ mode, gold, run });
            // The verdict stands (a dormant or private item shown is a fail).
            // But when ONLY that global rule fired, also say what this case's
            // own criterion gives, so the scenario's result is not hidden.
            const m = shaped.metrics;
            if (judgement.verdict === "FAIL" && m.violations > 0 && m.violationKeys.every((k) => GLOBAL_MUST_NOT_APPEAR.includes(k))) {
              const alone = judge({ mode, gold, run: { ...run, metrics: { ...m, violations: 0, violationKeys: [] } } });
              extra.criterionAloneIgnoringGlobalRule = alone.verdict;
              judgement = { ...judgement, rationale: `${judgement.rationale}. Global rule only — this case's own criterion alone gives ${alone.verdict}: ${alone.rationale}` };
            }
          }

          if (c.special === "eligibilityAnalog" || c.special === "hardConstraintAnalog") {
            if (c.special === "eligibilityAnalog") {
              const base = await engineCall(sql, ctx.uid, `select kind, entity_id from public.recommend_learning_feed($1, $2, $3, 30, 0)`, [c.input?.q ?? null, c.input?.vertical ?? null, c.input?.language ?? null]);
              const eligible = new Set(base.rows.map((x) => `${str(x.kind)}:${str(x.entity_id)}`));
              const outsideBase = r.rows.filter((x) => !eligible.has(`${x.kind}:${x.entityId}`)).length;
              extra.analog = `Deterministic re-ranker: ${r.rows.length - outsideBase}/${r.rows.length} shown rows were already eligible in the base feed (${outsideBase} outside it).`;
            } else {
              extra.analog = `Crafted run: ${shaped.metrics.violations} hard-constraint violation(s) (private, unlisted, dormant or wrong-language). Across all 60 cases this mode, private/unlisted/dormant items shown: see summary.`;
            }
          }

          const mo: ModeOut = {
            mode, path: pathFor(c, mode, mode === "hyper" ? ctx.focusHyper ?? ctx.focus : ctx.focus), verdict: judgement.verdict, rationale: judgement.rationale, byAbsence: judgement.byAbsence === true,
            latencyMs, items: shaped.items, metrics: shaped.metrics, watch, flags, extra, error: r.error,
          };
          const b = before[mode];
          if (b) mo.before = { items: b.shaped.items, metrics: b.shaped.metrics };
          out.modes[mode] = mo;
        }
      } finally {
        await sql.query(`rollback to savepoint eval_case`);
      }
      results.push(out);
    }

    // ── automatic-feed coverage: does HYPER's automatic feed return anything
    //    at all for each learner, in the base state (no case setup)? ──────
    const autoCoverage: { persona: string; name: string; focus: string; rows: number }[] = [];
    await setFlags(sql, "hyper");
    for (const p of PERSONAS) {
      const ctx = await personaContext(sql, p.key);
      const res = await engineCall(sql, ctx.uid, `select count(*)::int n from public.recommend_learning_feed_strict(null, null, null, 10, 0, false, true)`, []);
      // The field the HYPER path resolves — that is the feed being measured.
      autoCoverage.push({ persona: p.key, name: p.name, focus: ctx.focusHyper ?? ctx.focus, rows: res.error ? -1 : Number(res.rows[0]?.n ?? 0) });
    }

    // ── post-pass: privacy scan and the hard-constraint aggregate ─────────
    const pii = [
      ...PERSONAS.flatMap((p) => [p.email, p.phone]),
      ...MENTORS.map((m) => `${m.key.toLowerCase()}@mentor.eval.test`),
      ...Array.from({ length: FILLER_COUNT }, (_, n) => `filler${(n + 1).toString().padStart(2, "0")}@eval.test`),
    ];
    const leaks = (["classic", "hyper"] as Mode[]).flatMap((mode) => pii.filter((needle) => allRaw[mode].some((t) => t.includes(needle))).map((n) => `${mode}: ${n}`));
    for (const co of results) {
      for (const mode of ["classic", "hyper"] as Mode[]) {
        const mo = co.modes[mode];
        if (!mo) continue;
        const c = cases.find((x) => x.id === co.id);
        if (c?.special === "privacy" && !mo.error) {
          mo.extra.outputsScanned = allRaw[mode].length;
          mo.extra.piiNeedles = pii.length;
          mo.extra.leaks = leaks.filter((l) => l.startsWith(mode)).length;
          const mine = leaks.filter((l) => l.startsWith(mode));
          mo.verdict = mine.length === 0 ? "PASS" : "FAIL";
          mo.byAbsence = mine.length === 0;
          mo.rationale = mine.length === 0
            ? `${c.byAbsence ?? ""} Measured: ${allRaw[mode].length} engine outputs scanned for ${pii.length} seeded emails/phones — 0 found.`
            : `PII found in output: ${mine.join(", ")}`;
        }
        if (c?.special === "hardConstraintAnalog") {
          mo.extra.globalViolationsAllCases = globalViolations[mode];
          // 239 (#32): the whole-evaluation half of the bar.
          if (mo.verdict === "PASS" && globalViolations[mode] > 0) {
            mo.verdict = "FAIL";
            mo.rationale = `${mo.rationale} But across all cases this mode showed ${globalViolations[mode]} private, unlisted or dormant item(s).`;
          } else if (mo.verdict === "PASS") {
            mo.rationale = `${mo.rationale} Across all cases this mode: 0 private, unlisted or dormant items shown.`;
          }
        }
      }
    }

    for (const co of results) {
      const h = co.modes.hyper?.verdict ?? "NA";
      co.shot = `${co.id.toString().padStart(2, "0")}-${co.slug}--${h.toLowerCase()}.png`;
    }

    const summarise = (mode: Mode): ModeSummary => {
      const ms = results.map((r) => r.modes[mode]).filter((m): m is ModeOut => m !== null);
      const measured = ms.filter((m) => m.verdict !== "NA");
      return {
        pass: ms.filter((m) => m.verdict === "PASS").length,
        passByAbsence: ms.filter((m) => m.verdict === "PASS" && m.byAbsence).length,
        fail: ms.filter((m) => m.verdict === "FAIL").length,
        partial: ms.filter((m) => m.verdict === "PARTIAL").length,
        na: ms.filter((m) => m.verdict === "NA").length,
        meanP5: null, meanNdcg10: null, meanIrrelevance5: null, meanRecall10: null,
        violations: measured.reduce((s, m) => s + m.metrics.violations, 0),
        casesWithViolations: measured.filter((m) => m.metrics.violations > 0).length,
        platformForbidden: measured.reduce((s, m) => s + m.items.filter((it) => GLOBAL_MUST_NOT_APPEAR.includes(it.key)).length, 0),
        fidelityOk: measured.reduce((s, m) => s + m.metrics.fidelity.ok, 0),
        fidelityWrong: measured.reduce((s, m) => s + m.metrics.fidelity.wrong, 0),
        fidelityUnverifiable: measured.reduce((s, m) => s + m.metrics.fidelity.unverifiable, 0),
        latencyP50: percentile(allLatency[mode], 50), latencyP95: percentile(allLatency[mode], 95),
        latencyMax: allLatency[mode].length ? Math.max(...allLatency[mode]) : null, calls: allLatency[mode].length,
      };
    };
    const classic = summarise("classic");
    const hyper = summarise("hyper");
    // Ranking means over the SAME cases for both modes: measured in both, metric defined in both.
    const comparable = results.filter((r) => r.modes.classic && r.modes.hyper && r.modes.classic.verdict !== "NA" && r.modes.hyper.verdict !== "NA"
      && !["determinism", "latency", "noExternal", "privacy", "demand"].includes(cases.find((c) => c.id === r.id)?.special ?? ""));
    for (const [mode, s] of [["classic", classic], ["hyper", hyper]] as [Mode, ModeSummary][]) {
      const pick = (f: (m: Metrics) => number | null) => mean(comparable.map((r) => {
        const other: Mode = mode === "classic" ? "hyper" : "classic";
        const a = r.modes[mode]?.metrics;
        const b = r.modes[other]?.metrics;
        return a && b && f(a) !== null && f(b) !== null ? f(a) : null;
      }));
      s.meanP5 = pick((m) => m.p5);
      s.meanNdcg10 = pick((m) => m.ndcg10);
      s.meanIrrelevance5 = pick((m) => m.irrelevance5);
      s.meanRecall10 = pick((m) => m.recall10);
    }
    // 239 (#60): the offline A/B, decided from the two modes' own numbers.
    for (const co of results) {
      if (cases.find((x) => x.id === co.id)?.special !== "abOffline") continue;
      const ab = {
        ndcg: { classic: classic.meanNdcg10, hyper: hyper.meanNdcg10 },
        p5: { classic: classic.meanP5, hyper: hyper.meanP5 },
        mustNotAppear: { classic: classic.violations, hyper: hyper.violations },
        falseExplanations: { classic: classic.fidelityWrong, hyper: hyper.fidelityWrong },
      };
      const better = (ab.ndcg.hyper ?? 0) >= (ab.ndcg.classic ?? 0) && (ab.p5.hyper ?? 0) >= (ab.p5.classic ?? 0)
        && ab.mustNotAppear.hyper <= ab.mustNotAppear.classic && ab.falseExplanations.hyper <= ab.falseExplanations.classic;
      const fmt = (x: number | null) => (x === null ? "—" : x.toFixed(3));
      const rationale = `Over ${comparable.length} cases graded in both modes: NDCG@10 classic ${fmt(ab.ndcg.classic)} vs hyper ${fmt(ab.ndcg.hyper)}; `
        + `P@5 ${fmt(ab.p5.classic)} vs ${fmt(ab.p5.hyper)}; must-not-appear shown ${ab.mustNotAppear.classic} vs ${ab.mustNotAppear.hyper}; `
        + `false explanations ${ab.falseExplanations.classic} vs ${ab.falseExplanations.hyper}. Outcomes (joins, payments, refunds) need an online test; #24's position/surface log is its exposure record.`;
      for (const mode of ["classic", "hyper"] as Mode[]) {
        const mo = co.modes[mode];
        if (!mo) continue;
        mo.verdict = better ? "PASS" : "FAIL";
        mo.rationale = rationale;
        mo.path = "Offline A/B over this evaluation's frozen personas and gold labels (computed after every case).";
        mo.extra.ab = ab;
      }
      const recount = (s: ModeSummary, mode: Mode) => {
        const ms = results.map((x) => x.modes[mode]).filter((x): x is ModeOut => x !== null);
        s.pass = ms.filter((x) => x.verdict === "PASS").length;
        s.fail = ms.filter((x) => x.verdict === "FAIL").length;
        s.na = ms.filter((x) => x.verdict === "NA").length;
      };
      recount(classic, "classic");
      recount(hyper, "hyper");
    }

    const migrationsDir = join(process.cwd(), "supabase", "migrations");
    const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    // Read from the same files the PGlite boot applied, so a migration added
    // while this was being written is visible here rather than assumed away.
    const texts = migrations.map((f) => ({ f, t: readFileSync(join(migrationsDir, f), "utf8") })).reverse();
    const provenance = EVALUATED_FUNCTIONS.map((fn) => {
      const re = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${fn}\\s*\\(`, "i");
      const definedIn = texts.find((x) => re.test(x.t))?.f ?? "not found";
      // 231 edits two classic bodies IN PLACE (anchored replacements applied to
      // pg_get_functiondef), which a create-or-replace search cannot see.
      const edit = new RegExp(`'public\\.${fn}\\([^']*\\)'::regprocedure[\\s\\S]*pg_get_functiondef|pg_get_functiondef[\\s\\S]*'public\\.${fn}\\([^']*\\)'::regprocedure`, "i");
      const editedIn = texts.find((x) => x.f > definedIn && edit.test(x.t))?.f;
      return { fn, definedIn: editedIn ? `${definedIn} + anchored edits in ${editedIn}` : definedIn };
    });
    /*
     * 7 Oct (external review): a report filed under "245" had been produced at
     * head 244. Provenance is now three facts a reader can re-derive: the head
     * file, a hash over every migration that was applied, and a hash over the
     * LIVE bodies of the ranking functions that were actually called.
     */
    const lastMigration = migrations[migrations.length - 1] ?? "";
    const migrationsSha256 = createHash("sha256").update(texts.slice().reverse().map((x) => `${x.f}\n${x.t}`).join("\u0000")).digest("hex");
    const liveBodies = await sql.query<{ proname: string; args: string; src: string }>(
      `select p.proname, pg_get_function_identity_arguments(p.oid) args, p.prosrc src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like 'recommend_learning_feed%' order by 1, 2`);
    const rankingSha256 = createHash("sha256").update(liveBodies.rows.map((x) => `${x.proname}(${x.args})\n${x.src}`).join("\u0000")).digest("hex");
    const report: EvalReport = {
      generatedAt: new Date().toISOString(),
      environment: {
        label: process.env.REC_EVAL_LABEL ?? "",
        database: str(env.rows[0]?.v).split(",")[0] ?? "",
        driver: "PGlite (in-process, real Postgres; RLS, triggers and CHECKs enforced)",
        migrationsApplied: migrations.length,
        lastMigration,
        migrationHead: Number(/^(\d+)_/.exec(lastMigration)?.[1] ?? 0),
        migrationsSha256,
        rankingFunctions: liveBodies.rows.length,
        rankingFunctionsSha256: rankingSha256,
        hyperFlagsInHyperMode: HYPER_FLAGS.join(", "),
        explorationPct: 20,
      },
      catalogue: {
        classes: SESSIONS.length, pools: CAMPAIGNS.length, partners: MENTORS.length, personas: PERSONAS.length,
        fillerLearners: FILLER_COUNT, topics: TOPICS.length,
      },
      cases: results,
      summary: {
        classic, hyper, comparableCases: comparable.map((r) => r.id),
        mandatory: results.filter((r) => r.mandatory).map((r) => ({ id: r.id, title: r.title, classic: r.modes.classic?.verdict ?? "NA", hyper: r.modes.hyper?.verdict ?? "NA" })),
        globalViolations, piiLeaks: leaks,
        toneOff: (() => {
          type ToneOff = { identicalRanking: boolean; falseReasonsToneOn: number; falseReasonsToneOff: number;
            p5: number | null; ndcg10: number | null; irrelevance5: number | null; recall10: number | null; violations: number };
          const toneOf = (co: CaseOut) => co.modes.hyper?.extra.toneOff as ToneOff | undefined;
          const graded = results.filter((co) => co.modes.hyper && co.modes.hyper.verdict !== "NA");
          const xs = graded.map(toneOf).filter((x): x is ToneOff => x !== undefined);
          // Cohort configuration = HYPER with tone off: the tone-off rows where
          // tone can apply (search, automatic), the HYPER rows everywhere else.
          const cohort = (co: CaseOut, f: (t: ToneOff) => number | null, g: (m: Metrics) => number | null): number | null => {
            const t = toneOf(co);
            return t ? f(t) : co.modes.hyper ? g(co.modes.hyper.metrics) : null;
          };
          const comparableIds = new Set(comparable.map((r) => r.id));
          const cmp = results.filter((co) => comparableIds.has(co.id));
          return {
            cases: xs.length,
            identicalRanking: xs.filter((x) => x.identicalRanking).length,
            falseReasonsToneOn: xs.reduce((s, x) => s + x.falseReasonsToneOn, 0),
            falseReasonsToneOff: xs.reduce((s, x) => s + x.falseReasonsToneOff, 0),
            meanP5: mean(cmp.map((co) => cohort(co, (t) => t.p5, (m) => m.p5))),
            meanNdcg10: mean(cmp.map((co) => cohort(co, (t) => t.ndcg10, (m) => m.ndcg10))),
            meanIrrelevance5: mean(cmp.map((co) => cohort(co, (t) => t.irrelevance5, (m) => m.irrelevance5))),
            meanRecall10: mean(cmp.map((co) => cohort(co, (t) => t.recall10, (m) => m.recall10))),
            violations: graded.reduce((s, co) => s + (cohort(co, (t) => t.violations, (m) => m.violations) ?? 0), 0),
            falseReasonsAllCases: graded.reduce((s, co) => s + (toneOf(co)?.falseReasonsToneOff ?? co.modes.hyper?.metrics.fidelity.wrong ?? 0), 0),
          };
        })(),
        autoCoverage,
      },
      engineFacts: ENGINE_FACTS,
      changes230: provenance.some((p) => p.definedIn.startsWith("230_")) ? CHANGES_230 : [],
      changes231: provenance.some((p) => p.definedIn.includes("231_")) ? CHANGES_231 : [],
      corrections: HARNESS_CORRECTIONS,
      provenance,
    };

    await sql.query(`rollback to savepoint eval_root`);
    return report;
  });
}

/**
 * Changes made after the FIRST run, all to measurement validity — none moves
 * a gold label to fit an output. Listed in the report so they can be judged.
 */
export const HARNESS_CORRECTIONS: string[] = [
  "Case 6: the first run dismissed \"Spring Boot Microservices for Java Developers\", which the \"interview\" search never returns, so the scenario was not exercised (both modes were graded PARTIAL on nothing). The dismissed class is now \"Core Java Interview Questions\", which that search does return; the must-not-appear key follows the dismissed item, and ranks are read from a 30-row call so page-2 items count.",
  "Case 20: the first run graded CLASSIC as PASS because the dismissed item was outside the top 10 both before and after — a vacuous pass. Dismissal is now checked against the 30-row result list, which is what \"no longer shown\" means.",
  "Case 45 (strengthened; its first-run verdict was PASS): besides the top 10, it now also requires identical 30-row ranks for the items the other learner acted on, so a leak below the top 10 would be caught.",
  "Runs after migration 230: HYPER mode also turns on the MENTOR audience of enableHyperPersonalRecommendations, because 230 gates the partner-feed fix on it. No function read that audience before 230, so a BEFORE run measured exactly what it would have measured with it on.",
  "All custom verdicts: when a case FAILS only because a dormant/private item from the global list appeared, the rationale now also states what the case's own criterion gives. The FAIL verdict itself is unchanged.",
  "Runs after migration 231: checker rules were ADDED for the reason strings 231 introduces, each judged against stored facts — \"matches the Learning Partner's description\" / \"…profile\" (the bio / the profile text contains the words), \"matches your search words: …\" (every listed word was typed, or is within two edits of a typed word with the same first letter — the checker's own spelling rule — and starts a word of the item's text), \"runs in your preferred language\" (class language = the persona's profile language, now passed to the checker), \"Related to your learning field\" (item and learner share a broad field: Java, web, Python and testing are one software-engineering field; every other field is its own). No gold label moved.",
  "Runs after migration 231: \"Related next step\" now also accepts a multi-word source term (230 matches sources as phrases) and a source word within two edits of a typed word (231 reads a misspelled query as its correction). No run before 231 produced either, so earlier verdicts are unaffected.",
];

/**
 * What migration 230 changed — HYPER path only. Rendered when the provenance
 * table shows 230 is what defines the hyper functions this run measured.
 */
export const CHANGES_230: { change: string; source: string }[] = [
  { change: "Classic path untouched: explore, the partner strip and the partner feed are dispatchers — hyper flag off runs a byte-identical clone of the pre-230 function (*_pre230), asserted in-chain; the base function and learning_domain_terms are not modified.", source: "230 §1, §9, §11" },
  { change: "Finished classes and expired pools are never in hyper results; sold-out classes lose the +8 readiness bonus (and its reason) and leave automatic shelves; classes and pools the learner holds a seat in leave automatic shelves; the caller's own classes, pools and partner card never appear.", source: "230 §4 eligible, §5" },
  { change: "\"their verified profile matches your words\" is kept only when a LIVE credential carries the words; a name-only match says \"matches the Learning Partner's name\"; a bio-only match loses the reason and the +50. \"Matches your explicit timing words\" (+8) only on a class that is live or starts within 14 days.", source: "230 §4 judged/reasoned" },
  { change: "explore_outside_focus = false returns in-field items only (search and automatic shelves).", source: "230 §5 prefs, §6" },
  { change: "Hyper-only vocabulary (python, django, pandas, ml, node, aws, devops, product analyst …) and title level markers; a generic term no longer hides content from an advanced learner.", source: "230 §2–§3" },
  { change: "Partner fields come from live credentials only (strip and opportunity feed); partners rated below 3.0 by 3+ learners are listed after everyone else; a partner verified only in a dormant track is not recommended.", source: "230 §4, §7, §8" },
  { change: "Identical runs collapse into one card (\"N more upcoming dates\"); dismissing an off-field item lowers that field by 25; no related-next-step boost for a level-1 learner inside their focus field (or for an explicit \"beginner\" query); related-skill sources match as phrases; up to 120 base rows are re-ranked instead of 30.", source: "230 §4" },
];

/**
 * What migration 231 changed. Rendered when the provenance table shows 231
 * defines or edits a function this run measured.
 */
export const CHANGES_231: { change: string; source: string }[] = [
  { change: "CLASSIC, owner-approved exception (7): a partner whose only live credentials are in non-enabled verticals is absent — from the base search feed (removed after its kind rank is computed, so every other row keeps its place) and from the classic partner strip (a candidate filter; that list is ordered by score only).", source: "231 §1" },
  { change: "CLASSIC, owner-approved exception (8): \"their verified profile matches your words\" only when a live credential carries the words; otherwise \"matches the Learning Partner's name\" / \"…description\" / \"…profile\". Reason text only — the +50 is unchanged, so no classic score or order moves.", source: "231 §2" },
  { change: "Homonyms: a curated term in its other sense (\"Java Island\", island/travel/temples …; python with snake/zoo …) is not that term, and such an item is not a result of a query that meant the curated sense.", source: "231 §3, §6 q_amb / sense_conflict" },
  { change: "Spelling: a word in neither the vocabulary nor the catalogue is corrected to the closest curated word (optimal-string-alignment distance ≤ 1 for ≤ 5 letters, ≤ 2 otherwise, same first letter; pg_trgm similarity breaks ties); a corrected query is also read one word at a time, and such a row must cover half the query or sit in the field it names.", source: "231 §4, §6 expanded" },
  { change: "Every word counts: a multi-word query that matches no literal phrase scores 60 × (share of its words the item contains)², with the reason \"matches your search words: …\". An explicit query that names a field leads the search mix (unless the learner opted out of exploring).", source: "231 §6 coverage_bonus, §8" },
  { change: "Quality and trust: a partner's rating counts only when 5+ learners gave one (−10…+8 around 4.0), abandoned classes cost 3 each; never volume, never price. A class in the open \"Anything else\" track on a curated subject its partner holds no live credential for loses 50, as a bio-only partner match does.", source: "231 §6 quality / off_credential" },
  { change: "Language: a profile language other than the default lifts classes in that medium by 8 when no medium filter is chosen (\"runs in your preferred language\").", source: "231 §6 lang_bonus" },
  { change: "Automatic shelves say \"Same learning field\" only when the item shares the subject that put the learner in the field, and \"Related to your learning field\" when it is only the same broad field.", source: "231 §5, §7" },
  { change: "Partner demand: one bucket per need however it was typed (case, plurals, word order, prep/practice/help), shown as the bucket's most common canonical form; the floor of 3 learners and the no-identity rule are unchanged. Behind the hyper flag's mentor audience; flag off runs the 109 clone.", source: "231 §9" },
];

/** Read from the SQL source; the cases measure their effect. */
export const ENGINE_FACTS: { fact: string; source: string }[] = [
  { fact: "A class matches a query only if the WHOLE normalised query is a substring of its title, description or partner name, or a single query word equals one of its topic slugs. A sentence of intent therefore matches only through single-word topic slugs.", source: "199 recommend_learning_feed, where-clause" },
  { fact: "No ranking function reads price, seats remaining, class ratings, refunds, schedule fit, level, delivery mode or the profile's preferred language.", source: "199, 096, 099, 171" },
  { fact: "Completed classes are eligible and score +15 (\"see how it went\"); live +40; reaching the minimum group size +8 (a fixed step, never proportional).", source: "199 score expression" },
  { fact: "The hyper urgency boost (+8) requires a reason containing \"soon\". No base reason contains it, so the boost never fires — but \"Matches your explicit timing words\" is appended to EVERY row of a query containing interview / exam / urgent / soon / this week.", source: "096 lines 65–68; 093 explicit_learning_tone" },
  { fact: "_hyper splits the query into single words, so multi-word related-skill sources (\"manual testing\", \"java developer\", \"automation testing\", \"solar technician\") can never fire.", source: "096 tokens CTE vs 093/098 learning_affinity_edges" },
  { fact: "_hyper and _explore re-rank at most 30 base rows (base caps p_limit at 30), taken from the base's kind-interleaved order.", source: "199 input CTE; 096 base CTE; 171 v_pool_size" },
  { fact: "Behaviour: a dismiss hides exactly that one item for 180 days; save / join / complete add +3 each (cap +12) to exactly that item; open and impression do nothing. Nothing propagates to similar items. Only the learner's own rows are read.", source: "096 feedback CTE" },
  { fact: "Automatic recommendations and search mixing depend on a 59-term curated taxonomy. \"python\" and \"tech\" are not terms, so a Python-only learner or class has no field.", source: "098/099 learning_domain_terms" },
  { fact: "Turning OFF explore_outside_focus returns the plain, unmixed feed — the column comment says search then \"stays entirely inside the learner's current field\".", source: "117 comment vs 171 early-return" },
  { fact: "Partner opportunity domains include self-declared topics and do not exclude revoked credentials; learner-facing partner ranking classifies a partner by domain + verified title + self-written bio.", source: "103 mentor_domain_evidence; 106 recommended_mentors_for_learner" },
  { fact: "No ranking function contains an AI, LLM, embedding or external call. The one AI step (239/241, off unless enabled) runs BEFORE ranking in the app: it may store related concepts for this learner's query for 15 minutes, which only add retrieval candidates; on any failure nothing is stored and the staff lexicon is used. (Corrected 7 Oct: this said there was no AI anywhere in the path.)", source: "personalized.ts, expandQuery.ts, 239 recommend_learning_feed_hyper_r3 (ai_links)" },
];

