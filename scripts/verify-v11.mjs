#!/usr/bin/env node
/** Dependency-free V11 source contracts: budget deployment, offline
 * consulting, explainable discovery, endorsements and learner assessments.
 * This complements—not replaces—typecheck, unit, browser and real-DB tests.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const root = process.cwd();
const read = (path) => { const full=join(root,path); return existsSync(full)?readFileSync(full,"utf8"):""; };
let total = 0; let failed = 0;
function expect(label, condition, detail = "") {
  total++;
  if (condition) console.log(`ok  ${label}`);
  else { failed++; console.error(`ERR ${label}${detail ? ` — ${detail}` : ""}`); }
}
function walk(dir, pred, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (["node_modules", ".next", ".open-next", ".git"].includes(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, pred, out);
    else if (pred(full)) out.push(full);
  }
  return out;
}

const required = [
  "docs/V11_MARKET_LAUNCH.md", "docs/V11_FEATURES_AND_TESTING.md",
  "supabase/migrations/076_offline_consulting.sql",
  "supabase/migrations/077_smart_discovery_and_endorsements.sql",
  "supabase/migrations/078_assessments_and_shareable_results.sql",
  "supabase/migrations/083_offline_cost_planner_enforcement.sql",
];
for (const file of required) expect(`required V11 file: ${file}`, existsSync(join(root, file)));

const migrations = walk(join(root, "supabase", "migrations"), (f) => f.endsWith(".sql"));
const sql = migrations.map((f) => readFileSync(f, "utf8")).join("\n");
const seed = read("src/lib/db/mock/store.ts");
const mockRpc = read("src/lib/db/mock/rpc.ts");
const offlineForm = read("src/app/offline-consulting/new/OfflineConsultingForm.tsx");
const offlineService = read("src/lib/offlineConsulting/service.ts");
const recommendationSql = read("supabase/migrations/082_recommendation_diversity_and_sharing.sql");
const recommendationPage = read("src/app/search/page.tsx");
const recommendationRepo = read("src/lib/db/repositories/recommendations.ts");
const assessmentSql = read("supabase/migrations/078_assessments_and_shareable_results.sql");
const assessmentAttempt = read("src/components/assessments/AssessmentAttemptClient.tsx");

expect("offline invitations require coarse city/public venue and no exact address", sql.includes("offline_consulting_requests") && sql.includes("venue_type") && sql.includes("OFFPLATFORM_CONTACT_NOT_ALLOWED"));
expect("offline consulting itemises professional/travel/stay/venue/equipment/consumables/maintenance/contingency", ["professional_fee_paise", "transport_paise", "accommodation_paise", "venue_paise", "equipment_rental_paise", "consumables_paise", "maintenance_paise", "contingency_paise"].every((key) => sql.includes(key)));
expect("offline cost planner is independently flag gated in UI service mock and DB", offlineForm.includes("costPlannerEnabled") && offlineService.includes('isEnabled("enableOfflineCostPlanner")') && mockRpc.includes('enableOfflineCostPlanner') && read("supabase/migrations/083_offline_cost_planner_enforcement.sql").includes("FEATURE_DISABLED"));
expect("offline paid collection remains visibly disconnected", sql.includes("enableOfflineConsultingPayments") && sql.includes("is_connected") && sql.includes("false"));

expect("recommendations combine session campaign mentor and opted-in peer", ["session", "campaign", "mentor", "peer"].every((kind) => recommendationSql.includes(`'${kind}'`) || recommendationSql.includes(`when '${kind}'`)));
expect("recommendation feed is explainable", recommendationSql.includes("rank_reasons") && recommendationPage.includes("rankReasons"));
expect("recommendations keep query filters pagination and totals", recommendationPage.includes("searchParams") && recommendationRepo.includes("p_offset") && recommendationRepo.includes("p_limit"));
expect("peer discovery requires explicit circle/search sharing", sql.includes("p_share_with_circles") && sql.includes("learning_circle_profiles") && sql.includes("adult_confirmed"));
expect("peer result does not expose auth user id", recommendationSql.includes("sig.id::text entity_id") && !/peer_user_id/.test(recommendationSql));
expect("recommendation diversity interleaves result kinds", recommendationSql.includes("row_number() over(partition by a.kind") && recommendationSql.includes("kind_rank"));
expect("mentor skill endorsements are attendance-backed", sql.includes("mentor_skill_endorsements") && sql.includes("ATTENDANCE_REQUIRED"));

expect("assessments support manual daily and weekly schedules", ["manual", "daily", "weekly"].every((value) => assessmentSql.includes(`'${value}'`)));
expect("assessment question and answer randomisation are independently controlled", assessmentSql.includes("randomize_questions") && assessmentSql.includes("randomize_options"));
expect("public result publication is learner-controlled", assessmentSql.includes("public_enabled") && assessmentSql.includes("share_attendance") && assessmentSql.includes("enableAssessmentPublicResults"));
expect("assessment UI never auto-publishes a result", assessmentAttempt.includes("Publish") && assessmentAttempt.includes("checked") && !assessmentAttempt.includes("defaultChecked"));
expect("shareable results have revocable public code", assessmentSql.includes("public_code") && read("supabase/migrations/081_assessment_result_reopen.sql").includes("assessment_attempt_result_for_current_user"));

const flags = [
  "enableOfflineConsulting", "enableOfflineCostPlanner", "enableSmartRecommendations",
  "enablePeerIntentSuggestions", "enableMentorSkillEndorsements", "enableAssessments",
  "enableScheduledAssessments", "enableAssessmentRandomization", "enableAssessmentPublicResults",
  "enableAssessmentSocialSharing", "enableRecommendationDiversity", "enableLearningShares",
];
const sourceFiles = walk(join(root, "src"), (f) => [".ts", ".tsx"].includes(extname(f)));
for (const flag of flags) {
  expect(`${flag} exists in migrations`, sql.includes(`'${flag}'`));
  expect(`${flag} exists in mock seed`, seed.includes(`key: "${flag}"`));
  expect(`${flag} is read outside the seed`, sourceFiles.some((f) => !f.endsWith("src/lib/db/mock/store.ts") && readFileSync(f, "utf8").includes(flag)));
}

const pkg = JSON.parse(read("package.json"));
expect("package script verify:v11 exists", Boolean(pkg.scripts?.["verify:v11"]));
expect("generic contest marketplace remains absent", !existsSync(join(root, "src/app/contests/page.tsx")) && !seed.includes('key: "enableContest"'));

console.log(`\n${total - failed}/${total} V11 budget/market source contracts passed.`);
process.exit(failed ? 1 : 0);
