#!/usr/bin/env node
/**
 * V17 business/UI hardening contracts.
 *
 * These checks intentionally assert durable behaviour markers, not user-facing
 * copy. Runtime/unit/E2E tests remain the authority for execution; this script
 * prevents the wiring itself from disappearing between releases.
 */
import { existsSync, readFileSync } from "fs";

const read = (path) => existsSync(path) ? readFileSync(path, "utf8") : "";
const files = {
  fee: read("supabase/migrations/134_configurable_commission_rules.sql"),
  share: read("supabase/migrations/135_live_screen_share_control.sql"),
  feeApi: read("src/app/api/admin/commission-rules/route.ts"),
  feeUi: read("src/app/admin/commission/CommissionRulesConsole.tsx"),
  feeTest: read("src/lib/db/commissionRules.test.ts"),
  liveTrackBatch: read("supabase/migrations/136_live_track_mentor_signal_batch.sql"),
  liveAccess: read("src/lib/live/access.ts"),
  liveProvider: read("src/lib/live/index.ts"),
  liveApi: read("src/app/api/sessions/[id]/live/route.ts"),
  liveUi: read("src/app/sessions/[id]/live/VideoRoomLauncher.tsx"),
  liveTest: read("src/lib/live/provider.test.ts"),
  preflight: read("scripts/preflight.mjs"),
  liveTrack: read("src/lib/discovery/liveTrack.ts"),
  liveShelf: read("src/components/discovery/LiveTrackShelf.tsx"),
  root: read("src/app/page.tsx"),
  // The local filter moved into a client component (it applies as you type);
  // the page still owns the whole-network Search link it renders beside it.
  discover: read("src/app/discover/page.tsx") + read("src/app/discover/DiscoverFilter.tsx"),
  learnerHome: read("src/components/v16/LearnerHome.tsx"),
  css: read("src/app/globals.css"),
  sessionCard: read("src/components/sessions/SessionCard.tsx"),
  campaignCard: read("src/components/sessions/CampaignCard.tsx"),
  seriesCard: read("src/components/sessions/SeriesCard.tsx"),
  spinner: read("src/components/common/PageLoading.tsx"),
};

const checks = [];
const check = (label, pass) => checks.push({ label, pass: Boolean(pass) });
const hasAll = (text, ...needles) => needles.every((n) => text.includes(n));
const matches = (text, re) => re.test(text);

// Money policy: configurable, server-authoritative, auditable.
check("commission rule table is priority/effective-date driven", hasAll(files.fee, "create table public.platform_fee_rules", "priority", "effective_from", "effective_to"));
check("commission is capped at 30 percent in the database", files.fee.includes("fee_bps between 0 and 3000"));
check("below Rs 500 seed is 5 percent and upper bound is exclusive", matches(files.fee, /Low-ticket[^\n]*200,500[^\n]*50000/i) || hasAll(files.fee, "'Low-ticket", "200,500", "50000"));
check("amount-window rules use session price, not a partial late-join charge", hasAll(files.fee, "v_amount := v_session.price_paise", "temporary late-join residual"));
check("four-plus recurring series seed 20/10/5 is present", hasAll(files.fee, "Recurring series - first class", "2000", "Recurring series - second class", "1000", "Recurring series - later classes", "500"));
check("mentor cancellation/no-show risk override is 30 percent", hasAll(files.fee, "Prior mentor cancellation or no-show", "3000", "cancelled_or_no_show"));
check("commission supports session, mentor and vertical targeting", hasAll(files.fee, "session_id", "mentor_id", "vertical_key"));
check("commission honours global/listed mentor feature-flag targeting", hasAll(files.fee, "platform_fee_enabled_for_mentor", "feature_flag_user_overrides", "enablePlatformFee"));
check("payment order resolves fee inside Postgres instead of trusting caller bps", hasAll(files.fee, "p_platform_fee_bps is intentionally ignored", "platform_fee_quote_for_session(p_session_id,v_amount,now())"));
check("internal fee resolver is not directly executable by browser roles", hasAll(files.fee, "revoke all on function public.platform_fee_quote_for_session(uuid,int,timestamptz) from public,anon,authenticated", "revoke all on function public.platform_fee_enabled_for_mentor(uuid) from public,anon,authenticated"));
check("seat order resolves fee inside Postgres", hasAll(files.fee, "platform_fee_quote_for_session(p_session_id,v_session.price_paise,now())", "p_beneficiaries"));
check("orders snapshot commission bps and internal rule identity without leaking risk reasons", hasAll(files.fee, "platform_fee_bps", "platform_fee_rule_id", "Party-readable orders intentionally do not snapshot private rule names or incident reasons"));
check("commission admin API requires finance scope", hasAll(files.feeApi, 'requireScope("finance")', "savePlatformFeeRule", "retirePlatformFeeRule"));
check("commission console can add, edit and retire priority rules", hasAll(files.feeUi, "Add rule", "Priority (higher wins)", "Replace rule", "Retire"));
check("commission tests cover low-ticket, recurring, incident and caller-bypass cases", hasAll(files.feeTest, "below", "recurring", "no-show", "caller-supplied"));

