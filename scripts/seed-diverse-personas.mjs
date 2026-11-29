/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ELEVEN DIVERSE PERSONAS, FOR SEARCH AND DISCOVER
 * ═══════════════════════════════════════════════════════════════════════
 *  `node scripts/seed-diverse-personas.mjs`
 *
 *  The owner, 11 Oct 2026: "add more different personas for diverse search
 *  and discover experience", then "add career coach, personality developer,
 *  gym trainer and students seeking those also along with core studies
 *  related personas and learner". A sibling of `seed-extra-personas.mjs`,
 *  in the same style:
 *
 *    Kiran   verified career coach            career_coaching          (dormant, 270)
 *    Sneha   verified personality trainer     personality_development  (dormant, 270)
 *    Vikas   verified fitness trainer         gym                      (dormant, 003)
 *    Rohan   seeks career coaching — and started a learner-led pool for it
 *    Pooja   seeks interview confidence (personality development)
 *    Aman    seeks a fitness trainer (gym)
 *    Kavya   Hindi-medium BPSC aspirant in Patna   (preferred_language 'hi')
 *    Nisha   Class 12, CUET and the BHU entrance
 *    Imran   SSC aspirant on a tight budget, free classes first
 *    Devika  Bank PO aspirant working in Dubai     (timezone 'Asia/Dubai')
 *    Farhan  moving into SDET / test automation
 *
 *  ⚠️  THE THREE PARTNERS' CLASSES ARE IN TRACKS THAT SHIP SWITCHED OFF, ON
 *      PURPOSE. Off, they are absent from Search, Discover, the landing page,
 *      the API listings and Partner Home — for everyone, the three seekers
 *      included. An admin switching the track on is the whole demo. Proved
 *      on real Postgres by `src/lib/db/pglite/diversePersonas270.test.ts`.
 *
 *  ⚠️  ROWS THE PRODUCT COULD NOT PRODUCE TODAY, LIKE 260's NOTE SAYS OF
 *      ANITA'S CLASSES. Verification, class publishing and pool creation all
 *      refuse a dormant track (`VERTICAL_DORMANT`), and so would a learner's
 *      focus. These rows stand for people who signed up while a track was
 *      live; the loaders write them with triggers off, as they write every
 *      fixture.
 *
 *  ⚠️  IDEMPOTENT, BECAUSE IT EDITS THE SHIPPED DEMO DATASET. Every row is
 *      keyed by its table's primary key and skipped when present, so running
 *      it twice changes nothing. `mock-data/` is the dataset the mock driver
 *      reads AND the pglite loader restores, so a duplicate here becomes a
 *      primary-key violation there — and every value has to satisfy the real
 *      CHECK constraints (`npm run verify:csv` loads it into Postgres).
 *
 *  ⚠️  DATES FOLLOW THE SEED CLOCK. A class is "epoch + N days" from
 *      `mock-data/.seed-epoch`, exactly like the generator's own rows, so
 *      `npm run seed:refresh` moves these with everything else. Profiles use
 *      the fixed `2026-01-01` marker the refresh never shifts.
 *
 *  ⚠️  APPEND-ONLY, IN EACH FILE'S OWN STYLE. Some CSVs are fully quoted
 *      (written by Excel) and some minimally quoted (written by the mock):
 *      new lines copy whichever the header uses, so a diff shows only them.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADMIN, CLASSES, PEOPLE, POOL, POOL_MEMBERS, byKey } from "./lib/diverse-personas.mjs";

const DIR = join(process.cwd(), "mock-data");
/** "These people have always existed" — the instant the seed clock never moves. */
const T0 = "2026-01-01T00:00:00.000Z";

const EPOCH_FILE = join(DIR, ".seed-epoch");
if (!existsSync(EPOCH_FILE)) {
  console.error("✗ mock-data/.seed-epoch is missing — run `npm run seed:refresh` first, so the classes sit relative to the seed clock.");
  process.exit(1);
}
const EPOCH = Date.parse(readFileSync(EPOCH_FILE, "utf8").trim());
if (!Number.isFinite(EPOCH)) {
  console.error("✗ mock-data/.seed-epoch does not hold an ISO instant.");
  process.exit(1);
}
const DAY = 86_400_000;
const at = (days) => new Date(EPOCH + days * DAY).toISOString();

// People, classes and the pool live in ./lib/diverse-personas.mjs — one copy,
// also read by the QA seed and the QA logins.

