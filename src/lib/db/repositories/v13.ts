import type { Client } from "./support";
import { assertOk } from "./support";
import type { ImmersiveMediaItem, RecommendationDigestItem, RecommendationPreferences, ResearchParticipantSummary, ResearchQuestion, ResearchStudySummary, WebinarPollSummary, WebinarQuestionSummary } from "../types";

type ClientGetter = () => Promise<Client>;
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value as Record<string, unknown>[] : [];
const strings = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : [];

function mapResearchStudy(r:Record<string,unknown>):ResearchStudySummary { return { id:String(r.id),researcherId:String(r.researcher_id),title:String(r.title),institutionName:String(r.institution_name),purpose:String(r.purpose),studyMode:String(r.study_mode) as ResearchStudySummary["studyMode"],eligibilityText:String(r.eligibility_text),participantInformation:String(r.participant_information),ethicsReference:r.ethics_reference?String(r.ethics_reference):null,language:String(r.language??"en"),targetParticipants:Number(r.target_participants??0),durationMinutes:Number(r.duration_minutes??0),compensationPaise:Number(r.compensation_paise??0),recordingPolicy:String(r.recording_policy) as ResearchStudySummary["recordingPolicy"],retentionDays:Number(r.retention_days??90),status:String(r.status),createdAt:String(r.created_at)}; }

