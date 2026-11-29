import { fail,failFromError,ok } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
export async function GET(req:Request){const g=await requireRole(["mentor"]);if(!g.ok)return fail(g.code,g.message,g.status);const u=new URL(req.url);const limit=Math.max(1,Math.min(Number(u.searchParams.get("limit")??20)||20,50));const offset=Math.max(0,Number(u.searchParams.get("offset")??0)||0);try{return ok(await store().v16.mentorOpportunities(limit,offset));}catch(e){return failFromError(e);}}
