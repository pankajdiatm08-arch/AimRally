#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const read = (p) => readFileSync(`${root}/${p}`, "utf8");
const checks = [];
const check = (name, value) => checks.push({ name, ok: Boolean(value) });
const all = (s, ...parts) => parts.every((part) => s.includes(part));

const m142 = read("supabase/migrations/142_quick_match_and_partner_availability.sql");
const m143 = read("supabase/migrations/143_shared_scratchpad_and_action_plans.sql");
const quick = read("src/app/quick-match/page.tsx");
const home = read("src/app/page.tsx");
const mentorPage = read("src/app/mentors/[id]/page.tsx");
// The component that actually renders the available-now action; the page
// only passes it flags. See the note on the check that reads it.
const availabilityButton = read("src/components/v22/AvailabilityQueueButton.tsx");
const mentorAvailabilityApi = read("src/app/api/mentor/availability/route.ts");
const queueApi = read("src/app/api/availability/queue/route.ts");
const scratchApi = read("src/app/api/sessions/[id]/scratchpad/route.ts");
const actionApi = read("src/app/api/sessions/[id]/action-plan/route.ts");
const continuity = read("src/components/v22/SessionContinuityPanel.tsx");
const actionList = read("src/components/v22/LearnerActionPlanList.tsx");
const livePage = read("src/app/sessions/[id]/live/page.tsx");
const liveRoom = read("src/app/sessions/[id]/live/LiveRoom.tsx");
const progress = read("src/app/progress/page.tsx");
const sessionPage = read("src/app/sessions/[id]/page.tsx");
const learningFlow = read("src/lib/db/repositories/learningFlow.ts");
const mockStore = read("src/lib/db/mock/store.ts");
const mockRpc = read("src/lib/db/mock/rpc.ts");
const mockTests = read("src/lib/db/mock/v22ExplicitIntentContinuity.test.ts");
const pkg = JSON.parse(read("package.json"));

for (const key of ["enableQuickMatch", "enableInstantPartnerAvailability", "enableAvailabilityQueue"]) {
  check(`${key} is seeded default-OFF with rollout none`, new RegExp(`'${key}',\\s*false,\\s*'none'`).test(m142));
}
for (const key of ["enableSharedSessionScratchpad", "enableSessionActionPlans"]) {
  check(`${key} is seeded default-OFF with rollout none`, new RegExp(`'${key}',\\s*false,\\s*'none'`).test(m143));
}
check("mock defaults keep every V22 flag safe-OFF", ["enableQuickMatch","enableInstantPartnerAvailability","enableAvailabilityQueue","enableSharedSessionScratchpad","enableSessionActionPlans"].every((k) => mockStore.includes(`key: "${k}"`) && mockStore.slice(mockStore.indexOf(`key: "${k}"`), mockStore.indexOf(`key: "${k}"`) + 700).includes('rollout: "none"')));

check("Quick Match is an independent feature-gated learner route", all(quick, 'isEnabled("enableQuickMatch")', 'requireRole(["learner"])', "notFound()"));
check("Quick Match reuses the existing recommendation service instead of a parallel ranker", all(quick, "learningRecommendations", "rankReasons", "item.score"));
check("Quick Match applies explicit time/budget/language/vertical/topic intent", all(quick, "withinWhen", "maxRupees", "language", "vertical", "topic"));
check("Quick Match accepts either startsAt or scheduledAt recommendation metadata", all(quick, "metadata.startsAt ?? item.metadata.scheduledAt"));
check("Quick Match refuses unrelated filler and falls back to creating a learning pool", all(quick, "Create this learning pool", "/campaigns/new", "items.length"));
check("Quick Match does not introduce payment or payout mutations", !/(create_payment_order|request_refund|release_payout|payment_orders|payouts)/.test(quick));
check("learner home exposes Quick Match only behind its flag", all(home, "quickMatchEnabled", 'href="/quick-match"', 'activeRole === "learner"'));

