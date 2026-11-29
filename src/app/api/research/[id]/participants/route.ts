import { z } from "zod";
import { ok,fail,failFromError,failValidation,failDisabled } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
const schema=z.object({participantCode:z.string().min(3).max(80),eligible:z.boolean()});
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){const g=await requireRole(["learner","mentor"]);if(!g.ok)return fail(g.code,g.message,g.status);if(!(await isEnabled("enableResearchStudies")))return failDisabled();try{const {id}=await params;return ok({participants:await store().v13.researchParticipants(id)})}catch(e){return failFromError(e)}}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){const g=await requireRole(["learner","mentor"]);if(!g.ok)return fail(g.code,g.message,g.status);const p=schema.safeParse(await req.json().catch(()=>({})));if(!p.success)return failValidation(p.error);try{const {id}=await params;await store().v13.reviewResearchParticipant(id,p.data.participantCode,p.data.eligible);return ok({reviewed:true})}catch(e){return failFromError(e)}}
