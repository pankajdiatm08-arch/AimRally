import { z } from "zod";
import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
const schema=z.object({enabled:z.boolean(),behaviorSignalsEnabled:z.boolean(),digestCadence:z.enum(["off","weekly","biweekly","monthly"]),maxCards:z.number().int().min(2).max(12),quietMode:z.boolean()});
export async function GET(){const g=await requireRole(["learner"]);if(!g.ok)return fail(g.code,g.message,g.status);return ok(await store().v13.recommendationPreferences());}
export async function POST(req:Request){const g=await requireRole(["learner"]);if(!g.ok)return fail(g.code,g.message,g.status);if(!(await isEnabled("enableHyperPersonalRecommendations"))||!(await isEnabled("enableStrictDomainRecommendations")))return failDisabled();const p=schema.safeParse(await req.json().catch(()=>({})));if(!p.success)return failValidation(p.error);try{await store().v13.setRecommendationPreferences(p.data);return ok(p.data);}catch(e){return failFromError(e);}}
