import { terms, termsFromRecord, type Terms } from "@/config/terminology";
import { getIdentity } from "@/lib/auth/guards";
import { DB_CONFIGURED, store } from "@/lib/db";

/** Request-aware public terminology. Fails safely to canonical labels. */
export async function getRuntimeTerms():Promise<Terms>{
  if(!DB_CONFIGURED)return terms;
  try{
    const identity=await getIdentity();
    const values=await store().config.runtimeTerminology(identity?.activeRole??null);
    return termsFromRecord(values);
  }catch(error){
    console.error("[terminology] unable to resolve runtime labels; using canonical terms",error);
    return terms;
  }
}
