import type { OpenBadgeMetadataPreview, SkillCredential, SkillCredentialClaim } from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
const num = (value: unknown) => Number(value ?? 0);
const str = (value: unknown) => String(value ?? "");

const claimFrom = (r: Record<string, unknown>): SkillCredentialClaim => ({
  valid: r.valid !== false,
  learnerName: str(r.learner_name ?? r.learnerName),
  skillName: str(r.skill_name ?? r.skillName),
  sessionTitle: str(r.session_title ?? r.sessionTitle),
  assessmentTitle: str(r.assessment_title ?? r.assessmentTitle),
  mentorName: str(r.mentor_name ?? r.mentorName),
  mentorTitle: str(r.mentor_title ?? r.mentorTitle),
  verticalKey: str(r.vertical_key ?? r.verticalKey),
  scoreBps: num(r.score_bps ?? r.scoreBps),
  passBps: num(r.pass_bps ?? r.passBps),
  projectTitle: str(r.project_title ?? r.projectTitle),
  evidenceUrl: str(r.evidence_url ?? r.evidenceUrl),
  criteriaText: str(r.criteria_text ?? r.criteriaText),
  mentorEndorsement: str(r.mentor_endorsement ?? r.mentorEndorsement),
  issuedAt: str(r.issued_at ?? r.issuedAt),
});

export function skillCredentialsRepo(client: ClientGetter) {
  return {
    async issue(input: { attemptId:string; skillName:string; projectTitle:string; evidenceUrl:string; criteriaText:string; mentorEndorsement:string }): Promise<{id:string;code:string}> {
      const sb=await client();
      const {data,error}=await sb.rpc("issue_skill_credential",{
        p_attempt_id:input.attemptId,p_skill_name:input.skillName,p_project_title:input.projectTitle,
        p_evidence_url:input.evidenceUrl,p_criteria_text:input.criteriaText,p_mentor_endorsement:input.mentorEndorsement,
      });
      assertOk(error); const r=(data??{}) as Record<string,unknown>; return {id:str(r.id),code:str(r.code)};
    },

    async mine(): Promise<SkillCredential[]> {
      const sb=await client(); const {data,error}=await sb.rpc("my_skill_credentials",{}); assertOk(error);
      return (Array.isArray(data)?data:[]).map((raw) => {
        const r=raw as Record<string,unknown>;
        return {...claimFrom({...r,valid:r.revoked!==true}),id:str(r.id),code:str(r.code),revoked:r.revoked===true};
      });
    },

    async verify(code:string): Promise<SkillCredentialClaim|null> {
      const sb=await client(); const {data,error}=await sb.rpc("verify_skill_credential",{p_code:code});
      if(error)return null; const rows=Array.isArray(data)?data:[]; return rows[0]?claimFrom(rows[0] as Record<string,unknown>):null;
    },

    async revoke(code:string,reason:string): Promise<void> {
      const sb=await client(); const {error}=await sb.rpc("revoke_skill_credential",{p_code:code,p_reason:reason}); assertOk(error);
    },
  };
}

export type SkillCredentialsRepo=ReturnType<typeof skillCredentialsRepo>;
export type { OpenBadgeMetadataPreview };
