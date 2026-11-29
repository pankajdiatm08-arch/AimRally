#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const ROOT = process.cwd();
let failures = 0;
let checks = 0;
const ok = (label) => { checks++; console.log(`ok  ${label}`); };
const fail = (label, detail) => { checks++; failures++; console.error(`ERR ${label}${detail ? ` — ${detail}` : ""}`); };
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const expect = (label, condition, detail = "") => condition ? ok(label) : fail(label, detail);

function walk(dir, filter, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    if (["node_modules", ".next", ".git"].includes(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, filter, acc);
    else if (filter(full)) acc.push(full);
  }
  return acc;
}

const srcFiles = walk(join(ROOT, "src"), (file) => [".ts", ".tsx"].includes(extname(file)));
const srcText = srcFiles.map((file) => readFileSync(file, "utf8")).join("\n");
const migrationFiles = walk(join(ROOT, "supabase", "migrations"), (file) => file.endsWith(".sql"));
const sql = migrationFiles.map((file) => readFileSync(file, "utf8")).join("\n");
const mock = read("src/lib/db/mock/store.ts");

const flags = [
  "enableCareerAdvisory", "enablePlaybackResume", "enableMultilingualSubtitles",
  "enableNativeAnalytics", "enableAchievements", "enableSmartNextSteps",
  "enableOfflineLearning", "enableLmsConnectors", "enableCohortSpaces",
  "enableCohortCodePads", "enableCohortLeaderboard", "enableLearningNetworkBanner",
  "enableLiveReconnect",
];
for (const flag of flags) {
  expect(`flag ${flag} is migrated`, sql.includes(`'${flag}'`) || sql.includes(`\"${flag}\"`));
  expect(`flag ${flag} exists in mock seed`, mock.includes(`key: \"${flag}\"`));
  const runtimeMatches = srcFiles.filter((file) => {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (rel.endsWith("src/lib/db/mock/store.ts")) return false;
    return readFileSync(file, "utf8").includes(flag);
  });
  expect(`flag ${flag} is read by runtime code`, runtimeMatches.length > 0);
}

const advisoryService = read("src/lib/advisory/service.ts");
const advisoryForm = read("src/app/advisory/new/AdvisoryRequestForm.tsx");
const hardening = read("supabase/migrations/061_native_v9_hardening.sql");
expect("advisory requires explicit confidentiality acknowledgement", advisoryForm.includes("confidentialityAcknowledged") && sql.includes("ACKNOWLEDGEMENT_REQUIRED"));
expect("advisory has application sensitive-context guard", advisoryService.includes("DISALLOWED_SCOPE") && advisoryService.includes("SECRET_PATTERNS"));
expect("advisory has database sensitive-context backstop", hardening.includes("advisory_text_contains_sensitive_context") && hardening.includes("trg_validate_advisory_safe_text"));

const player = read("src/app/sessions/[id]/RecordingPlayer.tsx");
const recordingPanel = read("src/app/sessions/[id]/manage/RecordingPanel.tsx");
expect("recording resumes by timestamp freshness", player.includes("serverSavedAt") && player.includes("savedAt") && player.includes("useLocalPosition"));
expect("recording saves local and server progress", player.includes("localStorage.setItem") && player.includes("/recording/progress"));
expect("viewer can change subtitle language", player.includes("selectedCaption") && player.includes("<track") && player.includes("Subtitles"));
// The copy says "Subtitle files (.vtt)" since 9 Oct, not "WebVTT" (jargon);
// the accepted type is what proves the format.
expect("publisher supports multiple subtitle (.vtt) tracks", recordingPanel.includes("text/vtt") && recordingPanel.includes("captionTracks") && recordingPanel.includes("current.length >= 8"));

const videoLauncher = read("src/app/sessions/[id]/live/VideoRoomLauncher.tsx");
expect("live video refreshes provider ticket after reconnect", videoLauncher.includes("online") && videoLauncher.includes("fresh") && videoLauncher.includes("ticket"));
expect("live link-security copy is capability based", videoLauncher.includes("identityBound") && videoLauncher.includes("providerEnforcedExpiry"));