export function v13Repo(client: ClientGetter) {
  return {
    async configureWorkshop(input: { sessionId: string; preparation: string | null; materials: string[]; equipment: string[]; safety: string | null; showcase: boolean; secondCamera: boolean }) {
      const sb = await client(); const { error } = await sb.rpc("configure_workshop", { p_session_id: input.sessionId, p_preparation: input.preparation, p_materials: input.materials, p_equipment: input.equipment, p_safety: input.safety, p_showcase: input.showcase, p_second_camera: input.secondCamera }); assertOk(error);
    },
    async workshopSettings(sessionId: string) {
      const sb = await client(); const { data, error } = await sb.from("workshop_settings").select("*").eq("session_id", sessionId).maybeSingle(); assertOk(error);
      if (!data) return null; const r=data as Record<string,unknown>; return { sessionId:String(r.session_id), preparationInstructions:r.preparation_instructions?String(r.preparation_instructions):null, materials:strings(r.materials_json), equipment:strings(r.equipment_json), safetyInstructions:r.safety_instructions?String(r.safety_instructions):null, learnerShowcaseEnabled:r.learner_showcase_enabled===true, secondCameraRecommended:r.second_camera_recommended===true };
    },
    async configureWebinar(input: { sessionId: string; presenterLimit: number; chat: boolean; qna: boolean; polls: boolean }) {
      const sb = await client(); const { error } = await sb.rpc("configure_webinar", { p_session_id: input.sessionId, p_presenter_limit: input.presenterLimit, p_chat: input.chat, p_qna: input.qna, p_polls: input.polls }); assertOk(error);
    },
    async addImmersive(input: { sessionId: string; mediaType: string; title: string; storagePath?: string | null; externalUrl?: string | null; mimeType?: string | null; visibility: string }) {
      const sb = await client(); const { data, error } = await sb.rpc("add_session_immersive_media", { p_session_id: input.sessionId, p_media_type: input.mediaType, p_title: input.title, p_storage_path: input.storagePath ?? null, p_external_url: input.externalUrl ?? null, p_mime_type: input.mimeType ?? null, p_visibility: input.visibility }); assertOk(error); return String(data ?? "");
    },
    async immersive(sessionId: string): Promise<ImmersiveMediaItem[]> {
      const sb = await client(); const { data, error } = await sb.from("session_immersive_media").select("id,session_id,media_type,title,storage_path,external_url,mime_type,visibility").eq("session_id", sessionId).order("sort_order", { ascending: true }); assertOk(error);
      return list(data).map(r => ({ id: String(r.id), sessionId: String(r.session_id), mediaType: String(r.media_type) as ImmersiveMediaItem["mediaType"], title: String(r.title), storagePath: r.storage_path ? String(r.storage_path) : null, externalUrl: r.external_url ? String(r.external_url) : null, mimeType: r.mime_type ? String(r.mime_type) : null, visibility: String(r.visibility) as ImmersiveMediaItem["visibility"] }));
    },
    async createResearch(input: { title: string; institution: string; purpose: string; mode: string; eligibility: string; information: string; target: number; duration: number; compensationPaise: number; recordingPolicy: string; retentionDays: number; ethicsReference: string | null }) {
      const sb = await client(); const { data, error } = await sb.rpc("create_research_study", { p_title: input.title, p_institution: input.institution, p_purpose: input.purpose, p_mode: input.mode, p_eligibility: input.eligibility, p_information: input.information, p_target: input.target, p_duration: input.duration, p_compensation_paise: input.compensationPaise, p_recording_policy: input.recordingPolicy, p_retention_days: input.retentionDays, p_ethics_reference: input.ethicsReference }); assertOk(error); return String(data ?? "");
    },
    async myResearch(): Promise<ResearchStudySummary[]> {
      const sb=await client(); const {data,error}=await sb.from("research_studies").select("*").order("created_at",{ascending:false}).limit(100); assertOk(error); return list(data).map(mapResearchStudy);
    },
    async researchForReview(): Promise<ResearchStudySummary[]> {
      const sb=await client(); const {data,error}=await sb.from("research_studies").select("*").in("status",["pending_review","paused"]).order("created_at",{ascending:true}).limit(100); assertOk(error); return list(data).map(mapResearchStudy);
    },
    async reviewResearch(studyId:string,approve:boolean,reason:string) { const sb=await client(); const {error}=await sb.rpc("review_research_study",{p_study_id:studyId,p_approve:approve,p_reason:reason}); assertOk(error); },
    /**
     * The researcher workspace's participant list — through a projection, not
     * the table. Since 277 the table's policy no longer admits the researcher
     * (it would hand them `user_id`); `research_participants_for_study`
     * returns the same rows to the same callers, with no identity column.
     */
    async researchParticipants(studyId:string): Promise<ResearchParticipantSummary[]> { const sb=await client(); const {data,error}=await sb.rpc("research_participants_for_study",{p_study_id:studyId}); assertOk(error); return list(data).map(r=>({participantCode:String(r.participant_code),status:String(r.status),screeningAnswers:r.screening_answers&&typeof r.screening_answers==="object"?r.screening_answers as Record<string,unknown>:{},recordingConsented:r.recording_consented===true,consentedAt:String(r.consented_at)})); },
    async reviewResearchParticipant(studyId:string,participantCode:string,eligible:boolean) { const sb=await client(); const {error}=await sb.rpc("review_research_participant",{p_study_id:studyId,p_participant_code:participantCode,p_eligible:eligible}); assertOk(error); },
    async listResearch(): Promise<ResearchStudySummary[]> {
      const sb = await client(); const { data, error } = await sb.from("research_studies").select("*").in("status", ["approved", "recruiting"]).order("created_at", { ascending: false }).limit(100); assertOk(error);
      return list(data).map(mapResearchStudy);
    },
    async addResearchQuestion(input: { studyId: string; prompt: string; stage: ResearchQuestion["questionStage"]; responseType: ResearchQuestion["responseType"]; options: string[]; required: boolean; sortOrder: number }) {
      const sb=await client(); const {data,error}=await sb.rpc("add_research_question",{p_study_id:input.studyId,p_prompt:input.prompt,p_stage:input.stage,p_response_type:input.responseType,p_options:input.options,p_required:input.required,p_sort_order:input.sortOrder}); assertOk(error); return String(data??"");
    },
    async submitResearch(studyId:string) { const sb=await client(); const {error}=await sb.rpc("submit_research_study",{p_study_id:studyId}); assertOk(error); },
    async researchQuestions(studyId:string): Promise<ResearchQuestion[]> { const sb=await client(); const {data,error}=await sb.rpc("research_questions_for_study",{p_study_id:studyId}); assertOk(error); return list(data).map(r=>({id:String(r.id),prompt:String(r.prompt),questionStage:String(r.question_stage) as ResearchQuestion["questionStage"],responseType:String(r.response_type) as ResearchQuestion["responseType"],options:strings(r.options_json),required:r.required===true,sortOrder:Number(r.sort_order??0)})); },
    async joinResearch(input: { studyId: string; answers: Record<string, unknown>; consent: boolean; recordingConsent: boolean }) {
      const sb = await client(); const { data, error } = await sb.rpc("join_research_study", { p_study_id: input.studyId, p_answers: input.answers, p_consent: input.consent, p_recording_consent: input.recordingConsent }); assertOk(error); return String(data ?? "");
    },
    async webinarQuestions(sessionId: string): Promise<WebinarQuestionSummary[]> {
      const sb = await client(); const { data, error } = await sb.rpc("webinar_qna_for_session", { p_session_id: sessionId }); assertOk(error); return list(data).map(r => ({ id: String(r.id), body: String(r.body), status: String(r.status), answer: r.answer ? String(r.answer) : null, createdAt: String(r.created_at), voteCount: Number(r.vote_count ?? 0), viewerVoted: r.viewer_voted === true, viewerOwns: r.viewer_owns === true }));
    },
    async askWebinarQuestion(sessionId: string, body: string) { const sb = await client(); const { data, error } = await sb.rpc("ask_webinar_question", { p_session_id: sessionId, p_body: body }); assertOk(error); return String(data ?? ""); },
    async voteWebinarQuestion(questionId: string, voted: boolean) { const sb = await client(); const { error } = await sb.rpc("vote_webinar_question", { p_question_id: questionId, p_voted: voted }); assertOk(error); },
    async answerWebinarQuestion(questionId: string, answer: string) { const sb = await client(); const { error } = await sb.rpc("answer_webinar_question", { p_question_id: questionId, p_answer: answer }); assertOk(error); },
    async webinarPolls(sessionId: string): Promise<WebinarPollSummary[]> { const sb = await client(); const { data, error } = await sb.rpc("webinar_polls_for_session", { p_session_id: sessionId }); assertOk(error); return list(data).map(r => ({ id: String(r.id), question: String(r.question), options: strings(r.options_json), status: String(r.status), viewerOption: r.viewer_option == null ? null : Number(r.viewer_option), responseCounts: r.response_counts && typeof r.response_counts === "object" ? r.response_counts as Record<string, number> : {} })); },
    async createWebinarPoll(sessionId:string, question:string, options:string[]) { const sb=await client(); const {data,error}=await sb.rpc("create_webinar_poll",{p_session_id:sessionId,p_question:question,p_options:options}); assertOk(error); return String(data??""); },
    async respondWebinarPoll(pollId:string, optionIndex:number) { const sb=await client(); const {error}=await sb.rpc("respond_webinar_poll",{p_poll_id:pollId,p_option_index:optionIndex}); assertOk(error); },
    async exportResearch(studyId:string) { const sb=await client(); const {data,error}=await sb.rpc("export_research_responses",{p_study_id:studyId}); assertOk(error); return list(data); },
    async sweepRecommendationDigests(): Promise<number> { const sb=await client(); const {data,error}=await sb.rpc("generate_due_recommendation_digests",{p_limit:200}); assertOk(error); return Number(data??0); },
    async setRecommendationPreferences(input: RecommendationPreferences) { const sb = await client(); const { error } = await sb.rpc("set_recommendation_preferences", { p_enabled: input.enabled, p_behavior: input.behaviorSignalsEnabled, p_cadence: input.digestCadence, p_max_cards: input.maxCards, p_quiet: input.quietMode }); assertOk(error); },
    async recommendationPreferences(): Promise<RecommendationPreferences> { const sb = await client(); const { data, error } = await sb.from("recommendation_preferences").select("enabled,behavior_signals_enabled,digest_cadence,max_cards,quiet_mode").maybeSingle(); assertOk(error); const r = (data ?? {}) as Record<string, unknown>; return { enabled: r.enabled !== false, behaviorSignalsEnabled: r.behavior_signals_enabled === true, digestCadence: (String(r.digest_cadence ?? "biweekly") as RecommendationPreferences["digestCadence"]), maxCards: Number(r.max_cards ?? 6), quietMode: r.quiet_mode !== false }; },
    async recordRecommendationFeedback(kind: string, entityId: string, action: string, queryFingerprint?: string | null) { const sb = await client(); const { error } = await sb.rpc("record_recommendation_feedback", { p_kind: kind, p_entity_id: entityId, p_action: action, p_query_fingerprint: queryFingerprint ?? null }); assertOk(error); },
    async digest(): Promise<RecommendationDigestItem[]> { const sb = await client(); const { data, error } = await sb.rpc("my_recommendation_digest"); assertOk(error); return list(data).map(r => ({ entityKind: String(r.entity_kind), entityId: String(r.entity_id), title: String(r.title), href: String(r.href), reasons: strings(r.reasons), score: Number(r.score ?? 0), generatedAt: String(r.generated_at), expiresAt: String(r.expires_at) })); },
  };
}
