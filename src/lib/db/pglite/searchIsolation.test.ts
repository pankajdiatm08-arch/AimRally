import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * The owner's S6 #41–#44, #50, #52 and #79–#89, on real Postgres: the new
 * features (LeadOps, Promote, in-app calls, campaign demand signals,
 * external discovery) and learner Search/Discover stay separate.
 *
 * Asked over every function the migrations deploy, not over the ones a
 * test happens to call: a write path nobody exercised is exactly the one
 * that leaks. Bodies are read from `pg_proc`, comments stripped.
 *
 *   A. Learner history — search signals, saved interests and topics,
 *      recommendation feedback, the personalization choice — is written
 *      only by learner-facing functions; no LeadOps, Promote, call, demand,
 *      external-discovery or connection function writes it (#80–#85, #88).
 *   B. Those feature functions create no account, profile, role, learner
 *      profile or partner credential (#41, #43, #44).
 *   C. Search, Discover and the partner opportunity feed read none of the
 *      feature tables, so a broken or switched-on feature cannot change
 *      what they return or how many queries they make (#42, #50, #52).
 *   D. A partner's expertise is written only by verification and the
 *      partner's own profile tools — never by learner discovery (#87).
 *   E. Nothing in the partner opportunity feed writes anything (#86).
 *   F. The LeadOps application code writes no identity table either (#44).
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;
type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }>; exec: (q: string) => Promise<unknown> };

const LEARNER_HISTORY = ["learner_search_signals", "learner_interests", "learner_topics", "recommendation_feedback", "recommendation_preferences"];
const IDENTITY = ["profiles", "role_memberships", "learner_profiles", "mentor_profiles", "mentor_credentials", "mentor_topics", "users"];
const FEATURE_TABLE = /\b(crm_leads|lead_[a-z_]+|promotion_[a-z_]+|call_(sessions|signals|events|settings)|partner_call_preferences|campaign_demand_[a-z_]+|demand_(topic|lexicon)_[a-z_]+|external_(entities|evidence))\b/;
const FEATURE_FN = /(^|_)(lead|leads|crm|sales|promote|promotion|call|calls|demand|acquisition|external|connection|connections)(_|$)/;

type Fn = { name: string; body: string };
let fns: Fn[] = [];

const strip = (src: string) => src.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ").toLowerCase();
const writes = (body: string, table: string) =>
  new RegExp(`\\b(insert\\s+into|update|delete\\s+from)\\s+(public\\.|auth\\.)?${table}\\b`).test(body);

describe("search & discover stay separate from the new features (S6 #41–#44, #50, #52, #79–#89)", () => {
  beforeAll(async () => {
    fns = await withSession(service, async (sql) => {
      const q = sql as unknown as Q;
      await q.exec("reset role");
      const r = await q.query<{ proname: string; prosrc: string }>(
        `select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.prokind = 'f'`);
      return r.rows.map((x) => ({ name: x.proname, body: strip(x.prosrc ?? "") }));
    });
  }, BOOT_MS);

  it("A. learner history is written only by learner-facing functions — never by a LeadOps, Promote, call, demand or discovery function", () => {
    expect(fns.length).toBeGreaterThan(500); // really read the deployed set
    const writers = fns.filter((f) => LEARNER_HISTORY.some((t) => writes(f.body, t)));
    expect(writers.length).toBeGreaterThan(0); // the learner's own writers exist
    const leaking = writers.filter((f) => FEATURE_FN.test(f.name) || FEATURE_TABLE.test(f.body));
    expect(leaking.map((f) => f.name)).toEqual([]);
    // #79: the learner's own explicit search is the writer of search history.
    expect(writers.map((f) => f.name)).toContain("record_learning_search_signal");
  });

  it("B. no feature function creates an account, profile, role, learner profile or partner credential", () => {
    const featureFns = fns.filter((f) => FEATURE_FN.test(f.name) || FEATURE_TABLE.test(f.body));
    expect(featureFns.length).toBeGreaterThan(10);
    const creating = featureFns.filter((f) => IDENTITY.some((t) => writes(f.body, t)));
    expect(creating.map((f) => f.name)).toEqual([]);
  });

  it("C. Search, Discover and the partner opportunity feed read none of the feature tables", () => {
    const surface = fns.filter((f) => /^(recommend_learning_feed|search_sessions|recommended_mentors_for_learner|mentor_opportunity_feed|session_state|seats_taken|learning_text_)/.test(f.name));
    expect(surface.map((f) => f.name)).toEqual(expect.arrayContaining(["recommend_learning_feed", "search_sessions", "recommend_learning_feed_explore", "mentor_opportunity_feed"]));
    const reading = surface.filter((f) => FEATURE_TABLE.test(f.body)).map((f) => `${f.name}: ${f.body.match(FEATURE_TABLE)?.[0]}`);
    expect(reading).toEqual([]);
  });

  it("D. a partner's expertise is never written by learner discovery or search", () => {
    const writers = fns.filter((f) => ["mentor_credentials", "mentor_topics", "mentor_profiles"].some((t) => writes(f.body, t)));
    expect(writers.length).toBeGreaterThan(0);
    const fromDiscovery = writers.filter((f) => /recommend|search|discover|learning_feed|record_learning|feedback|explore/.test(f.name));
    expect(fromDiscovery.map((f) => f.name)).toEqual([]);
  });

  it("E. the partner opportunity feed and the learner feeds write nothing at all", () => {
    const feeds = fns.filter((f) => /^(mentor_opportunity_feed|recommend_learning_feed|recommended_mentors_for_learner|search_sessions)/.test(f.name));
    const writing = feeds.filter((f) => /\b(insert\s+into|update\s+[a-z_.]+\s+set|delete\s+from)\b/.test(f.body)).map((f) => f.name);
    expect(writing).toEqual([]);
  });

  it("F. the LeadOps application code writes no identity or learner-history table", () => {
    const root = join(process.cwd(), "src", "lib");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
      }
    };
    walk(join(root, "leadops"));
    for (const name of readdirSync(join(root, "db", "repositories"))) if (/lead/i.test(name)) files.push(join(root, "db", "repositories", name));
    expect(files.length).toBeGreaterThan(3);
    const touching = files.filter((p) => {
      const src = readFileSync(p, "utf8");
      return [...IDENTITY, ...LEARNER_HISTORY].some((t) => new RegExp(`from\\(\\s*["'\`]${t}["'\`]\\s*\\)\\s*\\.(insert|upsert|update|delete)`).test(src))
        || /auth\.admin\.createUser|signUp\(/.test(src);
    });
    expect(touching.map((p) => p.replace(process.cwd(), ""))).toEqual([]);
  });

  /* G and H carry A and D from the SQL into the TypeScript: a repository or
   * service can write a table without any deployed function doing so. */
  const tsFiles = (dirs: string[], repoName: RegExp) => {
    const root = join(process.cwd(), "src", "lib");
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
      }
    };
    for (const d of dirs) { try { walk(join(root, d)); } catch { /* a dir that does not exist adds nothing */ } }
    for (const name of readdirSync(join(root, "db", "repositories"))) if (repoName.test(name) && !/\.test\./.test(name)) out.push(join(root, "db", "repositories", name));
    return out;
  };
  const writesTable = (src: string, t: string) => new RegExp(`from\\(\\s*["'\`]${t}["'\`]\\s*\\)\\s*\\.(insert|upsert|update|delete)`).test(src);

  it("G. the Promote, demand-signals, calls and LeadOps application code writes no learner-history table (S6 #85, #88)", () => {
    const files = tsFiles(["promote", "demandSignals", "calls", "leadops", "sales"], /promot|demand|call|lead|sales/i);
    expect(files.length).toBeGreaterThan(10);
    const touching = files.filter((p) => LEARNER_HISTORY.some((t) => writesTable(readFileSync(p, "utf8"), t)));
    expect(touching.map((p) => p.replace(process.cwd(), ""))).toEqual([]);
  });

  it("H. the learner discovery and recommendation code writes no partner-expertise table (S6 #87)", () => {
    const files = tsFiles(["recommendations", "discovery", "search"], /recommend|search|discover/i);
    expect(files.length).toBeGreaterThan(3);
    const touching = files.filter((p) => ["mentor_credentials", "mentor_topics", "mentor_profiles", "mentor_verified_domains"].some((t) => writesTable(readFileSync(p, "utf8"), t)));
    expect(touching.map((p) => p.replace(process.cwd(), ""))).toEqual([]);
  });
});
