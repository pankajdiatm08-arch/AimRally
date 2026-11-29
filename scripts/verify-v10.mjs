#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const ROOT = process.cwd();
let checks = 0;
let failures = 0;
const ok = (label) => { checks++; console.log(`ok  ${label}`); };
const fail = (label, detail = "") => { checks++; failures++; console.error(`ERR ${label}${detail ? ` — ${detail}` : ""}`); };
const expect = (label, condition, detail = "") => condition ? ok(label) : fail(label, detail);
const read = (path) => readFileSync(join(ROOT, path), "utf8");

function walk(dir, predicate, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    if (["node_modules", ".next", ".git", "review-data"].includes(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, predicate, acc);
    else if (predicate(full)) acc.push(full);
  }
  return acc;
}

const srcFiles = walk(join(ROOT, "src"), (file) => [".ts", ".tsx"].includes(extname(file)));
const migrations = walk(join(ROOT, "supabase", "migrations"), (file) => file.endsWith(".sql"));
const sql = migrations.map((file) => readFileSync(file, "utf8")).join("\n");
const mockSeed = read("src/lib/db/mock/store.ts");
const mockRpc = read("src/lib/db/mock/rpc.ts");
const validation = read("src/lib/api/validation.ts");

// ── User-reported regression fixes ───────────────────────────────────
const unionBlock = validation.slice(validation.indexOf("export const cohortSpaceMutationSchema"), validation.indexOf("export const replyToReviewSchema"));
expect("cohort discriminated union members remain plain objects", unionBlock.includes("z.discriminatedUnion") && unionBlock.includes("]).superRefine("));
const cohortMemberDeclarations = ["cohortPostSchema", "cohortReplySchema", "cohortNoteSchema", "cohortModerationSchema"].map((name) => {
  const start = validation.indexOf(`export const ${name}`);
  const end = validation.indexOf("export const ", start + 13);
  return validation.slice(start, end === -1 ? validation.length : end);
});
expect("cohort refinement is applied to the union, not a member", cohortMemberDeclarations.every((block) => !block.includes(".superRefine(")));
const advisorySql = read("supabase/migrations/052_partner_advisory.sql");
expect("advisory database content guard exists", advisorySql.includes("advisory_content_flagged"));
expect("advisory creation calls database content guard", /create_advisory_request[\s\S]*advisory_content_flagged\(p_title\)[\s\S]*advisory_content_flagged\(p_context_summary\)/.test(advisorySql));
expect("advisory acceptance checks partner note in database", /accept_advisory_request[\s\S]*advisory_content_flagged\(p_partner_note\)/.test(advisorySql));
expect("real advisory RPC refuses self-dealing", /accept_advisory_request[\s\S]*learner_id\s*=\s*v_uid[\s\S]*cannot accept your own request/i.test(advisorySql));
expect("mock advisory RPC refuses self-dealing", mockRpc.includes("request.learner_id === uid") && mockRpc.includes("cannot accept your own request"));
expect("declined advisory writes an audit event in SQL", /decline_advisory_request[\s\S]*advisory\.declined/.test(advisorySql));
expect("declined advisory writes an audit event in mock", /function declineAdvisoryRequest[\s\S]*advisory\.declined/.test(mockRpc));
const partnerLiteralOffenders = srcFiles.filter((file) => {
  const rel = relative(ROOT, file).replaceAll("\\", "/");
  if (rel === "src/config/terminology.ts" || rel.endsWith(".test.ts") || rel.endsWith(".test.tsx")) return false;
  const text = readFileSync(file, "utf8");
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return /["'`]Learning Partners?["'`]/.test(withoutComments);
});
expect("user-facing Learning Partner label has no hardcoded runtime literals", partnerLiteralOffenders.length === 0, partnerLiteralOffenders.map((f) => relative(ROOT, f)).join(", "));

// ── Pre-join Q&A and attention protection ────────────────────────────
const prejoinSql = read("supabase/migrations/065_prejoin_questions_and_transparency.sql");
const questions = read("src/components/sessions/Questions.tsx");
expect("pre-join questions have a dedicated feature flag", prejoinSql.includes("enablePreJoinQuestions") && mockSeed.includes('key: "enablePreJoinQuestions"'));
expect("prospective questions are rate limited", prejoinSql.includes("prejoin_question_minute") && prejoinSql.includes("prejoin_question_day"));
expect("pre-join question caps are concurrency-safe", prejoinSql.includes("pg_advisory_xact_lock") && prejoinSql.includes("prejoin-question:"));
expect("pre-join questions cap unanswered attention", prejoinSql.includes("OPEN_QUESTION_LIMIT") && prejoinSql.includes("max_open_per_learner"));
expect("pre-join questions cap total visible load", prejoinSql.includes("QUESTION_CAP_REACHED") && prejoinSql.includes(">= 100"));
expect("questions block contact links and repeated-character spam", prejoinSql.includes("question_content_flagged") && prejoinSql.includes("whatsapp") && prejoinSql.includes("\\1{14,}"));
expect("duplicate question fingerprint is stored and checked", prejoinSql.includes("body_fingerprint") && prejoinSql.includes("DUPLICATE_QUESTION"));
expect("question direct reads are closed", prejoinSql.includes("questions_no_direct_access") && prejoinSql.includes("question_votes_no_direct_access") && (prejoinSql.match(/using \(false\)/g) ?? []).length >= 2);
expect("public projection hides prospective learner identity", prejoinSql.includes("when q.question_kind='pre_join' then null") && prejoinSql.includes("when q.asked_by=v_uid then q.asked_by") && prejoinSql.includes("else null"));
expect("creator can close and moderate pre-join Q&A", prejoinSql.includes("set_prejoin_questions") && prejoinSql.includes("moderate_session_question"));
expect("question votes use an explicit retry-safe desired state", prejoinSql.includes("p_voted boolean default null") && prejoinSql.includes("New application clients") && questions.includes("!question.voted"));
expect("question release flags are enforced in database projections and mutations", prejoinSql.includes("v_questions_enabled") && prejoinSql.includes("v_prejoin_enabled") && prejoinSql.includes("q.question_kind<>'pre_join' or v_prejoin_enabled"));
expect("session page renders prospective question workflow", questions.includes("Ask before you join") && questions.includes("unanswered questions per class") && questions.includes("Pre-join questions"));
expect("pre-join Q&A API routes exist", [
  "src/app/api/sessions/[id]/questions/prejoin/route.ts",
  "src/app/api/sessions/[id]/questions/settings/route.ts",
].every((path) => existsSync(join(ROOT, path))));
expect("pre-join Q&A has unit and component coverage", existsSync(join(ROOT, "src/lib/db/mock/v10Features.test.ts")) && existsSync(join(ROOT, "src/components/sessions/Questions.component.test.tsx")));

// ── Privacy-first nearby learning circles ────────────────────────────
const circleSql = read("supabase/migrations/066_learning_circles.sql");
const circleUi = read("src/app/circles/LearningCirclesClient.tsx");
expect("learning circles are feature flagged and default off", circleSql.includes("enableLearningCircles',false") && mockSeed.includes('key: "enableLearningCircles", enabled: false'));
expect("learning circles require explicit adult opt-in", circleSql.includes("ADULT_CONFIRMATION_REQUIRED") && circleUi.includes("I am 18 or older"));
expect("learning circles store no GPS coordinates", !/\b(latitude|longitude|lat|lng|geography|geometry)\b/i.test(circleSql));
expect("learning circles refuse off-platform contact", circleSql.includes("circle_text_flagged") && circleSql.includes("OFFPLATFORM_CONTACT_NOT_ALLOWED"));
expect("matching requires shared city topic language and mode", ["me.city_code=peer.city_code", "me.topic_slugs && peer.topic_slugs", "me.languages && peer.languages", "me.online_ok and peer.online_ok"].every((part) => circleSql.includes(part)));
expect("one-sided circle interest stays private", circleSql.includes("status in ('pending','matched','declined','withdrawn')") && circleUi.includes("Interest stays private until both learners choose it"));
expect("matches require reciprocal matched rows", circleSql.includes("r.status='matched'") && circleSql.includes("i.status='matched'"));
expect("circle mutual-interest and opt-out races are serialised", (circleSql.match(/learning-circle-user:/g) ?? []).length >= 5 && circleSql.includes("least(v_uid::text,p_peer_id::text)"));
expect("same-area-only is a real coarse filter, not fake kilometre precision", circleSql.includes("me.radius_km > 5 and peer.radius_km > 5") && circleUi.includes("Same area only"));
expect("blocks are enforced in candidate and match projections", (circleSql.match(/is_blocked_between/g) ?? []).length >= 3);
expect("opting out withdraws pending and matched relationships", circleSql.includes("status='withdrawn'") && circleSql.includes("status in ('pending','matched')"));
expect("candidate and match projections do not reveal free-text area", !/returns table \([\s\S]{0,180}area_label/.test(circleSql.slice(circleSql.indexOf("list_learning_circle_candidates"))) && !circleUi.includes("match.areaLabel"));
/*
 * ⚠️  THIS USED TO REQUIRE THE LITERAL STRING "not a dating", AND THAT WAS
 *     THE WRONG THING TO PIN.
 *
 *     Two problems, and the second is the real one. First, a string match
 *     on copy fails on any rewording — it did, on a trim that changed
 *     nothing about the product. Second and worse, it FORCED the page to
 *     keep naming a comparison in order to deny it. Nobody arriving at an
 *     exam-prep study-partner page brings that frame with them; the
 *     disclaimer supplied it. The owner asked why the word was there at
 *     all, which is the right question, and the answer was "a contract
 *     required it".
 *
 *     A disclaimer is a claim. The four rules below are properties, and
 *     they are what actually make the feature safe: coarse location only,
 *     no direct channel, nothing revealed until interest is mutual, and
 *     the destination is an ordinary learning pool. Assert those, so the
 *     guard holds through a copy edit and stops dictating vocabulary.
 */
/*
 * ⚠️  COMMENTS ARE NOT UI, AND TESTING THE RAW FILE CONFUSED THE TWO.
 *
 *     The first version of the check below read the whole file, so the
 *     `{/* … *\/}` block in `LearningCirclesClient.tsx` that EXPLAINS why
 *     the dating comparison was removed tripped the rule forbidding it.
 *     The explanation has to name the thing it is explaining.
 *
 *     This is the second time today the same shape appeared — `codes.test.ts`
 *     read a SQL comment describing its own rule as a violation of it. Worth
 *     naming as a pattern: when a check scans source for the presence or
 *     absence of prose, it must first remove the prose that is addressed to
 *     developers, or documenting a rule becomes a way to break it.
 */
const withoutComments = (source) => source.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "");
const circleCopy = withoutComments(circleUi);
const circleStates = (re) => re.test(circleCopy);
expect(
  "circle UI states its safety rules as properties, not as a disclaimer",
  circleStates(/never calculates or reveals exact distance/i) &&
    circleStates(/no (?:gps or )?exact distance/i) &&
    circleStates(/no direct messaging/i) &&
    circleStates(/interest is never one-sided|never one-sided|until both learners choose/i) &&
    circleStates(/learning purpose only/i),
);
expect(
  "circle UI does not invoke a dating comparison in order to deny it",
  !/\bdating\b/i.test(circleCopy) && !/\bswip(?:e|ing)\b/i.test(circleCopy),
);
expect("learning circles have a complete page and API vertical slice", existsSync(join(ROOT, "src/app/circles/page.tsx")) && existsSync(join(ROOT, "src/app/api/learning-circles/profile/route.ts")) && existsSync(join(ROOT, "src/lib/db/repositories/learningCircles.ts")));
const circleCandidatesRoute = read("src/app/api/learning-circles/candidates/route.ts");
expect("invalid circle candidate limits fall back instead of forwarding NaN", circleCandidatesRoute.includes("Number.isInteger(requestedLimit)") && circleCandidatesRoute.includes(": 24"));
expect("circle profile changes refresh profile candidates and matches in place", circleUi.includes("reloadCircleData") && circleUi.includes("setProfile(nextProfile)") && circleUi.includes("setCandidates(candidateData.candidates") && circleUi.includes("setMatches(matchData.matches"));

// ── Vocational tracks, trust and retention strategy ──────────────────
const vocationalSql = read("supabase/migrations/067_vocational_learning_tracks.sql");
const vocationalPage = read("src/app/vocational/page.tsx");
expect("vocational learning is feature flagged and default off", vocationalSql.includes("enableVocationalLearning") && vocationalSql.includes("false"));
expect("solar fitter field-service and gig-worker tracks are seeded", ["solar_technician", "industrial_fitter", "field_service", "gig_worker_readiness"].every((key) => vocationalSql.includes(key)));
expect("database refuses vocational creation while gate is off", vocationalSql.includes("raise exception 'FEATURE_DISABLED'") && vocationalSql.includes("vocational_vertical_gate") && vocationalSql.includes("trg_vocational_session_gate"));
expect("vocational page makes no accreditation job or earnings promise", vocationalPage.includes("not a government licence or trade certificate") && vocationalPage.includes("must not promise employment, earnings") && vocationalPage.includes("readiness"));
expect("public trust centre exists behind its flag", existsSync(join(ROOT, "src/app/trust/page.tsx")) && mockSeed.includes('key: "enableTrustCentre"'));
expect("private learning passport exists behind its flag", existsSync(join(ROOT, "src/app/passport/page.tsx")) && mockSeed.includes('key: "enableLearningPassport"'));
expect("learning passport avoids public rank and loyalty currency", read("src/app/passport/page.tsx").includes("not a public rank, credit score or loyalty balance"));
expect("generic contest or lottery was not added", !mockSeed.includes('key: "enableContest"') && !existsSync(join(ROOT, "src/app/contests/page.tsx")));

// ── Media continuity, subtitles, responsive experience ───────────────
const player = read("src/app/sessions/[id]/RecordingPlayer.tsx");
const launcher = read("src/app/sessions/[id]/live/VideoRoomLauncher.tsx");
expect("recording progress is saved locally and server-side", player.includes("localStorage.setItem") && player.includes("/recording/progress"));
expect("recording resumes by freshness and preserves intentional rewind", player.includes("serverSavedAt") && player.includes("useLocalPosition") && player.includes("Zero is a meaningful local fact"));
expect("recording signed URL refreshes after reconnect", player.includes('addEventListener("online"') && player.includes("fetchRecording(position)"));
expect("successful recording refresh resets the bounded retry counter", /await fetchRecording\(position\);[\s\S]{0,260}retryCountRef\.current = 0;[\s\S]{0,120}setPlaybackFailed\(false\)/.test(player));
expect("subtitle language switch and WebVTT tracks are rendered", player.includes("selectedCaption") && player.includes("<track") && player.includes("Subtitles"));
expect("live room refreshes provider ticket after reconnect", launcher.includes("online") && launcher.includes("ticket") && launcher.includes("fresh"));
const demoRecording = read("src/lib/db/mock/seed-demo.ts");
expect("demo recording paths are bucket-relative", demoRecording.includes("`${S_RECORDED}/recording.mp4`") && !demoRecording.includes("`session-materials/${S_RECORDED}/recording.mp4`"));
const mediaDir = join(ROOT, "mock-data", "storage", "session-materials", "11111111-1111-4111-8111-000000000008");
for (const file of ["recording.mp4", "captions-en.vtt", "captions-hi.vtt"]) {
  const path = join(mediaDir, file);
  expect(`mock media fixture ${file} exists`, existsSync(path) && statSync(path).size > 20);
}
if (existsSync(join(mediaDir, "recording.mp4"))) {
  const header = readFileSync(join(mediaDir, "recording.mp4")).subarray(4, 12).toString("ascii");
  expect("mock recording is an MP4 container", header.includes("ftyp"));
}
const landing = read("src/components/landing/LearningNetworkBanner.tsx");
const mobileMenu = read("src/components/layout/MobileMenu.tsx");
const appLayout = read("src/app/layout.tsx");
expect("landing banner has mobile tablet and desktop responsive states", landing.includes("sm:") && landing.includes("lg:") && landing.includes("grid"));
/**
 * ⚠️  DO NOT PIN THE BREAKPOINT. THIS CONTRACT WENT STALE BY DOING SO.
 *
 *     It required `md:hidden`. The layout deliberately moved the desktop
 *     breakpoint from `md` to `lg` after the header overflowed on tablets —
 *     a correct product decision — and this check failed, so
 *     `verify:contracts` reported 80/81 and `release:check` went red over a
 *     change that was an improvement.
 *
 *     The guarantee worth holding is "there is a real menu, and it is hidden
 *     once the desktop nav appears", not which pixel width that happens at.
 *     Pinning the width turned a design choice into a build failure, which is
 *     how a suite stops describing the product it tests.
 */
expect("mobile navigation uses an explicit menu", mobileMenu.includes("aria-label=\"Open menu\"") && /\b(?:md|lg|xl):hidden\b/.test(appLayout) && appLayout.includes("<MobileMenu"));

// ── Test Lab, retained field data and feature contracts ──────────────
const testLab = read("src/lib/db/mock/testLab.ts");
expect("Test Lab lists retained review personas", testLab.includes("@review.mock.local") && testLab.includes("listTestPersonas"));
expect("mock storage honours isolated MOCK_DATA_DIR", read("src/lib/storage/local.ts").includes("process.env.MOCK_DATA_DIR"));
if (existsSync(join(ROOT, "review-data/2026-08-08-v10/journey-results.json"))) {
  const results = JSON.parse(read("review-data/2026-08-08-v10/journey-results.json"));
  expect("retained dataset contains ten fresh personas", Object.keys(results.personas ?? {}).length === 10);
  expect("retained Q&A proves spam duplicate and open-limit refusals", results.prejoin?.contactRefusal === "QUESTION_CONTENT_NOT_ALLOWED" && results.prejoin?.duplicateRefusal === "DUPLICATE_QUESTION" && results.prejoin?.openLimitRefusal === "OPEN_QUESTION_LIMIT");
  expect("retained circle journey produces one private mutual match", results.learningCircles?.reciprocalMatched === true && Array.isArray(results.learningCircles?.matches) && results.learningCircles.matches.length === 1);
  expect("retained advisory journey proves self-dealing and sensitive-content refusals", String(results.advisory?.selfDealingRefusal).includes("cannot accept your own") && results.advisory?.sensitiveContextRefusal === "SENSITIVE_CONTEXT");
  expect("retained media journey proves resume position and two subtitles", results.media?.positionSeconds === 7 && Array.isArray(results.media?.subtitleTracks) && results.media.subtitleTracks.length === 2);
}
const sitResultPath = join(ROOT, "review-data/2026-08-08-v10-sit/sit-results.json");

expect("V10 field specifications are registered", [
  "tests/features/prejoin-questions.feature",
  "tests/features/learning-circles.feature",
  "tests/features/vocational-learning.feature",
].every((path) => existsSync(join(ROOT, path))));

const newFlags = [
  "enablePreJoinQuestions", "enableLearningCircles", "enableVocationalLearning",
  "enableTrustCentre", "enableLearningPassport",
];
for (const flag of newFlags) {
  expect(`${flag} exists in migrations`, sql.includes(`'${flag}'`));
  expect(`${flag} exists in mock seed`, mockSeed.includes(`key: "${flag}"`));
  const runtime = srcFiles.some((file) => {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (rel.endsWith("src/lib/db/mock/store.ts")) return false;
    return readFileSync(file, "utf8").includes(flag);
  });
  expect(`${flag} is read by runtime code`, runtime);
}

// Static literal-route audit (same boundary as verify:native).
const pageFiles = walk(join(ROOT, "src", "app"), (file) => file.endsWith("page.tsx"));
const pages = new Set(pageFiles.map((file) => {
  let rel = relative(join(ROOT, "src", "app"), file).replaceAll("\\", "/");
  rel = rel === "page.tsx" ? "" : rel.replace(/\/page\.tsx$/, "");
  return rel ? `/${rel}` : "/";
}));
const hrefRe = /href\s*=\s*["'](\/[A-Za-z0-9_./-]*)["']/g;
const broken = [];
for (const file of srcFiles.filter((item) => item.endsWith(".tsx"))) {
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(hrefRe)) {
    const href = match[1].replace(/\/$/, "") || "/";
    if (href.startsWith("/api/") || href.includes("[") || href.includes(":")) continue;
    const exact = pages.has(href);
    const dynamic = [...pages].some((route) => new RegExp("^" + route.replace(/\/[[][^/]+[]]/g, "/[^/]+") + "$").test(href));
    if (!exact && !dynamic) broken.push(`${relative(ROOT, file)} -> ${href}`);
  }
}
expect("all literal internal links resolve", broken.length === 0, broken.slice(0, 8).join(", "));

console.log(`\n${checks - failures}/${checks} V10 source and retained-data contracts passed.`);
process.exit(failures ? 1 : 0);