check("availability tables are RLS-deny-by-default and RPC-only", all(m142, "alter table public.partner_live_availability enable row level security", "alter table public.partner_availability_queue enable row level security", "RPC-only by design"));
check("availability requires an active verified Learning Partner", all(m142, "ROLE_NOT_HELD", "VERIFICATION_REQUIRED", "role='mentor' and status='active'"));
check("availability expires without recent heartbeat", all(m142, "last_heartbeat_at>now()-interval '75 seconds'", "available_until>now()"));
check("partner-side availability rollout is enforced in projections and queue joins", m142.split("public.partner_availability_is_on(a.mentor_id)").length >= 2 && all(m142, "partner_availability_is_on(p_mentor_id)", "raise exception 'NOT_FOUND'"));
check("available-now queue race returns direct availability without persisting a queue row", all(m142, "if v_available then", "'id',null", "'status','available'"));
check("available-now suppresses a partner who is already teaching live", all(m142, "partner_is_busy", "s.status='live'", "not public.partner_is_busy") && all(mockRpc, "partnerBusy", "busy:true"));
check("specific availability normalizes unavailable RPC objects to null", all(learningFlow, "availabilityFor", "if(r.available!==true)return null"));
check("availability queue stores IDs/status only, not email/phone/contact data", !/(email|phone_number|contact_email|mobile)/i.test(m142.slice(m142.indexOf("create table public.partner_availability_queue"), m142.indexOf("alter table public.partner_live_availability"))));
check("heartbeat notification is idempotent", all(m142, "notification_log", "on conflict(user_id,event_type,entity_id) do nothing", "partner_available"));
check("availability API is mentor-role and flag gated", all(mentorAvailabilityApi, 'requireRole(["mentor"])', "enableInstantPartnerAvailability"));
check("queue API is learner-role and flag gated", all(queueApi, 'requireRole(["learner"])', "enableAvailabilityQueue"));
/**
 * ⚠️  FOLLOW THE LINK INTO THE COMPONENT THAT OWNS IT.
 *
 *     This required `/advisory/new?partner=` to appear in
 *     `quick-match/page.tsx`. The link is still there in behaviour — it moved
 *     into `AvailabilityQueueButton`, gated on
 *     `availableNow && advisoryEnabled && takesAdvisory` — so the page file
 *     no longer contains the string and this failed, taking
 *     `verify:v22-explicit-intent` to 46/47 and `release:check` red.
 *
 *     An external audit read the failure as "Quick Match deliberately routes
 *     to profile completion instead of creating an advisory request". That is
 *     not what happens: the direct link exists, and the profile-page fallback
 *     applies only when a recommendation carries no vertical, where advisory
 *     creation genuinely lacks the field it needs and correctly fails closed.
 *
 *     The guarantee to hold is "the available-now action REUSES the advisory
 *     flow rather than inventing a checkout path" — so look wherever that
 *     action is actually rendered.
 */
check("available-now action reuses existing advisory flow rather than a new checkout path", all(availabilityButton, "/advisory/new?partner=") && all(quick, "enableCareerAdvisory") && all(mentorPage, "/advisory/new?partner="));
check("mentor profile only queries availability for a signed-in learner viewer", all(mentorPage, 'activeRole === "learner"', "availabilityFor(id)", "isOwnProfile"));

