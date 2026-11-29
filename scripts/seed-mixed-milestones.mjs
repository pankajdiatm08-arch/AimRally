/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A CLASS CAUGHT MID-FLIGHT: 3 PARTS DONE, 1 RUNNING, 8 STILL TO COME
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS FIXTURE HAD TO EXIST BEFORE THE SCREENSHOT COULD.
 *
 *      `MilestoneProgress` was built to show three states — finished,
 *      running now, still to come — with segment width carrying duration,
 *      finished parts collapsed, and a late-join price for "what remains".
 *      **None of that had ever been photographed**, because the seed's
 *      longest class has FIVE parts and every one of them is in the
 *      future. Every existing shot of the bar is twelve identical grey
 *      segments.
 *
 *      So the component's whole reason for existing was untested by the
 *      visual sweep, and the defect that proves it: the bar was
 *      `overflow-hidden` with a 36px `min-w` per segment, which silently
 *      CLIPS everything past about nine parts on a phone. Five parts never
 *      reaches it.
 *
 *  ⚠️  EXACTLY ONE PART CAN BE "RUNNING", AND THAT IS NOT A LIMITATION TO
 *      WORK AROUND. `stateOf` is
 *
 *          endsAt <= now ? done : startsAt <= now ? now : ahead
 *
 *      over windows derived from the class start plus the durations before
 *      each part (119). They are sequential and non-overlapping, so "4 in
 *      progress" is not a state this model can hold — asked for, and worth
 *      saying rather than faking with overlapping times the product would
 *      never generate.
 *
 *  ⚠️  TIMES ARE WRITTEN RELATIVE TO THE SEED EPOCH, not to `Date.now()`.
 *      `mock-data/.seed-epoch` is the anchor and `refresh-seed-clock.mjs`
 *      shifts every ISO instant in `mock-data/` together. A literal
 *      "now - 210 minutes" would be correct for one afternoon and wrong
 *      for every run after it.
 *
 *      Start = epoch − 210 min, parts of 60 min:
 *          part 1  −210 → −150   done
 *          part 2  −150 →  −90   done
 *          part 3   −90 →  −30   done
 *          part 4   −30 →  +30   RUNNING
 *          parts 5-12            still to come
 *
 *  ⚠️  THE PARTS SUM TO THE WHOLE PRICE, on purpose. 12 x ₹150 = ₹1,800.
 *      The parts-vs-whole gap already has a fixture (…0009, ₹98 over) and
 *      its own probe; this one exists to photograph the TIMELINE, so it
 *      must not also trip the pricing disclosure and make the shot about
 *      two things.
 *
 *  Idempotent: re-running replaces this session's rows rather than adding
 *  a second copy. `mock-data/` is a hand-built dataset and a script that
 *  appends blindly is how it rots.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DATA = join(process.cwd(), "mock-data");
const SESSION = "11111111-1111-4111-8111-000000000017";
const MENTOR = "00000000-0000-0000-0000-000000000002";  // Anita Qualifier
const T0 = "2026-01-01T00:00:00.000Z";                  // "has always existed"

const epoch = new Date(readFileSync(join(DATA, ".seed-epoch"), "utf8").trim());
const at = (minutes) => new Date(epoch.getTime() + minutes * 60_000).toISOString();

const PARTS = 12;
/**
 * ⚠️  40, NOT 60, AND THE CONSTRAINT IS WHY. `sessions.duration_minutes` is
 *     `check (duration_minutes between 10 and 480)` (014), so twelve
 *     60-minute parts sum to 720 and the row is REJECTED. The pglite
 *     loader said so in one line —
 *
 *       skipped sessions: row rejected: new row for relation "sessions"
 *       violates check constraint "sessions_duration_minutes_check"
 *
 *     — and the only symptom in the product was a 404 on the new class.
 *     12 x 40 = 480 lands exactly on the ceiling, which also documents it.
 */
const PART_MINUTES = 40;
const PART_PAISE = 15_000;                              // ₹150
const START_OFFSET = -(3 * PART_MINUTES + PART_MINUTES / 2);  // −210: 3 done, 1 running

/* ── csv helpers ──────────────────────────────────────────────────────── */

const quote = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * Replace every row whose `key` column equals `id`, then append `rows`.
 * Header order is taken from the file, so a column added by a later
 * migration is written in the right place rather than positionally.
 */
