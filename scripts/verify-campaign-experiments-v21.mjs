#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const root = process.cwd();
const read = (p) => readFileSync(`${root}/${p}`, "utf8");
const checks = [];
const check = (name, ok) => checks.push({ name, ok: Boolean(ok) });
const all = (s, ...parts) => parts.every((part) => s.includes(part));

const m140 = read("supabase/migrations/140_campaign_waiting_room_and_social_cards.sql");
const m141 = read("supabase/migrations/141_assessment_backed_skill_credentials.sql");
const campaignApi = read("src/app/api/campaigns/[id]/waiting-room/route.ts");
const socialApi = read("src/app/api/campaigns/[id]/social-card/route.tsx");
const campaignPage = read("src/app/campaigns/[id]/page.tsx");
const waitingUi = read("src/app/campaigns/[id]/CampaignWaitingRoom.tsx");
const shareUi = read("src/app/campaigns/[id]/CampaignShareKit.tsx");
const skillApi = read("src/app/api/skill-credentials/route.ts");
const badgeApi = read("src/app/api/skill-credentials/[code]/open-badge/route.ts");
const skillPage = read("src/app/credentials/skills/[code]/page.tsx");
const issuerUi = read("src/components/credentials/SkillCredentialIssuer.tsx");
const mockStore = read("src/lib/db/mock/store.ts");
const rateLimit = read("src/lib/api/rateLimit.ts");
const mockRpc = read("src/lib/db/mock/rpc.ts");
const mockTests = read("src/lib/db/mock/v21CampaignExperiments.test.ts");
const pkg = JSON.parse(read("package.json"));

for (const key of ["enableCampaignWaitingRoom", "enableCampaignSocialCards"]) {
  check(`${key} is seeded safe-OFF with rollout none`, new RegExp(`'${key}',\\s*false,\\s*'none'`).test(m140));
}
for (const key of ["enableSkillCredentials", "enableSkillCredentialOpenBadgePreview"]) {
  check(`${key} is seeded safe-OFF with rollout none`, new RegExp(`'${key}',\\s*false,\\s*'none'`).test(m141));
}
check("mock defaults keep all V21 beta flags OFF", ["enableCampaignWaitingRoom","enableCampaignSocialCards","enableSkillCredentials","enableSkillCredentialOpenBadgePreview"].every((k) => mockStore.includes(`key: "${k}"`) && mockStore.slice(mockStore.indexOf(`key: "${k}"`), mockStore.indexOf(`key: "${k}"`) + 700).includes('rollout: "none"')));

check("waiting-room tables are RLS enabled and RPC-only", all(m140,
  "alter table public.campaign_waiting_resources enable row level security",
  "alter table public.campaign_waiting_questions enable row level security",
  "alter table public.campaign_waiting_votes enable row level security",
  "RPC-only. No direct policies are intentionally created"));