check("scratchpad and action tables are RLS-deny-by-default", all(m143, "alter table public.session_scratchpads enable row level security", "alter table public.session_scratchpad_revisions enable row level security", "alter table public.session_action_items enable row level security"));
check("scratchpad uses optimistic versioning and keeps immutable revisions", all(m143, "VERSION_CONFLICT", "p_expected_version", "session_scratchpad_revisions"));
check("scratchpad writes are limited to active delivery states", all(m143, "status not in('scheduled','confirmed','live')", "SESSION_CLOSED"));
check("scratchpad historical reads survive kill-switch while edits become read-only", all(m143, "v_enabled", "'editable',v_enabled", "enableSharedSessionScratchpad") && scratchApi.indexOf("export async function GET") < scratchApi.indexOf('isEnabled("enableSharedSessionScratchpad")'));
check("action assignments are teacher-only and may target all enrolled learners", all(m143, "session_co_mentors", "p_learner_id is null", "assigned_by"));
check("action-plan assignment also respects learner-level rollout targeting", all(m143, "feature_flag_for_user('enableSessionActionPlans',sp.user_id,'learner')", "v_target"));
check("learner completion can only mutate that learner's own action item", all(m143, "where id=p_item_id and learner_id=v_uid", "enableSessionActionPlans"));
check("action history remains readable after feature OFF while new writes freeze", !m143.slice(m143.indexOf("create or replace function public.session_action_plan"), m143.indexOf("create or replace function public.assign_session_action_item")).includes("FEATURE_DISABLED") && actionApi.indexOf("export async function GET") < actionApi.indexOf('isEnabled("enableSessionActionPlans")'));
check("continuity records do not write attendance, certificates, payments, refunds or payouts", !/(update\s+public\.session_participants|insert\s+into\s+public\.(certificates|payment_orders|refunds|payouts)|request_refund\(|release_payout\()/i.test(m143));

check("live room mounts continuity workspace only from explicit flags", all(livePage, "enableSharedSessionScratchpad", "enableSessionActionPlans", "scratchpadEnabled", "actionPlansEnabled") && all(liveRoom, "SessionContinuityPanel", "scratchpadEnabled", "actionPlansEnabled"));
check("scratchpad UI performs version-aware save and handles conflict", all(continuity, "expectedVersion", "VERSION_CONFLICT", "Save shared notes"));
check("action-plan UI supports mentor assignment and learner-only completion", all(continuity, "learnerId: null", 'method: "POST"', 'method: "PATCH"', "disabled={isMentor"));
check("learner Progress page persists action history and disables edits when flag OFF", all(progress, "myActionItems(50)", "enableSessionActionPlans", "LearnerActionPlanList") && all(actionList, "editable", "Updates paused"));
check("session detail preserves shared scratchpad history after live editing ends", all(sessionPage, "learningFlow.scratchpad(id)", "sharedScratchpad?.body.trim()", "These notes stay readable after editing closes"));

check("repository seam exposes all V22 RPCs", all(learningFlow, "setAvailability", "heartbeatAvailability", "availabilityFor", "joinAvailabilityQueue", "scratchpad", "saveScratchpad", "assignAction", "myActionItems"));
check("mock RPC layer implements the V22 paths", all(mockRpc, "setPartnerLiveAvailabilityMock", "heartbeatPartnerLiveAvailabilityMock", "sessionScratchpadMock", "assignSessionActionItemMock", "VERSION_CONFLICT"));
check("Vitest mock contract covers OFF and ON states", all(mockTests, 'describe("V22 flags OFF"', 'describe("V22 flags ON"', "FEATURE_DISABLED", "VERSION_CONFLICT", "notification_log"));

check("V22 behavioral test is exposed by package", pkg.scripts?.["test:v22-flags"] === "node scripts/test-v22-flags-on-off.mjs");
check("V22 verifier is exposed by package", pkg.scripts?.["verify:v22-explicit-intent"] === "node scripts/verify-explicit-intent-continuity-v22.mjs");
check("V22 is wired into release contracts", pkg.scripts?.["verify:contracts"]?.includes("verify:v22-explicit-intent"));

const behavior = spawnSync(process.execPath, ["scripts/test-v22-flags-on-off.mjs"], { cwd: root, encoding: "utf8" });
process.stdout.write(behavior.stdout ?? "");
process.stderr.write(behavior.stderr ?? "");
check("V22 OFF/ON/OFF behavioral model passes", behavior.status === 0);

for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"} ${c.name}`);
const failed = checks.filter((c) => !c.ok);
console.log(`\nV22 explicit-intent + continuity contracts: ${checks.length - failed.length}/${checks.length}`);
if (failed.length) process.exit(1);