function rewrite(file, key, id, rows) {
  const path = join(DATA, file);
  const text = readFileSync(path, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const header = lines[0];
  const cols = header.replace(/^﻿/, "").split(",").map((c) => c.replace(/^"|"$/g, ""));
  const at = cols.indexOf(key);
  if (at < 0) throw new Error(`${file}: no "${key}" column in ${header}`);

  const kept = lines.slice(1).filter((l) => {
    if (l.trim() === "") return false;
    // Good enough for these files: the key column is a uuid with no commas.
    const cells = l.split(",");
    return (cells[at] ?? "").replace(/^"|"$/g, "") !== id;
  });

  const added = rows.map((r) => cols.map((c) => quote(r[c])).join(","));
  writeFileSync(path, [header, ...kept, ...added].join(eol) + eol, "utf8");
  return { removed: lines.length - 1 - kept.length, added: added.length };
}

/* ── the session ──────────────────────────────────────────────────────── */

const report = [];

report.push(["sessions", rewrite("sessions.csv", "id", SESSION, [{
  id: SESSION,
  campaign_id: "",
  mentor_id: MENTOR,
  // No state or count in the title or description (outside review, 12 Oct):
  // the page shows "6 of 12 parts done" from data, and prose that says
  // "three parts have finished" goes stale the moment the next one does.
  title: "SSC CGL Quant Sprint",
  vertical_key: "ssc",
  description:
    "Twelve parts of SSC CGL quant, back to back. Join from wherever the class " +
    "has reached; you pay only for the parts still to come.",
  price_paise: String(PARTS * PART_PAISE),
  mode: "video",
  language: "en",
  scheduled_at: at(START_OFFSET),
  duration_minutes: String(PARTS * PART_MINUTES),
  timezone: "Asia/Kolkata",
  floor_learners: "3",
  capacity: "20",
  status: "live",
  meeting_link: "",
  completed_at: "",
  cancelled_reason: "",
  created_at: T0,
  updated_at: T0,
  series_id: "",
  series_index: "",
  engagement_kind: "",
  advisory_request_id: "",
  experience_type: "",
  visibility: "public",
}])]);

/* ── the twelve parts ─────────────────────────────────────────────────── */

const TITLES = [
  "Number system and simplification",
  "Percentages, profit and loss",
  "Ratio, proportion and averages",
  "Time, speed and distance",          // the running one
  "Time and work",
  "Simple and compound interest",
  "Algebra — equations and identities",
  "Geometry — triangles and circles",
  "Mensuration — 2D and 3D",
  "Trigonometry essentials",
  "Data interpretation",
  "Full-length timed mock",
];

const chapters = TITLES.map((title, i) => ({
  id: `cccc0017-cccc-4ccc-8ccc-${String(i + 1).padStart(12, "0")}`,
  session_id: SESSION,
  title: `Part ${i + 1} — ${title}`,
  description: i === 3 ? "Running right now — the part a late joiner walks into." : "",
  sort_order: String(i + 1),
  price_paise: String(PART_PAISE),
  duration_minutes: String(PART_MINUTES),
  created_at: T0,
}));
report.push(["session_chapters", rewrite("session_chapters.csv", "session_id", SESSION, chapters)]);

/* ── people already in it, so "seats left" is a real number ───────────── */

const JOINED = [
  "00000000-0000-0000-0000-000000000001",
  "00000000-0000-0000-0000-000000000004",
  "00000000-0000-0000-0000-000000000006",
  "00000000-0000-0000-0000-000000000008",
];
report.push(["session_participants", rewrite("session_participants.csv", "session_id", SESSION,
  JOINED.map((user_id, i) => ({
    session_id: SESSION, user_id, seat_status: "confirmed",
    attended: "true", joined_at: at(START_OFFSET - 60 - i), enrolled_at: T0,
  })))]);

/*
 * ── and joining is OPEN, or the bar renders read-only ─────────────────
 *
 * ⚠️  WITHOUT THIS THE SHOT IS OF THE WRONG THING. `milestonesJoinable` is
 *     `startsInFuture || joinWindowOpen`, and this class started three
 *     hours ago — so with no window the page says "joining is closed right
 *     now" and the part-picking controls the fixture exists to show never
 *     render.
 */
report.push(["session_join_windows", rewrite("session_join_windows.csv", "session_id", SESSION, [{
  id: "99999017-9999-4999-8999-000000000001",
  session_id: SESSION,
  /*
   * ⚠️  'auto', NOT 'late_join'. 043 is
   *     `check (mode in ('auto','manual'))` and the invented value was
   *     silently dropped — `verify:csv` reported it as
   *     `session_join_windows  csv=1  db=0`, which is exactly the check
   *     that exists for a fixture that looks written and is not loaded.
   *     'auto' admits without approval, which is what this shot needs.
   */
  mode: "auto",
  opens_at: at(START_OFFSET),
  closes_at: at(START_OFFSET + PARTS * PART_MINUTES),
  created_by: MENTOR,
  created_at: T0,
  updated_at: T0,
}])]);

/* ── say what happened ────────────────────────────────────────────────── */

console.log(`\nseed epoch ${epoch.toISOString()}`);
console.log(`class starts ${at(START_OFFSET)} (epoch ${START_OFFSET} min)\n`);
for (const [file, r] of report) {
  console.log(`  ${file.padEnd(22)} −${r.removed} +${r.added}`);
}
console.log(`\n  ${SESSION}`);
console.log(`  ${PARTS} parts x ${PART_MINUTES} min at ₹${PART_PAISE / 100} = ₹${(PARTS * PART_PAISE) / 100} whole`);
console.log(`  expected states: 3 done · 1 running · ${PARTS - 4} still to come\n`);