check("mock V21 suite tests OFF and ON actual mock RPC paths", all(mockTests, "V21 beta flags OFF", "V21 beta flags ON", "FEATURE_DISABLED", "campaign_waiting_room", "issue_skill_credential"));
check("mock waiting-room and skill credential implementations are feature-gated", all(mockRpc, "enableCampaignWaitingRoom", "enableSkillCredentials", "FEATURE_DISABLED"));
check("waiting-room SQL enforces feature kill switch", m140.match(/campaign_waiting_room_enabled\(\)/g)?.length >= 5 && m140.includes("raise exception 'FEATURE_DISABLED'"));
check("waiting-room projection omits author/member identity fields", !/jsonb_build_object\([^;]{0,600}'askedBy'|jsonb_build_object\([^;]{0,600}'createdBy'/s.test(m140));
check("waiting-room API checks feature flag before identity and mutation", campaignApi.indexOf('enabled()') < campaignApi.indexOf('getIdentity()') && campaignApi.includes('enableCampaignWaitingRoom'));
check("campaign page only mounts waiting-room experience behind flag", all(campaignPage, "enableCampaignWaitingRoom", "CampaignWaitingRoom"));
check("waiting-room UI supports resources, questions and voting", all(waitingUi, "add_resource", 'action: "ask"', 'action: "vote"'));

check("public campaign aggregate uses security-definer count instead of direct member RLS", all(m140, "campaign_summary_secure", "security definer", "count(m.user_id)"));
check("social-card rendering is protected by the shared cross-instance limiter", all(rateLimit, "socialCard", "max: 30") && all(socialApi, "consumeBoth", "socialCard", "RATE_LIMITED"));
check("social-card API is separately feature-gated", all(socialApi, 'enableCampaignSocialCards', "failDisabled"));
check("social assets support WhatsApp, Instagram, LinkedIn and QR", all(socialApi, "instagram", "whatsapp", "linkedin", 'format === "qr"'));
check("social progress uses live committed count and floor threshold", all(socialApi, "campaign.learnerCount", "campaign.floorLearners", "Math.max(0", "Math.min(100"));
check("share kit exposes all four assets and canonical copy/share", all(shareUi, 'asset("whatsapp")', 'asset("instagram")', 'asset("linkedin")', 'asset("qr")', "copyLink", "nativeShare"));
check("social card copy explicitly rejects invented scarcity", shareUi.includes("no invented scarcity"));

check("skill credential issuance is feature-gated in API and SQL", all(skillApi, "enableSkillCredentials", "failDisabled") && all(m141, "enableSkillCredentials", "FEATURE_DISABLED"));
check("skill credential requires passed graded assessment", all(m141, "v_attempt.status<>'graded'", "v_attempt.passed is not true", "ASSESSMENT_NOT_PASSED"));
check("skill credential requires session-scoped completed delivery", all(m141, "SESSION_ASSESSMENT_REQUIRED", "v_session.status<>'completed'", "SESSION_NOT_COMPLETED"));
check("accepted co-teacher attribution is enforced in SQL and mock", all(m141, "session_co_mentors", "cm.accepted_at is not null", "v_endorser_id") && all(mockRpc, "acceptedCoMentor", "issued_by:endorserId"));
check("skill credential requires recorded learner attendance", all(m141, "session_participants", "sp.attended=true", "ATTENDANCE_REQUIRED"));
check("skill credential requires HTTPS evidence, criteria and endorsement", all(m141, "p_evidence_url !~ '^https://", "p_criteria_text", "p_mentor_endorsement"));
check("one assessment attempt can issue at most one skill credential", all(m141, "assessment_attempt_id uuid not null unique", "on conflict (assessment_attempt_id) do nothing"));
check("credential verification remains available after issuance kill switch", skillApi.includes("if (code) return ok({ credential: await store().skillCredentials.verify(code) });") && !m141.slice(m141.indexOf("create or replace function public.verify_skill_credential"), m141.indexOf("create or replace function public.revoke_skill_credential")).includes("enableSkillCredentials"));
check("revocation remains available even if issuance is disabled", skillApi.indexOf("export async function PATCH") > skillApi.indexOf('isEnabled("enableSkillCredentials")') && !skillApi.slice(skillApi.indexOf("export async function PATCH")).includes("failDisabled"));
check("public skill page distinguishes independent claim from employer certification", /employer|sponsor|certif/i.test(skillPage));
check("issuer UI requires project evidence and mentor endorsement", all(issuerUi, "evidenceUrl", "criteriaText", "mentorEndorsement"));

check("Open Badge preview has an independent kill switch", all(badgeApi, "enableSkillCredentialOpenBadgePreview", "failDisabled"));
check("Open Badge preview identifies VC/OpenBadge types", all(badgeApi, '"VerifiableCredential"', '"OpenBadgeCredential"', "credentials/v2", "/spec/ob/v3p0/"));
check("Open Badge preview explicitly says it is unsigned/not certified", /no cryptographic proof/i.test(badgeApi) && /not a 1EdTech-certified/i.test(badgeApi));

check("V21 ON/OFF behavioural test is exposed by package", pkg.scripts?.["test:v21-flags"] === "node scripts/test-v21-flags-on-off.mjs");
check("V21 verifier is exposed by package", pkg.scripts?.["verify:v21-campaign-experiments"] === "node scripts/verify-campaign-experiments-v21.mjs");
check("V21 verifier is part of release contracts", pkg.scripts?.["verify:contracts"]?.includes("verify:v21-campaign-experiments"));

const behavior = spawnSync(process.execPath, ["scripts/test-v21-flags-on-off.mjs"], { cwd: root, encoding: "utf8" });
process.stdout.write(behavior.stdout ?? "");
process.stderr.write(behavior.stderr ?? "");
check("OFF/ON behavioural model passes", behavior.status === 0);

for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"} ${c.name}`);
const failed = checks.filter((c) => !c.ok);
console.log(`\nV21 campaign experiments contracts: ${checks.length - failed.length}/${checks.length}`);
if (failed.length) process.exit(1);
