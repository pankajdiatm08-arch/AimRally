/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FIVE ORDINARY-USER PERSONAS
 * ═══════════════════════════════════════════════════════════════════════
 *  `node scripts/seed-extra-personas.mjs`
 *
 *  Requested by the product owner: a second set of personas that read as
 *  real people rather than test fixtures, covering the five shapes the
 *  product actually has —
 *
 *    Rahul   learner
 *    Gita    verified partner (mentor)
 *    Raj     learner AND verified partner
 *    Ishani  owner of Kolkata Coaching Centre (institution)
 *    Alex    verified partner in the TECH vertical (career advisory)
 *
 *  ⚠️  IDEMPOTENT, BECAUSE IT EDITS THE SHIPPED DEMO DATASET. Every row is
 *      keyed and skipped if already present, so running it twice does not
 *      duplicate a profile or a membership. `mock-data/` is the dataset the
 *      mock driver reads AND the pglite loader restores, so a duplicate here
 *      becomes a primary-key violation there.
 *
 *  ⚠️  ALEX IS `tech`/`fde`, AND THAT IS DELIBERATE. Career advisory is a
 *      workplace product; every earlier seeded partner was an exam qualifier,
 *      so advisory could only ever be seen offered by somebody unable to
 *      deliver it. Same reasoning as Neha in the original seed.
 *
 *  ⚠️  PHONES ARE VERIFIED SO `/login/phone` WORKS FOR THEM. That is the one
 *      sign-in path that works offline: `OTP_DRY_RUN=true` prints the code to
 *      the dev server console. There is NO password login on a local driver —
 *      `signInWithPassword` reaches Supabase's GoTrue, which does not exist
 *      here — so a phone plus the printed code is the honest equivalent of
 *      "username and password" for manual testing.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "mock-data");
const T = "2026-09-01T00:00:00.000Z";
const ADMIN = "00000000-0000-0000-0000-000000000003";

const P = {
  rahul: "00000000-0000-0000-0000-00000000000d",
  gita: "00000000-0000-0000-0000-00000000000e",
  raj: "00000000-0000-0000-0000-00000000000f",
  ishani: "00000000-0000-0000-0000-000000000010",
  alex: "00000000-0000-0000-0000-000000000011",
};
const KOLKATA = "aaaa0037-aaaa-4aaa-8aaa-000000000003";

/**
 * Append rows that are not already there.
 *
 * `key` returns the identity of a row from its parsed fields, so "already
 * there" is decided by the table's own primary key rather than by a whole-line
 * comparison — a line differing only in `updated_at` is still the same row.
 */
function extend(table, rows, key) {
  const path = join(DIR, `${table}.csv`);
  const text = readFileSync(path, "utf8");
  const lines = text.split(/\r?\n/);
  const header = lines[0];
  const cols = header.split(",");
  const body = lines.slice(1).filter((l) => l.trim() !== "");

  const existing = new Set(
    body.map((line) => {
      const cells = splitCsv(line);
      const rec = {};
      cols.forEach((c, i) => { rec[c] = cells[i] ?? ""; });
      return key(rec);
    }),
  );

  let added = 0;
  for (const row of rows) {
    if (existing.has(key(row))) continue;
    body.push(cols.map((c) => encodeCell(row[c] ?? "")).join(","));
    added += 1;
  }

  writeFileSync(path, [header, ...body, ""].join("\n"), "utf8");
  console.log(`  ${table.padEnd(20)} +${added} (of ${rows.length})`);
}

/** Minimal CSV field splitter: handles the quoted fields these files use. */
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

