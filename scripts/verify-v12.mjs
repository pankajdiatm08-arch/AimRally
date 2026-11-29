#!/usr/bin/env node
/** Dependency-free V12 contracts for low-cost identity/channels, embedded
 * RealtimeKit media, hard cost control and privacy-safe partner discovery.
 * Complements—not replaces—typecheck, unit, browser and real-provider tests.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const root = process.cwd();
const read = (path) => { const full=join(root,path); return existsSync(full)?readFileSync(full, "utf8"):""; };
let total = 0; let failed = 0;
function expect(label, condition, detail = "") {
  total++;
  if (condition) console.log(`ok  ${label}`);
  else { failed++; console.error(`ERR ${label}${detail ? ` — ${detail}` : ""}`); }
}
function walk(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next", ".open-next", ".git", ".budget-release"].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

const required = [
  "supabase/migrations/084_low_cost_channels_and_realtimekit.sql",
  "supabase/migrations/085_partner_local_demand_radar.sql",
  "supabase/migrations/086_realtimekit_budget_guard.sql",
  "supabase/migrations/087_live_provider_mapping_service_boundary.sql",
  "supabase/migrations/088_feature_flag_truth_alignment.sql",
  "src/app/api/support/fallback/route.ts",
  "src/app/api/admin/media-budget/route.ts",
  "src/app/admin/media-budget/page.tsx",
  "src/app/admin/media-budget/MediaBudgetControl.tsx",
  "src/app/mentor/local-opportunities/page.tsx",
  "src/app/sessions/[id]/live/realtimekit/RealtimeKitEmbed.tsx",
  "src/lib/db/repositories/partnerLocalDiscovery.ts",
  "docs/FEATURE_FLAG_COVERAGE.md",
  "docs/V12_LOW_COST_CHANNELS.md",
  "docs/V12_MEDIA_ARCHITECTURE.md",
  "docs/V12_FINAL_REVIEW.md",
];
for (const file of required) expect(`required V12 file: ${file}`, existsSync(join(root, file)));

const migration84 = read(required[0]);
const migration85 = read(required[1]);
const migration86 = read(required[2]);
const migration87 = read(required[3]);
const migration88 = read(required[4]);
const seed = read("src/lib/db/mock/store.ts");
const mockRpc = read("src/lib/db/mock/rpc.ts");
const authBrowser = read("src/lib/auth/browser.ts");
const authCallback = read("src/app/auth/callback/route.ts");
const login = read("src/app/login/LoginForm.tsx");
const notifications = read("src/lib/notifications/service.ts");
const channel = read("src/lib/notifications/channel.ts");
const fallback = read("src/app/api/support/fallback/route.ts");
const liveProvider = read("src/lib/live/index.ts");
const liveRoute = read("src/app/api/sessions/[id]/live/route.ts");
const livePage = read("src/app/sessions/[id]/live/page.tsx");
const liveAccess = read("src/lib/live/access.ts");
const budgetRepo = read("src/lib/db/repositories/liveDelivery.ts");
const localPage = read("src/app/mentor/local-opportunities/page.tsx");
const localRoute = read("src/app/api/mentor/local-opportunities/route.ts");
const envExample = read(".env.budget.cloudflare.example");
const preflight = read("scripts/preflight.mjs");
const budgetVerifier = read("scripts/verify-budget-deployment.mjs");
const featureDocs = read("docs/FEATURE_FLAG_COVERAGE.md");

const flags = [
  "enableAnyEmailLogin", "enableGoogleLogin", "enableMicrosoftLogin", "enablePhoneOtpLogin",
  "enableEmailNotifications", "enableWhatsAppNotifications", "enableFormSubmitContactFallback",
  "enableCloudflareRealtimeKit", "enableLiveVideo", "enableLiveAudio", "enableLiveTextFallback",
  "enableLiveProviderFallback", "enableLowBandwidthMode", "enableR2MediaStorage",
  "enableNearbyPartnerDiscovery",
];
for (const flag of flags) {
  expect(`${flag} exists in migration`, migration84.includes(`'${flag}'`));
  expect(`${flag} exists in mock seed`, seed.includes(`key: "${flag}"`));
}
expect("R2 media switch remains visibly disconnected", migration84.includes("'enableR2MediaStorage'") && /enableR2MediaStorage[\s\S]{0,700}false\s*\)/.test(migration84) && seed.includes('key: "enableR2MediaStorage"') && seed.includes("is_connected: false"));

expect("feature resolution supports master user override and audiences", migration84.includes("feature_flag_for_user") && migration84.includes("master_off") && migration84.includes("user_override") && migration84.includes("learner_enabled") && migration84.includes("mentor_enabled"));
expect("background resolver is restricted", migration84.includes("v_caller is distinct from p_user_id") && migration84.includes("service_role") && migration84.includes("has_scope('platform')"));
expect("feature documentation names global learner partner anonymous and per-user controls", ["Master/global", "Learner audience", "Learning Partner audience", "Anonymous audience", "Per-user override"].every((text) => featureDocs.includes(text)));
expect("security invariants are not toggleable", featureDocs.includes("must never be feature-gated away") && featureDocs.includes("mandatory full refund") && featureDocs.includes("webhook signature"));
expect("legacy non-runtime switches are truth-aligned", ["enableEscrow", "enableTopics", "enableAutoRefunds", "enableCommitmentLimits", "enableIdentityFlags", "enableVolumeTiers", "enableTopicModeration"].every((key) => migration88.includes(`where key = '${key}'`)) && migration88.includes("is_connected = false"));
expect("connected feature flags have a source coverage gate", existsSync(join(root, "scripts/verify-feature-flags.mjs")) && Boolean(JSON.parse(read("package.json")).scripts?.["verify:flags"]));

expect("Microsoft OAuth uses Supabase Azure provider", authBrowser.includes('signInWithOAuthProvider("azure"') && login.includes("Microsoft"));
expect("auth callback applies provider-specific flags", authCallback.includes("enableAnyEmailLogin") && authCallback.includes("enableGoogleLogin") && authCallback.includes("enableMicrosoftLogin"));
expect("phone OTP login has a server-side release control", walk(join(root, "src/app/api/auth"), (f) => f.endsWith("route.ts")).some((f) => readFileSync(f, "utf8").includes("enablePhoneOtpLogin")));

expect("notification delivery resolves the recipient flag", notifications.includes("flagForUser") && notifications.includes("enableEmailNotifications") && notifications.includes("enableWhatsAppNotifications"));
expect("disabled delivery falls back to in-app", channel.includes("availability") && channel.includes('return "in_app"'));
expect("notification channel tests cover delivery availability", read("src/lib/notifications/channel.test.ts").includes("email: false") && read("src/lib/notifications/channel.test.ts").includes("whatsapp: false") && read("src/lib/notifications/channel.test.ts").includes("in_app"));

expect("FormSubmit is flag-gated", fallback.includes("enableFormSubmitContactFallback"));
expect("FormSubmit endpoint is strict HTTPS allowlist", fallback.includes("https:") && fallback.includes("formsubmit.co") && fallback.includes("www.formsubmit.co"));
expect("FormSubmit never receives account/payment context", fallback.includes("Do not include") || (fallback.includes("password") && fallback.includes("cvv") && fallback.includes("otp") && fallback.includes("secret")));
expect("FormSubmit has timeout and redirect refusal", (fallback.includes("AbortSignal.timeout") || (fallback.includes("AbortController") && fallback.includes("setTimeout") && fallback.includes("controller.abort"))) && fallback.includes('redirect: "error"'));

expect("RealtimeKit provider uses official API path", liveProvider.includes("/realtime/kit/") && liveProvider.includes("/meetings"));
expect("RealtimeKit participants are pseudonymous and tokens are not stored", liveProvider.includes("realtimeKitCustomParticipantId") && migration84.includes("The token is deliberately absent"));
expect("provider participant mapping is direct-access denied", migration87.includes("live_provider_participants_service_only") && migration87.includes("using (false)") && migration87.includes("with check (false)"));
expect("provider participant mapping is accessed only after user-scoped authorization", liveRoute.includes("const data = store()") && liveAccess.includes("const providerData = serviceStore()") && liveAccess.includes("providerParticipant"));
expect("stored provider participant token is never projected", !migration84.includes("participant_token") && !migration87.includes("participant_token"));
expect("RealtimeKit embed removes token fragment from the address", read("src/app/sessions/[id]/live/realtimekit/RealtimeKitEmbed.tsx").includes("history.replaceState") && read("src/app/sessions/[id]/live/realtimekit/RealtimeKitEmbed.tsx").includes("sessionStorage"));
expect("live access enforces video audio text and provider flags", ["enableCloudflareRealtimeKit", "enableLiveVideo", "enableLiveAudio", "enableLiveTextFallback"].every((flag) => liveAccess.includes(flag)));
expect("low-bandwidth flag controls an audio-first user preference", liveAccess.includes("enableLowBandwidthMode") && livePage.includes("LowBandwidthControl") && existsSync(join(root, "src/app/sessions/[id]/live/LowBandwidthControl.tsx")) && read("src/lib/live/mediaPolicy.test.ts").includes("audio-first"));
expect("provider fallback preserves in-product text room", liveProvider.includes("mockProvider") && liveProvider.includes("cloudflare_realtimekit") && liveAccess.includes("enableLiveProviderFallback") && liveAccess.includes("textTicket"));
expect("auto fallback never silently uses public meet.jit.si", liveProvider.includes("Never silently move a private class onto the public meet.jit.si") && liveProvider.includes("process.env.JITSI_HOST") && !liveProvider.includes('process.env.JITSI_HOST || "meet.jit.si"'));
expect("auto pre-open copy reports the guaranteed private fallback", liveProvider.includes('return configured === "auto" ? mockProvider : providerFor(configured)'));
expect("RealtimeKit recording capability remains honest until export is connected", liveProvider.includes("connected that provider workflow") && /driver:\s*"cloudflare_realtimekit"[\s\S]{0,300}canRecord:\s*false/.test(liveProvider));

expect("database media ceiling is serialized", migration86.includes("pg_advisory_xact_lock") && migration86.includes("monthly_budget_microusd"));
expect("budget reserves full scheduled duration and reconnect is idempotent", migration86.includes("v_session.duration_minutes") && migration86.includes("existing_reservation") && migration86.includes("unique (session_id, provider, user_id)"));
expect("budget degrades video to audio to text", migration86.includes("video_budget_soft_or_hard_limit") && migration86.includes("monthly_media_budget_reached"));
expect("live access asks database before issuing metered token", liveAccess.includes("reserveRealtimeKitBudget") && liveAccess.indexOf("reserveRealtimeKitBudget") < liveAccess.indexOf("joinLiveRoom(input.room.provider"));
expect("mock mirrors media budget tables and RPCs", seed.includes('"media_budget_settings"') && seed.includes('"media_usage_reservations"') && mockRpc.includes("reserveRealtimeKitBudget") && mockRpc.includes("adminSetMediaBudget"));
expect("admin can see and audit media budget", budgetRepo.includes("mediaBudgetSnapshot") && budgetRepo.includes("setMediaBudget") && migration86.includes("media.budget_updated") && existsSync(join(root, "src/app/admin/media-budget/page.tsx")));
expect("budget environment defaults to safe text room", envExample.includes("LIVE_PROVIDER=mock") && envExample.includes("BUDGET_LIVE_VIDEO_COST_ACCEPTED=false"));
expect("preflight validates RealtimeKit credentials and presets", ["CLOUDFLARE_REALTIMEKIT_APP_ID", "CLOUDFLARE_REALTIMEKIT_API_TOKEN", "CLOUDFLARE_REALTIMEKIT_HOST_PRESET", "CLOUDFLARE_REALTIMEKIT_GUEST_PRESET"].every((key) => preflight.includes(key)));

expect("Learning Partner local discovery is explicit opt-in", migration85.includes("p_consent") && migration85.includes("p_enabled") && localPage.includes("enableNearbyPartnerDiscovery"));
expect("local radar requires verified partner", migration85.includes("is_verified_mentor") && mockRpc.includes("isVerifiedMentor"));
expect("local radar does not project learner identity or exact counts", migration85.includes("demand_band") && migration85.includes("identities and exact counts are intentionally hidden") && !/returns table\([\s\S]{0,400}learner_id/i.test(migration85));
expect("local radar supports online and in-person modes", migration85.includes("accepts_online") && migration85.includes("accepts_in_person") && localRoute.includes("acceptsOnline") && localRoute.includes("acceptsInPerson"));

const allSource = walk(join(root, "src"), (f) => [".ts", ".tsx"].includes(extname(f))).map((f) => readFileSync(f, "utf8")).join("\n");
expect("no Neon runtime dependency or split source of truth", !/from ["']@neondatabase\//.test(allSource) && !/NEON_DATABASE_URL/.test(allSource));
expect("Google Sheets is not used as media storage", !/sheets\.googleapis\.com|Google Sheets.*recording/i.test(allSource));
expect("V12 media rationale rejects premature sharding", read("docs/V12_MEDIA_ARCHITECTURE.md").includes("Why no database sharding or Neon"));

const pkg = JSON.parse(read("package.json"));
expect("verify:v12 package script exists", Boolean(pkg.scripts?.["verify:v12"]));

console.log(`\n${total - failed}/${total} V12 low-cost channel/media contracts passed.`);
process.exit(failed ? 1 : 0);