/** CSV field splitter for one physical line: handles the quoted fields these files use. */
function splitCsv(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

const minimal = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const quoted = (s) => `"${s.replace(/"/g, '""')}"`;

/**
 * Append rows that are not already there, keyed by the table's primary key.
 *
 * The existing keys are read with the mock's OWN record parser semantics
 * (a quoted newline is data), by splitting records rather than lines, so a
 * multi-line note body elsewhere in a file cannot be mistaken for a row.
 */
function extend(table, rows, key) {
  const path = join(DIR, `${table}.csv`);
  const raw = readFileSync(path, "utf8");
  const bom = raw.startsWith("﻿") ? "﻿" : "";
  const text = bom ? raw.slice(1) : raw;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const headerLine = text.slice(0, text.indexOf("\n")).replace(/\r$/, "");
  const cols = splitCsv(headerLine).map((c) => c.trim());
  const style = headerLine.startsWith('"') ? quoted : minimal;

  const records = parseRecords(text).slice(1);
  const existing = new Set(records.map((cells) => {
    const rec = {};
    cols.forEach((c, i) => { rec[c] = cells[i] ?? ""; });
    return key(rec);
  }));

  for (const row of rows) {
    const unknown = Object.keys(row).filter((k) => !cols.includes(k));
    if (unknown.length) throw new Error(`${table}: no such column(s) in the CSV: ${unknown.join(", ")}`);
  }

  const fresh = rows.filter((r) => !existing.has(key(r)));
  if (fresh.length) {
    const body = text.endsWith("\n") ? text : text + eol;
    const lines = fresh.map((row) => cols.map((c) => style(String(row[c] ?? ""))).join(","));
    writeFileSync(path, bom + body + lines.join(eol) + eol, "utf8");
  }
  console.log(`  ${table.padEnd(22)} +${fresh.length} (of ${rows.length})`);
}

/** The same record split `src/lib/db/mock/csv.ts` does: quotes may hold commas and newlines. */
function parseRecords(text) {
  const records = [];
  let cells = [];
  let cur = "";
  let inQuotes = false;
  let saw = false;
  const end = () => {
    if (!saw && cells.length === 0 && cur === "") return;
    cells.push(cur); records.push(cells); cells = []; cur = ""; saw = false;
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i += 1; } else inQuotes = false; }
      else cur += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; saw = true; }
    else if (ch === ",") { cells.push(cur); cur = ""; saw = true; }
    else if (ch === "\n") end();
    else if (ch === "\r") continue;
    else { cur += ch; saw = true; }
  }
  end();
  return records;
}

// ── People ───────────────────────────────────────────────────────────────
const id = (key) => byKey(key).id;

extend("profiles", PEOPLE.map((p) => ({
  id: p.id, full_name: p.name, email: `${p.key}@example.test`, phone: p.phone, phone_verified: "true",
  preferred_language: p.language, timezone: p.timezone, active_role: p.partner ? "mentor" : "learner",
  is_internal: "false", created_at: T0, updated_at: T0, username: p.key,
})), (r) => r.id);

const membership = (userId, role, grantedBy = "") => ({
  user_id: userId, role, status: "active", onboarded_at: T0,
  granted_by: grantedBy, status_reason: grantedBy ? "mock seed" : "",
  created_at: T0, updated_at: T0,
});

// A partner is a learner who also holds the mentor role — one human, one
// profile (CLAUDE.md). The role is granted by the staff admin.
extend("role_memberships", PEOPLE.flatMap((p) => [
  membership(p.id, "learner"),
  ...(p.partner ? [membership(p.id, "mentor", ADMIN)] : []),
]), (r) => `${r.user_id}|${r.role}`);

extend("learner_profiles", PEOPLE.map(({ id: userId, learner: l }) => ({
  user_id: userId, education_stage: l.stage, background: l.background, goal: l.goal,
  created_at: T0, updated_at: T0, upheld_chargebacks: "", enrolment_requires_approval: "",
  primary_vertical_key: l.vertical, current_level: String(l.level), current_goal_code: l.goalCode,
  institution_name: l.institution, area_of_study: l.area, onboarding_completed_at: T0,
})), (r) => r.user_id);

const partners = PEOPLE.filter((p) => p.partner);

extend("mentor_profiles", partners.map((p) => ({
  user_id: p.id, verified_title: p.partner.title, display_title: p.partner.title, domain: p.partner.domain,
  bio: p.partner.bio, demo_path: "", service_status: "private", payout_account_ref: "",
  kyc_status: "verified", rating_avg: "", rating_count: "0",
  sessions_completed: "0", learners_taught: "0", abandonment_flags: "0",
  created_at: T0, updated_at: T0,
})), (r) => r.user_id);

