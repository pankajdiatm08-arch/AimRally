import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { setPartnerAvailabilitySchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";
async function guardMentor(){ const g=await requireRole(["mentor"]); if(!g.ok)return g; if(!(await isEnabled("enableInstantPartnerAvailability"))) return {ok:false as const,code:"FEATURE_DISABLED",message:"This is not available right now.",status:403}; return g; }
export async function GET(){ const g=await guardMentor(); if(!g.ok)return fail(g.code,g.message,g.status); try{return ok({availability:await store().learningFlow.myAvailability()});}catch(e){return failFromError(e);} }
export async function POST(req:Request){ const g=await guardMentor(); if(!g.ok)return g.code==="FEATURE_DISABLED"?failDisabled():fail(g.code,g.message,g.status); const parsed=setPartnerAvailabilitySchema.safeParse(await req.json().catch(()=>({}))); if(!parsed.success)return failValidation(parsed.error); try{return ok({availability:await store().learningFlow.setAvailability(parsed.data)});}catch(e){return failFromError(e);} }
export async function PATCH(){ const g=await guardMentor(); if(!g.ok)return g.code==="FEATURE_DISABLED"?failDisabled():fail(g.code,g.message,g.status); try{return ok({availability:await store().learningFlow.heartbeatAvailability()});}catch(e){return failFromError(e);} }
export async function DELETE(){ const g=await guardMentor(); if(!g.ok)return g.code==="FEATURE_DISABLED"?failDisabled():fail(g.code,g.message,g.status); try{return ok({availability:await store().learningFlow.setAvailability({available:false,windowMinutes:30,quickCallMinutes:30,note:null})});}catch(e){return failFromError(e);} }
