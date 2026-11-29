import { fail,failFromError,failValidation,ok } from "@/lib/api/response";
import { learnerPartnerDiscoveryPreferencesSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
export async function GET(){const g=await requireRole(["learner"]);if(!g.ok)return fail(g.code,g.message,g.status);try{return ok(await store().v16.learnerPartnerDiscoveryPreferences());}catch(e){return failFromError(e);}}
export async function PUT(req:Request){const g=await requireRole(["learner"]);if(!g.ok)return fail(g.code,g.message,g.status);const p=learnerPartnerDiscoveryPreferencesSchema.safeParse(await req.json().catch(()=>({})));if(!p.success)return failValidation(p.error);try{return ok(await store().v16.setLearnerPartnerDiscoveryPreferences(p.data));}catch(e){return failFromError(e);}}
