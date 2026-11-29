import { z } from "zod";
import { ok,fail,failFromError,failValidation } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
const schema=z.object({studyId:z.string().uuid(),approve:z.boolean(),reason:z.string().min(5).max(1000)});
export async function GET(){const g=await requireScope("verification");if(!g.ok)return fail(g.code,g.message,g.status);if(!(await isEnabled("enableResearchStudies")))return ok({studies:[]});try{return ok({studies:await store().v13.researchForReview()})}catch(e){return failFromError(e)}}
export async function POST(req:Request){const g=await requireScope("verification");if(!g.ok)return fail(g.code,g.message,g.status);const p=schema.safeParse(await req.json().catch(()=>({})));if(!p.success)return failValidation(p.error);try{await store().v13.reviewResearch(p.data.studyId,p.data.approve,p.data.reason);return ok({reviewed:true})}catch(e){return failFromError(e)}}