function encodeCell(value) {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const profile = (id, name, email, phone, username, activeRole) => ({
  id, full_name: name, email, phone, phone_verified: "true",
  preferred_language: "en", timezone: "Asia/Kolkata", active_role: activeRole,
  is_internal: "false", created_at: T, updated_at: T, username,
});

extend("profiles", [
  profile(P.rahul, "Rahul Verma", "rahul@example.test", "+919000000013", "rahul", "learner"),
  profile(P.gita, "Gita Nair", "gita@example.test", "+919000000014", "gita", "mentor"),
  profile(P.raj, "Raj Malhotra", "raj@example.test", "+919000000015", "raj", "learner"),
  profile(P.ishani, "Ishani Roy", "ishani@kolkatacoaching.test", "+919000000016", "ishani", "learner"),
  profile(P.alex, "Alex Fernandes", "alex@example.test", "+919000000017", "alex", "mentor"),
], (r) => r.id);

const membership = (userId, role, grantedBy = "") => ({
  user_id: userId, role, status: "active", onboarded_at: T,
  granted_by: grantedBy, status_reason: grantedBy ? "mock seed" : "",
  created_at: T, updated_at: T,
});

extend("role_memberships", [
  membership(P.rahul, "learner"),
  membership(P.gita, "learner"),
  membership(P.gita, "mentor", ADMIN),
  membership(P.raj, "learner"),
  membership(P.raj, "mentor", ADMIN),
  membership(P.ishani, "learner"),
  membership(P.alex, "learner"),
  membership(P.alex, "mentor", ADMIN),
], (r) => `${r.user_id}|${r.role}`);

const learner = (userId, stage, background, goal, vertical, level, goalCode, institution, area) => ({
  user_id: userId, education_stage: stage, background, goal,
  created_at: T, updated_at: T, upheld_chargebacks: "", enrolment_requires_approval: "",
  primary_vertical_key: vertical, current_level: level, current_goal_code: goalCode,
  institution_name: institution, area_of_study: area, onboarding_completed_at: T,
});

extend("learner_profiles", [
  learner(P.rahul, "graduate", "", "Clear SSC CGL", "ssc", "1", "exam", "Kolkata Coaching Centre", "General Studies"),
  learner(P.gita, "graduate", "School teacher", "Teach better", "cuet", "3", "skill", "", "Education"),
  learner(P.raj, "graduate", "Bank clerk", "Move into PO grade", "bank_po", "2", "promotion", "", "Banking"),
  learner(P.ishani, "graduate", "Centre registrar", "Run better batches", "general", "2", "skill", "Kolkata Coaching Centre", "Administration"),
  learner(P.alex, "graduate", "Staff engineer", "Mentor more juniors", "fde", "4", "skill", "", "Computer Science"),
], (r) => r.user_id);

const mentor = (userId, title, domain, bio, serviceStatus, rating, ratingCount, done, taught) => ({
  user_id: userId, verified_title: title, display_title: title, domain, bio,
  demo_path: "", service_status: serviceStatus, payout_account_ref: "",
  kyc_status: "verified", rating_avg: rating, rating_count: ratingCount,
  sessions_completed: done, learners_taught: taught, abandonment_flags: "0",
  created_at: T, updated_at: T,
});

extend("mentor_profiles", [
  mentor(P.gita, "CTET 2025 Paper II Qualifier", "cuet",
    "Cleared CTET Paper II in 2025. I teach child development and pedagogy the way the paper actually asks it.",
    "selected_not_joined", "4.7", "3", "2", "5"),
  mentor(P.raj, "SSC CGL 2024 Tier II Qualifier", "ssc",
    "Cleared SSC CGL Tier II in 2024 while working full time. Ask me about studying around a job.",
    "private", "4.4", "2", "1", "3"),
  mentor(P.alex, "Senior Full-Stack Engineer, 9 years", "fde",
    "Nine years building production web systems. I help with career direction, interview structure and what a first tech role really needs.",
    "private", "4.8", "4", "3", "7"),
], (r) => r.user_id);

// A verified headline alone does not satisfy the per-track publishing gate.
// Keep the credential rows beside the personas they prove so each verified
// partner can publish in the track their profile advertises.
const credential = (id, userId, domain, verifiedTitle) => ({
  id, user_id: userId, domain, verified_title: verifiedTitle,
  evidence_class: "document", submission_id: "", approved_by: ADMIN,
  approved_at: T, created_at: T, revoked_at: "", revoked_by: "", revoked_reason: "",
});

extend("mentor_credentials", [
  credential("0c0c0c0c-0c0c-4c0c-8c0c-0000000000e1", P.gita, "cuet", "CTET 2025 Paper II Qualifier"),
  credential("0c0c0c0c-0c0c-4c0c-8c0c-0000000000f1", P.raj, "ssc", "SSC CGL 2024 Tier II Qualifier"),
  credential("0c0c0c0c-0c0c-4c0c-8c0c-000000000a11", P.alex, "fde", "Senior Full-Stack Engineer, 9 years"),
], (r) => `${r.user_id}|${r.domain}`);

extend("institutions", [{
  id: KOLKATA, name: "Kolkata Coaching Centre", kind: "coaching_centre",
  city: "Kolkata", state: "West Bengal", contact_email: "office@kolkatacoaching.test",
  verified_at: T, verified_by: ADMIN, created_by: P.ishani,
  created_at: T, updated_at: T,
}], (r) => r.id);

extend("institution_admins", [{
  institution_id: KOLKATA, user_id: P.ishani, admin_role: "owner",
  granted_by: P.ishani, created_at: T,
}], (r) => `${r.institution_id}|${r.user_id}`);

console.log("\n  Sign-in for manual testing — /login/phone, code printed in the dev console:");
console.log("    Rahul  (learner)                +91 90000 00013");
console.log("    Gita   (partner)                +91 90000 00014");
console.log("    Raj    (learner + partner)      +91 90000 00015");
console.log("    Ishani (Kolkata Coaching Centre) +91 90000 00016");
console.log("    Alex   (tech advisor)           +91 90000 00017");
