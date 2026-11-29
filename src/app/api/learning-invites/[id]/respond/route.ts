import { fail,failFromError,ok } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){const g=await requireRole(["learner"]);if(!g.ok)return fail(g.code,g.message,g.status);const {id}=await params;const body=await req.json().catch(()=>({})) as Record<string,unknown>;if(typeof body.accept!=="boolean")return fail("VALIDATION_FAILED","Choose accept or decline.",422,"accept");try{return ok({status:await store().v16.respondPartnerInvite(id,body.accept)});}catch(e){return failFromError(e);}}
