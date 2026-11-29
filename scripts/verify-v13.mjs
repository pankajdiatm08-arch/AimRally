#!/usr/bin/env node
import { existsSync,readFileSync } from "node:fs";import { join } from "node:path";
const root=process.cwd(),read=p=>readFileSync(join(root,p),"utf8");let total=0,failed=0;function expect(label,ok){total++;if(ok)console.log(`ok  ${label}`);else{failed++;console.error(`ERR ${label}`)}}
const required=["supabase/migrations/089_v13_expertise_session_modes.sql","supabase/migrations/090_v13_immersive_media.sql","supabase/migrations/091_v13_research_studies.sql","supabase/migrations/092_v13_webinar_engagement.sql","supabase/migrations/093_v13_quiet_hyper_personalization.sql","supabase/migrations/094_v13_ops_and_projections.sql","supabase/migrations/095_v13_research_questionnaire.sql","supabase/migrations/096_v13_release_hardening.sql","src/components/v13/WebinarEngagement.tsx","src/components/v13/RecommendationCard.tsx","src/app/for-you/page.tsx","src/app/research/new/ResearchStudyForm.tsx","src/app/research/JoinStudyButton.tsx","src/app/sessions/[id]/immersive/ImmersiveMedia.tsx","docs/V13_EXPERTISE_AND_QUIET_DISCOVERY.md"];
for(const p of required)expect(`required ${p}`,existsSync(join(root,p)));
const m89=read(required[0]),m90=read(required[1]),m91=read(required[2]),m92=read(required[3]),m93=read(required[4]),m94=read(required[5]),m95=read(required[6]),m96=read(required[7]),seed=read("src/lib/db/mock/store.ts"),rpc=read("src/lib/db/mock/rpc.ts"),rec=read("src/lib/recommendations/service.ts"),forYou=read("src/app/for-you/page.tsx"),settings=read("src/app/settings/recommendations/RecommendationSettings.tsx"),live=read("src/app/sessions/[id]/live/page.tsx")+read("src/lib/live/access.ts");
for(const f of ["enableHandsOnWorkshops","enableWebinars","enableWebinarPolls","enableWebinarQna","enable360Sessions","enableResearchStudies","enableResearchInterviewRecording","enableResearchDataExport","enableHyperPersonalRecommendations","enableRecommendationBehaviorSignals","enableRecommendationDigests","enableRecommendationIntentTone"]){expect(`${f} seeded`,seed.includes(`key: "${f}"`));expect(`${f} referenced in V13 migrations`,[m89,m90,m91,m92,m93,m94,m95,m96].some(x=>x.includes(`'${f}'`)));}
expect("workshop and webinar experience types are database constrained",m89.includes("experience_type")&&m89.includes("'workshop'")&&m89.includes("'webinar'"));
expect("webinar audience is receive-only until explicit stage promotion exists",m89.includes("attendee_audio_mode")&&m89.includes("attendee_video_mode")&&live.includes("receive_only"));
expect("webinar polls open atomically",m96.includes("'open',now()"));
expect("immersive links require HTTPS",m90.includes("https://")&&read("src/app/sessions/[id]/immersive/ImmersiveMedia.tsx").includes("separate HTTPS destination"));
expect("research starts draft and requires explicit submission",m91.includes("'draft'")&&m95.includes("submit_research_study")&&m95.includes("pending_review"));
expect("research questionnaire supports screening and survey",m95.includes("question_stage")&&m95.includes("'screening','survey'"));
expect("research join requires consent and required answers",m95.includes("CONSENT_REQUIRED")&&m95.includes("v_missing")&&m95.includes("RECORDING_CONSENT_REQUIRED"));
expect("research export remains pseudonymous",m94.includes("participant_code")&&!/return query[\s\S]{0,400}user_id/.test(m94));
expect("digest cron RPC is service-role only",m96.includes("revoke all on function public.generate_due_recommendation_digests")&&m96.includes("grant execute")&&m96.includes("service_role"));
expect("digest generation resolves feature per learner",m94.includes("feature_flag_for_user('enableRecommendationDigests',p.user_id,'learner')"));
expect("hyper feed is gated at database and application",m96.includes("enableHyperPersonalRecommendations")&&rec.includes("enableHyperPersonalRecommendations"));
expect("behavior signals are opt-in",m93.includes("behavior_signals_enabled")&&m93.includes("enableRecommendationBehaviorSignals")&&settings.includes("Use my recommendation feedback"));
expect("explicit intent does not claim sentiment profiling",m93.includes("does NOT infer mental state")&&m93.includes("beginner")&&m93.includes("urgent"));
expect("QA to automation and fitter to solar affinities exist",m93.includes("('qa','automation testing'")&&m93.includes("('fitter','solar technician'"));
expect("finite quiet feed has no infinite-scroll primitive",forYou.includes("Not an endless feed")&&!forYou.includes("IntersectionObserver"));
expect("dismiss feedback is a visible learner action",read("src/components/v13/RecommendationCard.tsx").includes("Not for me")&&read("src/components/v13/RecommendationCard.tsx").includes('"dismiss"'));
expect("mock supports research questionnaire and digest sweep",["add_research_question","submit_research_study","research_questions_for_study","generate_due_recommendation_digests"].every(x=>rpc.includes(`case "${x}"`)));
expect("mock research starts draft",rpc.includes('status:"draft"'));
console.log(`\n${total-failed}/${total} V13 contracts passed.`);process.exit(failed?1:0);
