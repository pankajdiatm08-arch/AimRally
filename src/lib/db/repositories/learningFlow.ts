import type { AvailabilityQueueEntry, LearnerActionItem, PartnerAvailability, SessionActionItem, SessionScratchpad } from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
const str=(v:unknown)=>String(v??"");
const num=(v:unknown)=>Number(v??0);
const nullable=(v:unknown)=>v==null?null:String(v);

export function learningFlowRepo(client:ClientGetter){
  return {
    async setAvailability(input:{available:boolean;windowMinutes:number;quickCallMinutes:number;note:string|null}){
      const sb=await client(); const {data,error}=await sb.rpc("set_partner_live_availability",{p_available:input.available,p_window_minutes:input.windowMinutes,p_quick_call_minutes:input.quickCallMinutes,p_note:input.note}); assertOk(error); return data as Record<string,unknown>;
    },
    async heartbeatAvailability(){ const sb=await client(); const {data,error}=await sb.rpc("heartbeat_partner_live_availability",{}); assertOk(error); return data as Record<string,unknown>; },
    async myAvailability(){ const sb=await client(); const {data,error}=await sb.rpc("my_partner_live_availability",{}); assertOk(error); return (data??{}) as Record<string,unknown>; },
    async availabilityFor(mentorId:string):Promise<PartnerAvailability|null>{
      const sb=await client(); const {data,error}=await sb.rpc("partner_live_availability_for",{p_mentor_id:mentorId}); assertOk(error);
      const r=(data??{}) as Record<string,unknown>; if(r.available!==true)return null;
      const verticalRaw=r.verticalKeys??r.vertical_keys;
      return {mentorId:str(r.mentorId??r.mentor_id??mentorId),mentorName:str(r.mentorName??r.mentor_name),verifiedTitle:str(r.verifiedTitle??r.verified_title),quickCallMinutes:num(r.quickCallMinutes??r.quick_call_minutes),note:nullable(r.note),availableUntil:str(r.availableUntil??r.available_until),lastHeartbeatAt:str(r.lastHeartbeatAt??r.last_heartbeat_at),verticalKeys:Array.isArray(verticalRaw)?verticalRaw.map(str):[]};
    },
    async activeAvailability(vertical:string|null,limit=20):Promise<PartnerAvailability[]>{
      const sb=await client(); const {data,error}=await sb.rpc("active_partner_availability",{p_vertical:vertical,p_limit:limit}); assertOk(error);
      return (Array.isArray(data)?data:[]).map((raw)=>{const r=raw as Record<string,unknown>; return {mentorId:str(r.mentor_id),mentorName:str(r.mentor_name),verifiedTitle:str(r.verified_title),quickCallMinutes:num(r.quick_call_minutes),note:nullable(r.note),availableUntil:str(r.available_until),lastHeartbeatAt:str(r.last_heartbeat_at),verticalKeys:Array.isArray(r.vertical_keys)?r.vertical_keys.map(str):[]};});
    },
    async joinAvailabilityQueue(mentorId:string,expiryHours=24):Promise<{id:string|null;availableNow:boolean;status:string}>{ const sb=await client(); const {data,error}=await sb.rpc("join_partner_availability_queue",{p_mentor_id:mentorId,p_expiry_hours:expiryHours}); assertOk(error); const r=(data??{}) as Record<string,unknown>; return {id:r.id==null?null:str(r.id),availableNow:r.availableNow===true||r.available_now===true,status:str(r.status)}; },
    async myAvailabilityQueue():Promise<AvailabilityQueueEntry[]>{ const sb=await client(); const {data,error}=await sb.rpc("my_partner_availability_queue",{}); assertOk(error); return (Array.isArray(data)?data:[]).map((raw)=>{const r=raw as Record<string,unknown>;return{id:str(r.id),mentorId:str(r.mentor_id),mentorName:str(r.mentor_name),status:(str(r.status)==="notified"?"notified":"waiting"),requestedAt:str(r.requested_at),expiresAt:str(r.expires_at),notifiedAt:nullable(r.notified_at)};}); },
    async cancelAvailabilityQueue(id:string){const sb=await client();const {error}=await sb.rpc("cancel_partner_availability_queue",{p_id:id});assertOk(error);},
    async scratchpad(sessionId:string):Promise<SessionScratchpad>{const sb=await client();const {data,error}=await sb.rpc("session_scratchpad",{p_session_id:sessionId});assertOk(error);const r=(data??{}) as Record<string,unknown>;return{sessionId:str(r.sessionId??r.session_id??sessionId),body:str(r.body),version:num(r.version),updatedAt:nullable(r.updatedAt??r.updated_at),editable:r.editable===true};},
    async saveScratchpad(sessionId:string,body:string,expectedVersion:number):Promise<SessionScratchpad>{const sb=await client();const {data,error}=await sb.rpc("save_session_scratchpad",{p_session_id:sessionId,p_body:body,p_expected_version:expectedVersion});assertOk(error);const r=(data??{}) as Record<string,unknown>;return{sessionId:str(r.sessionId??r.session_id??sessionId),body:str(r.body),version:num(r.version),updatedAt:nullable(r.updatedAt??r.updated_at),editable:r.editable===true};},
    async actionPlan(sessionId:string):Promise<SessionActionItem[]>{const sb=await client();const {data,error}=await sb.rpc("session_action_plan",{p_session_id:sessionId});assertOk(error);return(Array.isArray(data)?data:[]).map((raw)=>{const r=raw as Record<string,unknown>;return{id:str(r.id),sessionId:str(r.session_id),learnerId:str(r.learner_id),learnerName:str(r.learner_name),assignedBy:str(r.assigned_by),assignedByName:str(r.assigned_by_name),title:str(r.title),note:nullable(r.note),dueAt:nullable(r.due_at),completedAt:nullable(r.completed_at),createdAt:str(r.created_at)};});},
    async assignAction(input:{sessionId:string;learnerId:string|null;title:string;note:string|null;dueAt:string|null}):Promise<number>{const sb=await client();const {data,error}=await sb.rpc("assign_session_action_item",{p_session_id:input.sessionId,p_learner_id:input.learnerId,p_title:input.title,p_note:input.note,p_due_at:input.dueAt});assertOk(error);return num(data);},
    async setActionCompleted(id:string,completed:boolean){const sb=await client();const {error}=await sb.rpc("set_session_action_item_completed",{p_item_id:id,p_completed:completed});assertOk(error);},
    async myActionItems(limit=50):Promise<LearnerActionItem[]>{const sb=await client();const {data,error}=await sb.rpc("my_open_action_items",{p_limit:limit});assertOk(error);return(Array.isArray(data)?data:[]).map((raw)=>{const r=raw as Record<string,unknown>;return{id:str(r.id),sessionId:str(r.session_id),sessionTitle:str(r.session_title),title:str(r.title),note:nullable(r.note),dueAt:nullable(r.due_at),completedAt:nullable(r.completed_at),assignedByName:str(r.assigned_by_name),createdAt:str(r.created_at)};});},
  };
}
export type LearningFlowRepo=ReturnType<typeof learningFlowRepo>;
