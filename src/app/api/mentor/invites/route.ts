import { fail,failFromError,failValidation,ok } from "@/lib/api/response";
import { partnerLearningInviteSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
export async function POST(req:Request){const g=await requireRole(["mentor"]);if(!g.ok)return fail(g.code,g.message,g.status);const p=partnerLearningInviteSchema.safeParse(await req.json().catch(()=>({})));if(!p.success)return failValidation(p.error);try{return ok({id:await store().v16.sendPartnerInvite(p.data.searchSignalId,p.data.sessionId,p.data.message??null)},201);}catch(e){return failFromError(e);}}