const serviceWorker = read("public/sw.js");
const encryptedStore = read("src/lib/offline/encryptedStore.ts");
const offlineBootstrap = read("src/components/platform/OfflineBootstrap.tsx");
expect("service worker excludes private and transactional routes", ["/api/", "/orders", "/checkout", "/support", "/admin", "/advisory", "/offline"].every((part) => serviceWorker.includes(part)));
expect("service worker never caches server-rendered HTML", serviceWorker.includes("No server-rendered HTML is cached") && !/const\s+SHELL\s*=\s*\[[^\]]*["\']\/["\'][^\]]*\]/s.test(serviceWorker));
expect("offline materials use non-extractable AES-GCM", encryptedStore.includes("AES-GCM") && encryptedStore.includes("false") && encryptedStore.includes("Non-extractable"));
expect("offline data is owner-bound and cleared on account change", encryptedStore.includes("ownerId") && offlineBootstrap.includes("clearOfflineMaterials") && offlineBootstrap.includes("offline-owner"));

const endpointPolicy = read("src/lib/integrations/endpointPolicy.ts");
const urlSafety = read("src/lib/integrations/urlSafety.ts");
const transport = read("src/lib/integrations/httpsTransport.ts");
const dispatch = read("src/lib/integrations/dispatch.ts");
expect("connector endpoints require public HTTPS", endpointPolicy.includes("must use HTTPS") && endpointPolicy.includes("public HTTPS host"));
expect("connector DNS answers are rechecked", urlSafety.includes("lookup") && urlSafety.includes("addresses.some"));
expect("connector transport pins resolved IP and disallows redirects", transport.includes("hostname: resolved.address") && transport.includes("servername: resolved.url.hostname") && !transport.includes("redirect" + "s:"));
expect("connector messages are HMAC signed and idempotent", dispatch.includes("createHmac") && dispatch.includes("X-MentorPool-Event-Id") && sql.includes("dedupe_key"));
expect("connector secrets are environment references, not database values", dispatch.includes("LMS_INTEGRATION_SECRET_") && sql.includes("secret_key_ref"));

const deployment = read("src/lib/config/deployment.ts");
const preflight = read("scripts/preflight.mjs");
expect("native deployment profile is explicit", deployment.includes('"native"') && deployment.includes('"managed"'));
expect("native preflight treats Razorpay as payment boundary", preflight.includes("Razorpay") && preflight.includes("PAYMENTS_REQUIRED"));
expect("native preflight permits in-app notifications and first-party analytics", preflight.includes("NOTIFICATION_PROFILE") && preflight.includes("NATIVE_ANALYTICS_ENABLED"));
expect("native production example exists", existsSync(join(ROOT, ".env.production.native.example")));

const analyticsSql = read("supabase/migrations/059_analytics_retention_and_privacy.sql");
expect("first-party analytics refuses PII in database", analyticsSql.includes("ANALYTICS_PII_REFUSED"));
expect("analytics retention is bounded and purgeable", analyticsSql.includes("between 30 and 730") && analyticsSql.includes("purge_product_events"));

const cohortSpace = read("src/app/cohorts/[id]/space/CohortSpace.tsx");
const leaderboard = read("src/app/cohorts/[id]/space/CohortLeaderboard.tsx");
expect("cohort code pad is plain text and never executed", cohortSpace.includes("never executed") && cohortSpace.includes("<code>"));
/*
 * ⚠️  THESE TWO ASSERT THE PROMISE, NOT THE PHRASING — AND THEY USED TO DO
 *     THE OPPOSITE, WHICH MADE THEM FAIL ON A COPY EDIT THAT BROKE NOTHING.
 *
 *     They matched the literal strings "explicitly opt in", "100 for each
 *     attended" and "Posts and replies earn no points". A copy pass
 *     rewrote the panel to "Opt-in only. 100 points per class attended, 25
 *     per attendance-backed certificate. Posts earn nothing, and there is
 *     no platform-wide rank." — every one of the four commitments still
 *     stated, and stated more clearly. Both contracts failed anyway.
 *
 *     That failure mode is worse than a miss. A contract that cries wolf on
 *     every wording change teaches the next person that the way to make it
 *     green is to weaken it, and eventually somebody weakens it past the
 *     point where it would catch the real thing: a leaderboard that quietly
 *     becomes opt-OUT, or starts paying points for posting.
 *
 *     So each clause is now a regex over the commitment it exists to
 *     protect. Deleting a disclosure still fails; rewording one does not.
 *     The scoring figure stays pinned to the NUMBER (100 … attend…),
 *     because "we award points for attendance" without the rate is exactly
 *     the vague version this contract was written to prevent.
 */
const states = (re) => re.test(leaderboard);
expect(
  "cohort leaderboard is private opt-in and transparent",
  states(/opt[-\s]?in/i) &&
    states(/100\s*points?\s*(?:per|for each)\s*(?:class\s*)?attend/i) &&
    states(/no platform-wide rank/i),
);
expect(
  "posts do not earn leaderboard points",
  sql.includes("Posts/replies earn nothing") &&
    states(/posts?(?:\s+and\s+replies)?\s+earn\s+(?:no\b|nothing)/i),
);

const terminology = read("src/config/terminology.ts");
expect("public partner terminology is centrally configurable", terminology.includes("NEXT_PUBLIC_PARTNER_LABEL") && terminology.includes("Learning Partner") && terminology.includes("Industry Advisor"));
expect("responsive first-party landing banner exists", existsSync(join(ROOT, "src/components/landing/LearningNetworkBanner.tsx")) && read("src/components/landing/LearningNetworkBanner.tsx").includes("sm:") && read("src/components/landing/LearningNetworkBanner.tsx").includes("lg:"));

// Static route contract: literal hrefs must point at a page route or be a
// dynamic/parameterised path. API routes are excluded by design.
const pageFiles = walk(join(ROOT, "src", "app"), (file) => file.endsWith("page.tsx"));
const pages = new Set(pageFiles.map((file) => {
  let rel = relative(join(ROOT, "src", "app"), file).replaceAll("\\", "/");
  rel = rel === "page.tsx" ? "" : rel.replace(/\/page\.tsx$/, "");
  rel = rel ? `/${rel}` : "/";
  return rel;
}));
const hrefRe = /href\s*=\s*["'](\/[A-Za-z0-9_./-]*)["']/g;
const broken = [];
for (const file of srcFiles.filter((item) => item.endsWith(".tsx"))) {
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(hrefRe)) {
    const href = match[1].replace(/\/$/, "") || "/";
    if (href.startsWith("/api/") || href.includes("[") || href.includes(":")) continue;
    const exact = pages.has(href);
    const dynamic = [...pages].some((route) => {
      const pattern = new RegExp("^" + route.replace(/\/[[][^/]+[]]/g, "/[^/]+") + "$");
      return pattern.test(href);
    });
    if (!exact && !dynamic) broken.push(`${relative(ROOT, file)} -> ${href}`);
  }
}
expect("static internal links resolve to application pages", broken.length === 0, broken.slice(0, 8).join(", "));

console.log(`\n${checks - failures}/${checks} native-v9 source contracts passed.`);
process.exit(failures ? 1 : 0);
