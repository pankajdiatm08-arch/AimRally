import { ok,fail,failFromError,failDisabled } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){const g=await requireRole(["learner","mentor"]);if(!g.ok)return fail(g.code,g.message,g.status);if(!(await isEnabled("enableResearchStudies")))return failDisabled();try{const {id}=await params;return ok({questions:await store().v13.researchQuestions(id)})}catch(e){return failFromError(e)}}
