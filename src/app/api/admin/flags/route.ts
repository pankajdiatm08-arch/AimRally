import { ok,fail,failFromError,failValidation } from "@/lib/api/response";
import { setFlagSchema,setFlagAudienceSchema,setFlagOverridesSchema,setFlagRolloutSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { invalidateConfigCache } from "@/lib/config/flags";
import { readJsonObject } from "@/lib/api/body";
import { paymentsReadiness, LIVE_MONEY_FLAGS } from "@/lib/payments/readiness";

export async function GET(req:Request){
  const guard=await requireScope("platform"); if(!guard.ok)return fail(guard.code,guard.message,guard.status);
  const key=new URL(req.url).searchParams.get("key"); const data=store();
  try{
    if(key)return ok({overrides:await data.config.flagOverrides(key)});
    /**
     * ⚠️  BOTH THE ROW AND THE RESOLUTION. `listFlags` returns what is
     *     STORED; `effectiveFlags` returns what the product actually reads.
     *     Since 164 those two legitimately disagree — a child under an
     *     off parent stores `enabled: true` and resolves `false` — and
     *     showing only the stored value made the console state the opposite
     *     of the truth with no way to tell.
     *
     *     Resolved with `null` role deliberately: the console is asking
     *     "what is this flag's state", not "what does it look like to a
     *     mentor", and an audience pin is already shown per row.
     */
    const[flags,verticals,learningCategories,effective]=await Promise.all([
      data.config.listFlags(),
      data.config.listVerticals(true),
      data.config.listLearningCategories(true),
      data.config.effectiveFlags(null),
    ]);
    /*
 * ⚠️  A FLAG READING "ON" IS NOT THE SAME AS MONEY BEING LIVE.
 *     `PAYMENTS_DRY_RUN` is a deploy-time env var an admin cannot reach,
 *     so switching `enablePayments` on yields the MOCK aggregator — which
 *     is safe, and which this console never said. Booleans and a sentence
 *     only; never any part of a credential (rule 9).
 */
return ok({flags,verticals,learningCategories,effective,paymentsReadiness:paymentsReadiness(),liveMoneyFlags:LIVE_MONEY_FLAGS});
  }catch(e){return failFromError(e);}
}

export async function PATCH(req:Request){
  const guard=await requireScope("platform"); if(!guard.ok)return fail(guard.code,guard.message,guard.status);
  const body=await readJsonObject(req);
  try{
    // Checked before `audience`, because a rollout change carries neither an
    // audience nor a boolean `enabled` and would otherwise fall through to
    // setFlagSchema and be rejected for a missing field it never had.
    if("rollout" in body){
      const parsed=setFlagRolloutSchema.safeParse(body); if(!parsed.success)return failValidation(parsed.error);
      const result=await store().config.setFlagRollout(parsed.data); invalidateConfigCache(); return ok(result);
    }
    if("audience" in body){
      const parsed=setFlagAudienceSchema.safeParse(body); if(!parsed.success)return failValidation(parsed.error);
      const result=await store().config.setFlagAudience(parsed.data); invalidateConfigCache(); return ok(result);
    }
    const parsed=setFlagSchema.safeParse(body); if(!parsed.success)return failValidation(parsed.error);
    const result=await store().config.setFlag(parsed.data.scope,parsed.data.key,parsed.data.enabled,parsed.data.reason); invalidateConfigCache(); return ok(result);
  }catch(e){return failFromError(e);}
}

export async function POST(req:Request){
  const guard=await requireScope("platform"); if(!guard.ok)return fail(guard.code,guard.message,guard.status);
  const parsed=setFlagOverridesSchema.safeParse(await readJsonObject(req)); if(!parsed.success)return failValidation(parsed.error);
  try{const result=await store().config.setFlagUserOverrides(parsed.data);invalidateConfigCache();return ok(result);}catch(e){return failFromError(e);}
}
