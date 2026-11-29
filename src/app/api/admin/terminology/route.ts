import { fail,failFromError,ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { invalidateConfigCache } from "@/lib/config/flags";
import { readJsonObject } from "@/lib/api/body";

const KEYS=["partner","partners","advisor","advisors","learner","learners","session","sessions","class","classes","campaign","campaigns","pool","pools","workshop","workshops","webinar","webinars"] as const;
export async function GET(){const guard=await requireScope("platform");if(!guard.ok)return fail(guard.code,guard.message,guard.status);try{return ok(await store().config.runtimeTerminologySettings());}catch(e){return failFromError(e);}}
export async function PATCH(req:Request){
 const guard=await requireScope("platform");if(!guard.ok)return fail(guard.code,guard.message,guard.status);
 const body=await readJsonObject(req) as Record<string,unknown>;const reason=String(body.reason??"").trim();const values=(body.values&&typeof body.values==="object"?body.values:{}) as Record<string,unknown>;
 if(reason.length<5)return fail("REASON_REQUIRED","Give a short audit reason.",422);
 const cleaned:Record<string,string>={};for(const key of KEYS){const value=String(values[key]??"").trim();if(value.length<2||value.length>40)return fail("VALIDATION_FAILED",`${key} must be 2–40 characters.`,422);cleaned[key]=value;}
 try{const updated=await store().config.updateRuntimeTerminology(cleaned,reason);invalidateConfigCache();return ok({updated});}catch(e){return failFromError(e);}
}
