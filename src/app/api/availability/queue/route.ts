import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { availabilityQueueCancelSchema, availabilityQueueSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
export const dynamic="force-dynamic";
async function gate(){const g=await requireRole(["learner"]);if(!g.ok)return g;if(!(await isEnabled("enableAvailabilityQueue")))return{ok:false as const,code:"FEATURE_DISABLED",message:"This is not available right now.",status:403};return g;}
export async function GET(){const g=await gate();if(!g.ok)return g.code==="FEATURE_DISABLED"?failDisabled():fail(g.code,g.message,g.status);try{return ok({queue:await store().learningFlow.myAvailabilityQueue()});}catch(e){return failFromError(e);}}
export async function POST(req:Request){const g=await gate();if(!g.ok)return g.code==="FEATURE_DISABLED"?failDisabled():fail(g.code,g.message,g.status);const parsed=availabilityQueueSchema.safeParse(await req.json().catch(()=>({})));if(!parsed.success)return failValidation(parsed.error);try{return ok({entry:await store().learningFlow.joinAvailabilityQueue(parsed.data.mentorId,parsed.data.expiryHours)});}catch(e){return failFromError(e);}}
export async function DELETE(req:Request){const g=await gate();if(!g.ok)return g.code==="FEATURE_DISABLED"?failDisabled():fail(g.code,g.message,g.status);const parsed=availabilityQueueCancelSchema.safeParse(await req.json().catch(()=>({})));if(!parsed.success)return failValidation(parsed.error);try{await store().learningFlow.cancelAvailabilityQueue(parsed.data.id);return ok({cancelled:true});}catch(e){return failFromError(e);}}
