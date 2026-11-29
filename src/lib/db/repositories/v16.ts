/** V16 install/onboarding/personal home/seasonal discovery repository.
 *
 * Keep vendor-shaped rows inside this file. Surfaces receive small camelCase
 * objects and never a Supabase response shape.
 */
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

export type OnboardingQuestion = {
  id: string; key: string; label: string; helpText: string | null;
  answerType: "text" | "single_select" | "multi_select" | "boolean";
  required: boolean; options: string[]; sortOrder: number;
};
export type OnboardingConfig = {
  enabled: boolean;
  settings?: { requireInstitution: boolean; requireAreaOfStudy: boolean; requireGoal: boolean; maxDynamicQuestions: number };
  questions: OnboardingQuestion[];
};
export type LearnerFocus = {
  primaryVerticalKey: string | null; currentLevel: number | null; currentGoalCode: string | null;
  institutionName: string | null; areaOfStudy: string | null; completedAt: string | null;
  answers: Record<string, unknown>;
};
export type PartnerOpportunity = {
  kind: "campaign" | "learner"; entityId: string; title: string; subtitle: string; href: string;
  matchScore: number; rankReasons: string[]; metadata: Record<string, unknown>; totalCount: number;
};
export type PartnerLearningInvite = {
  id: string; mentorId: string; mentorName: string | null; sessionId: string; sessionTitle: string;
  status: string; matchScore: number; message: string | null; createdAt: string; expiresAt: string;
};
export type RecommendedPartner = {
  mentorId: string; mentorName: string; verifiedTitle: string; domain: string | null; bio: string | null;
  ratingAvg: number | null; ratingCount: number; sessionsCompleted: number; learnersTaught: number;
  matchScore: number; rankReasons: string[]; credentialCount: number; approvedLinkCount: number; endorsementCount: number;
};
export type SeasonalSpotlight = {
  id: string; title: string; summary: string; eventType: string; sourceUrl: string; sourceLabel: string;
  officialSource: boolean; importantAt: string | null; visibleUntil: string; priority: number;
  ctaLabel: string; ctaHref: string; rankReason: string;
};

const obj = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const bool = (value: unknown) => value === true;

