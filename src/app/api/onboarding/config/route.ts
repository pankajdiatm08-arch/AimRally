import { fail,failFromError,ok } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
export async function GET(req:Request){const guard=await requireRole(["learner"]);if(!guard.ok)return fail(guard.code,guard.message,guard.status);const u=new URL(req.url);try{return ok(await store().v16.onboardingConfig(u.searchParams.get("vertical"),u.searchParams.get("goal")));}catch(e){return failFromError(e);}}