// Screen sharing: both interactive roles, provider-enforced, safe fallback.
check("screen-share feature flag is seeded safe-off", hasAll(files.share, "enableLiveScreenShare", "false", "'none'"));
check("live access reads screen-share through normal feature targeting", hasAll(files.liveAccess, 'isEnabled("enableLiveScreenShare")', "screenShareEnabled"));
check("webinar audience and non-video modes cannot receive screen-share permission", hasAll(files.liveAccess, "!receiveOnly", 'mediaMode === "video_audio"'));
check("RealtimeKit uses distinct host and learner screen-share presets", hasAll(files.liveProvider, "CLOUDFLARE_REALTIMEKIT_SCREENSHARE_HOST_PRESET", "CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET"));
check("missing optional screen-share presets fall back to baseline no-share preset", hasAll(files.liveProvider, "screenShareRequested && !screenSharePreset", "mayShareScreen", "hostPreset", "guestPreset"));
check("reconnect updates participant preset before token refresh", hasAll(files.liveProvider, 'method: "PATCH"', "/participants/${encodeURIComponent(participantId)}/token"));
check("API/UI expose actual issued screen-share capability", hasAll(files.liveApi, "screenShareAvailable") && hasAll(files.liveUi, "screenShareAvailable"));
check("production preflight can require configured screen-share presets", hasAll(files.preflight, "LIVE_SCREEN_SHARE_REQUIRED", "CLOUDFLARE_REALTIMEKIT_SCREENSHARE_HOST_PRESET", "CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET"));
check("provider tests cover mentor+learner, webinar denial, missing preset and reconnect", hasAll(files.liveTest, "both mentor and learner", "webinar audience", "fails screen sharing closed", "updates a returning participant preset"));

// Live Track: relevance-first signed-in ranking, diversified anonymous shelf.
check("Live Track uses current field, explicit interests and past learning", hasAll(files.liveTrack, "learnerFocus", "getInterests", "listForLearner"));
check("Live Track mentor trust enrichment is a single narrow batch RPC", hasAll(files.liveTrackBatch, "live_track_mentor_signals", "get_public_mentor", "limit 30") && hasAll(files.liveTrack, "liveTrackSignals(mentorIds)"));
check("signed-in rank is explicit relevance -> approaching date -> mentor -> popularity", hasAll(files.liveTrack, "function relevantPriority", "relevanceScore", "scheduledAt.localeCompare", "mentorScore", "popularityScore"));
check("signed-in shelf fills with other-domain quality only after relevant supply", hasAll(files.liveTrack, "const relevant = scored", "const fallback = scored", "[...relevant, ...fallback]"));
check("anonymous shelf diversifies across broad domain categories", hasAll(files.liveTrack, "domainCategory", "byDomain", "verticalCategory"));
check("Live Track is horizontally scrollable and locally filterable", hasAll(files.liveShelf, "scroll-shelf", "setQuery", "Filter this Live Track"));
// INVERTED (4 Oct 2026). This asserted the sign-in wall, and kept passing
// after the wall was removed only because a COMMENT explaining the removal
// still contains "/login?next=". Anonymous visitors can read a public class
// (148/174), so the card links straight to it for everyone — asserted on the
// code line, not on prose.
check("Live Track card opens the class directly for everyone, with no sign-in wall",
  hasAll(files.liveShelf, "const destination = `/sessions/${item.id}`;") &&
  !/destination\s*=\s*signedIn\s*\?/.test(files.liveShelf));
// The affordance is the words "View class", not a solid primary button: the
// 8 Oct design pass removed the button deliberately (the card is already one
// link; a primary control repeated on every card destroys hierarchy — see the
// note in LiveTrackShelf/SessionCard and docs/ui-review/COLOUR_DECISIONS.md).
// This check still asserts what it was for: a full-card link that SAYS it opens.
check("Live Track cards are full-card links with an explicit open affordance", hasAll(files.liveShelf, "card-interactive", "href={destination}", "View class"));
check("Live Track is wired to landing, Discover and personalized learner home", hasAll(files.root, "buildLiveTrack", "LiveTrackShelf") && hasAll(files.discover, "buildLiveTrack", "LiveTrackShelf") && hasAll(files.learnerHome, "buildLiveTrack", "LiveTrackShelf"));

// Search/discover and visual hierarchy.
check("Discover local filter is distinct from whole-network Search", hasAll(files.discover, "Filter this page", 'href="/search"', "Search the whole network"));
check("interactive cards use one shared hover/focus treatment", hasAll(files.css, ".card-interactive", "hover:-translate-y-0.5", "focus-visible:border-primary"));
check("session, pool and series cards are full-card links", files.sessionCard.includes("card-interactive") && files.campaignCard.includes("card-interactive") && files.seriesCard.includes("card-interactive"));
check("loading spinner follows the primary brand token", hasAll(files.spinner, "animate-spin", "text-primary"));
check("horizontal shelf has snap scrolling and constrained overscroll", hasAll(files.css, ".scroll-shelf", "snap-mandatory", "overflow-x-auto", "overscroll-x-contain"));

let failures = 0;
for (const c of checks) {
  if (c.pass) console.log(`ok  ${c.label}`);
  else { console.error(`ERR ${c.label}`); failures += 1; }
}
console.log(`\n${checks.length - failures}/${checks.length} V17 business/UI contracts passed.`);
if (failures) process.exit(1);