export function v16Repo(client: ClientGetter) {
  return {
    async onboardingConfig(primaryVerticalKey: string | null, goalCode: string | null): Promise<OnboardingConfig> {
      const sb = await client();
      const { data, error } = await sb.rpc("onboarding_form_config", { p_vertical_key: primaryVerticalKey, p_goal_code: goalCode });
      assertOk(error); const root=obj(data); const settings=obj(root.settings);
      return {
        enabled: bool(root.enabled),
        settings: root.settings ? {
          requireInstitution: bool(settings.requireInstitution), requireAreaOfStudy: bool(settings.requireAreaOfStudy),
          requireGoal: bool(settings.requireGoal), maxDynamicQuestions: Number(settings.maxDynamicQuestions ?? 3),
        } : undefined,
        questions: Array.isArray(root.questions) ? root.questions.map((q) => { const r=obj(q); return {
          id:String(r.id??""), key:String(r.key??""), label:String(r.label??""), helpText:r.helpText==null?null:String(r.helpText),
          answerType:String(r.answerType??"text") as OnboardingQuestion["answerType"], required:bool(r.required),
          options:Array.isArray(r.options)?r.options.map(String):[], sortOrder:Number(r.sortOrder??100),
        }; }) : [],
      };
    },

    async learnerFocus(): Promise<LearnerFocus> {
      const sb = await client(); const { data,error } = await sb.rpc("my_learner_focus",{}); assertOk(error); const r=obj(data);
      return { primaryVerticalKey:r.primaryVerticalKey==null?null:String(r.primaryVerticalKey), currentLevel:r.currentLevel==null?null:Number(r.currentLevel), currentGoalCode:r.currentGoalCode==null?null:String(r.currentGoalCode), institutionName:r.institutionName==null?null:String(r.institutionName), areaOfStudy:r.areaOfStudy==null?null:String(r.areaOfStudy), completedAt:r.completedAt==null?null:String(r.completedAt), answers:obj(r.answers) };
    },

    async saveLearnerFocus(input: { primaryVerticalKey:string; currentLevel:number; currentGoalCode:string; institutionName:string|null; areaOfStudy:string|null; answers:Record<string,unknown> }): Promise<LearnerFocus> {
      const sb=await client(); const {data,error}=await sb.rpc("save_learner_focus",{p_primary_vertical_key:input.primaryVerticalKey,p_current_level:input.currentLevel,p_current_goal_code:input.currentGoalCode,p_institution_name:input.institutionName,p_area_of_study:input.areaOfStudy,p_answers:input.answers}); assertOk(error); const r=obj(data);
      return { primaryVerticalKey:r.primaryVerticalKey==null?null:String(r.primaryVerticalKey), currentLevel:r.currentLevel==null?null:Number(r.currentLevel), currentGoalCode:r.currentGoalCode==null?null:String(r.currentGoalCode), institutionName:r.institutionName==null?null:String(r.institutionName), areaOfStudy:r.areaOfStudy==null?null:String(r.areaOfStudy), completedAt:r.completedAt==null?null:String(r.completedAt), answers:obj(r.answers) };
    },

    async onboardingAdminData(): Promise<{settings:Record<string,unknown>|null;questions:Record<string,unknown>[]}> {
      const sb=await client(); const [s,q]=await Promise.all([sb.from("onboarding_settings").select("*").eq("id",1).maybeSingle(),sb.from("onboarding_questions").select("*").order("sort_order")]); assertOk(s.error); assertOk(q.error); return {settings:s.data?obj(s.data):null,questions:asRows<Record<string,unknown>>(q.data)};
    },
    async setOnboardingSettings(input:{requireInstitution:boolean;requireArea:boolean;requireGoal:boolean;maxQuestions:number;reason:string}) { const sb=await client(); const {data,error}=await sb.rpc("admin_set_onboarding_settings",{p_require_institution:input.requireInstitution,p_require_area:input.requireArea,p_require_goal:input.requireGoal,p_max_questions:input.maxQuestions,p_reason:input.reason}); assertOk(error); return obj(data); },
    async upsertOnboardingQuestion(input:{id:string|null;key:string;label:string;helpText:string|null;answerType:string;required:boolean;appliesVertical:string|null;appliesCategory:string|null;appliesGoal:string|null;options:string[];sortOrder:number;active:boolean;reason:string}) { const sb=await client(); const {data,error}=await sb.rpc("admin_upsert_onboarding_question",{p_id:input.id,p_key:input.key,p_label:input.label,p_help_text:input.helpText,p_answer_type:input.answerType,p_required:input.required,p_applies_vertical:input.appliesVertical,p_applies_category:input.appliesCategory,p_applies_goal:input.appliesGoal,p_options:input.options,p_sort_order:input.sortOrder,p_active:input.active,p_reason:input.reason}); assertOk(error); return String(data??""); },

    async learnerPartnerDiscoveryPreferences(): Promise<{discoverable:boolean;allowInvites:boolean;showActivityBand:boolean}> { const sb=await client(); const {data,error}=await sb.rpc("my_learner_partner_discovery_preferences",{}); assertOk(error); const r=obj(data); return {discoverable:bool(r.discoverable),allowInvites:bool(r.allowInvites),showActivityBand:bool(r.showActivityBand)}; },
    async setLearnerPartnerDiscoveryPreferences(input:{discoverable:boolean;allowInvites:boolean;showActivityBand:boolean}) { const sb=await client(); const {data,error}=await sb.rpc("set_learner_partner_discovery_preferences",{p_discoverable:input.discoverable,p_allow_invites:input.allowInvites,p_show_activity:input.showActivityBand}); assertOk(error); return obj(data); },
    async mentorOpportunities(limit=20,offset=0):Promise<PartnerOpportunity[]> { const sb=await client(); const {data,error}=await sb.rpc("mentor_opportunity_feed",{p_limit:limit,p_offset:offset}); assertOk(error); return asRows<Record<string,unknown>>(data).map(r=>({kind:String(r.kind) as PartnerOpportunity["kind"],entityId:String(r.entity_id),title:String(r.title??""),subtitle:String(r.subtitle??""),href:String(r.href??"/mentor/demand"),matchScore:Number(r.match_score??0),rankReasons:Array.isArray(r.rank_reasons)?r.rank_reasons.map(String):[],metadata:obj(r.metadata),totalCount:Number(r.total_count??0)})); },
    async sendPartnerInvite(searchSignalId:string,sessionId:string,message:string|null):Promise<string>{const sb=await client();const{data,error}=await sb.rpc("send_partner_learning_invite",{p_search_signal_id:searchSignalId,p_session_id:sessionId,p_message:message});assertOk(error);return String(data??"");},
    async myPartnerInvites():Promise<PartnerLearningInvite[]>{const sb=await client();const{data,error}=await sb.rpc("my_partner_learning_invites",{});assertOk(error);return asRows<Record<string,unknown>>(data).map(r=>({id:String(r.id),mentorId:String(r.mentor_id),mentorName:r.mentor_name==null?null:String(r.mentor_name),sessionId:String(r.session_id),sessionTitle:String(r.session_title??""),status:String(r.status),matchScore:Number(r.match_score??0),message:r.message==null?null:String(r.message),createdAt:String(r.created_at),expiresAt:String(r.expires_at)}));},
    async respondPartnerInvite(inviteId:string,accept:boolean):Promise<string>{const sb=await client();const{data,error}=await sb.rpc("respond_partner_learning_invite",{p_invite_id:inviteId,p_accept:accept});assertOk(error);return String(data??"");},
    async expirePartnerInvites():Promise<number>{const sb=await client();const{data,error}=await sb.rpc("expire_partner_learning_invites",{});assertOk(error);return Number(data??0);},

    async recommendedPartners(limit=6):Promise<RecommendedPartner[]> {
      const sb=await client(); const {data,error}=await sb.rpc("recommended_mentors_for_learner",{p_limit:limit}); assertOk(error);
      return asRows<Record<string,unknown>>(data).map(r=>({
        mentorId:String(r.mentor_id), mentorName:String(r.mentor_name??""), verifiedTitle:String(r.verified_title??""),
        domain:r.domain==null?null:String(r.domain), bio:r.bio==null?null:String(r.bio),
        ratingAvg:r.rating_avg==null?null:Number(r.rating_avg), ratingCount:Number(r.rating_count??0),
        sessionsCompleted:Number(r.sessions_completed??0), learnersTaught:Number(r.learners_taught??0),
        matchScore:Number(r.match_score??0), rankReasons:Array.isArray(r.rank_reasons)?r.rank_reasons.map(String):[],
        credentialCount:Number(r.credential_count??0), approvedLinkCount:Number(r.approved_link_count??0), endorsementCount:Number(r.endorsement_count??0),
      }));
    },

    async seasonalSpotlights(role:"learner"|"mentor",limit=3):Promise<SeasonalSpotlight[]>{const sb=await client();const{data,error}=await sb.rpc("seasonal_spotlights_for_current_user",{p_role:role,p_limit:limit});assertOk(error);return asRows<Record<string,unknown>>(data).map(r=>({id:String(r.id),title:String(r.title??""),summary:String(r.summary??""),eventType:String(r.event_type??"other"),sourceUrl:String(r.source_url??""),sourceLabel:String(r.source_label??""),officialSource:r.official_source===true,importantAt:r.important_at==null?null:String(r.important_at),visibleUntil:String(r.visible_until??""),priority:Number(r.priority??50),ctaLabel:String(r.cta_label??"Explore"),ctaHref:String(r.cta_href??"/search"),rankReason:String(r.rank_reason??"Relevant to your current field")}));},
    async adminSeasonalEvents():Promise<Record<string,unknown>[]>{const sb=await client();const{data,error}=await sb.rpc("admin_list_seasonal_events",{});assertOk(error);return asRows<Record<string,unknown>>(data);},
    async upsertSeasonalEvent(input:Record<string,unknown>):Promise<string>{const sb=await client();const{data,error}=await sb.rpc("admin_upsert_seasonal_event",input);assertOk(error);return String(data??"");},
  };
}