// Reviewed evidence in each partner's own track: 260 refuses a class
// outside it, and search drops a partner whose only credentials are dormant
// (231) — which is exactly what these three are until a track is switched on.
extend("mentor_credentials", partners.map((p) => ({
  id: p.partner.credentialId, user_id: p.id, domain: p.partner.domain, verified_title: p.partner.title,
  evidence_class: "document", submission_id: "", approved_by: ADMIN, approved_at: at(-20), created_at: at(-20),
  revoked_at: "", revoked_by: "", revoked_reason: "",
})), (r) => r.id);

// ── Classes: one each, in the partner's own (dormant) track ──────────────
// Priced in paise. A description never states a count or a state — seats,
// "filling fast" and "starting soon" are calculated, never written.
extend("sessions", CLASSES.map((c) => ({
  id: c.id, campaign_id: "", mentor_id: id(c.mentor), title: c.title, vertical_key: c.vertical,
  description: c.description, price_paise: String(c.pricePaise), mode: "video", language: c.language,
  scheduled_at: at(c.days), duration_minutes: String(c.minutes), timezone: "Asia/Kolkata",
  floor_learners: String(c.floor), capacity: String(c.capacity), status: "scheduled", meeting_link: "",
  completed_at: "", cancelled_reason: "", created_at: T0, updated_at: T0, series_id: "", series_index: "",
  engagement_kind: "", advisory_request_id: "", experience_type: "", visibility: "public",
})), (r) => r.id);

// ── Rohan's pool: the group forms first, then recruits a partner ─────────
// The same shape as the seeded learner-led pools: a learner originates it,
// a classmate joins through his invite, and no partner has taken it yet.
extend("campaigns", [{
  id: POOL.id, originator_id: id(POOL.originator), title: POOL.title, vertical_key: POOL.vertical,
  description: POOL.description, per_learner_paise: String(POOL.perLearnerPaise),
  viability_paise: String(POOL.viabilityPaise), floor_learners: String(POOL.floor),
  status: "gathering_learners", mentor_id: "", mentor_outline: "",
  expires_at: at(POOL.days), created_at: T0, updated_at: T0, visibility: "",
}], (r) => r.id);

extend("campaign_members", POOL_MEMBERS.map((m) => ({
  campaign_id: POOL.id, user_id: id(m.user), invited_by: m.invitedBy ? id(m.invitedBy) : "",
  invite_depth: String(m.depth), joined_at: T0,
})), (r) => `${r.campaign_id}|${r.user_id}`);

// ── The tracks and their words (migration 270), for the CSV-backed mock ──
// Configuration rows: the migration is their authority on Postgres (the
// pglite loader skips them on conflict) and `store.ts` tops the mock up from
// the same values; written here so the dataset on disk agrees with both.
extend("verticals", [
  { key: "career_coaching", label: "Career coaching", category: "career", enabled: "false", sort_order: "150", config: "{}", created_at: T0, updated_at: T0 },
  { key: "personality_development", label: "Personality development", category: "career", enabled: "false", sort_order: "160", config: "{}", created_at: T0, updated_at: T0 },
], (r) => r.key);

extend("learning_domain_terms", [
  ["career coaching", "career_coaching", 1], ["career coach", "career_coaching", 1],
  ["career counselling", "career_coaching", 1], ["career guidance", "career_coaching", 1],
  ["resume writing", "career_coaching", 2],
  ["personality development", "personality_development", 1], ["soft skills", "personality_development", 1],
  ["communication skills", "personality_development", 1], ["interview confidence", "personality_development", 2],
  ["gym", "wellness", 1], ["fitness trainer", "wellness", 1], ["fitness training", "wellness", 1],
  ["personal trainer", "wellness", 1], ["strength training", "wellness", 2],
].map(([term, domain, level]) => ({ term, domain_key: domain, level: String(level), active: "true", created_at: T0 })), (r) => r.term);

console.log("\n  Sign-in for manual testing — /login/phone, code printed in the dev console:");
console.log("    Kiran  (career coach, dormant track)          +91 90000 00018");
console.log("    Sneha  (personality development, dormant)     +91 90000 00019");
console.log("    Vikas  (fitness trainer, dormant)             +91 90000 00020");
console.log("    Rohan  (seeks career coaching, has a pool)    +91 90000 00021");
console.log("    Pooja  (seeks interview confidence)           +91 90000 00022");
console.log("    Aman   (seeks a fitness trainer)              +91 90000 00023");
console.log("    Kavya  (BPSC, Hindi medium)                   +91 90000 00024");
console.log("    Nisha  (Class 12, CUET and BHU)               +91 90000 00025");
console.log("    Imran  (SSC, tight budget)                    +91 90000 00026");
console.log("    Devika (Bank PO, Dubai)                       +91 90000 00027");
console.log("    Farhan (moving into SDET)                     +91 90000 00028");
console.log("\n  The first three teach in tracks that ship OFF: switch one on in /admin/flags to see its class.");
