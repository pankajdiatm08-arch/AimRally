/** Runtime flags, verticals and presentation terminology resolved for the current user/role. */
import { getIdentity } from "@/lib/auth/guards";
import { store, serviceStore, DB_CONFIGURED } from "@/lib/db";
import { terms, termsFromRecord, type Terms } from "@/config/terminology";

export type LearningCategory={key:string;label:string;sortOrder:number;active:boolean};
export type Vertical={key:string;label:string;category:string;sortOrder:number;requiresFeatureFlag:string|null;searchExample?:string|null;categoryLabel?:string|null;categorySortOrder?:number|null};
/**
 * Brand and theme overrides an admin has set (177). Empty means "use the
 * compiled defaults in `@/config/brand`" — which is the normal case.
 *
 * ⚠️  CARRIED IN THIS PAYLOAD ON PURPOSE, NOT FETCHED SEPARATELY.
 *
 *     `getConfig()` is already resolved once per request and cached for 5s
 *     per identity. Branding is needed by the root layout on every single
 *     page, including anonymous ones, so a separate fetch would add a query
 *     to every request in the product to read a table that changes roughly
 *     never.
 */
export type BrandingOverrides=Record<string,string>;
export type PlatformConfig={flags:Record<string,boolean>;flagSources:Record<string,string>;verticals:Vertical[];learningCategories:LearningCategory[];terms:Terms;branding:BrandingOverrides;degraded:boolean};
/** A platform-wide flag is on only when it and every declared ancestor ship to everyone. */
export type PlatformFlagRow={key:string;enabled:boolean;rollout:string;parentKey:string|null};

/**
 * Resolve a background-operation flag without a viewer. Audience targeting
 * and individual overrides deliberately do not apply to work that changes
 * shared platform state such as a scheduled storage cleanup.
 */
export function platformFlagOn(key:string,rows:ReadonlyMap<string,PlatformFlagRow>,depth=0):boolean{
  if(depth>10)return false;
  const row=rows.get(key);
  if(!row||row.enabled!==true||row.rollout!=="all")return false;
  return row.parentKey?platformFlagOn(row.parentKey,rows,depth+1):true;
}
const CACHE_MS=5_000;
const cache=new Map<string,{at:number;value:PlatformConfig}>();
/**
 * ⚠️  `branding:{}` IN THE CLOSED CASE IS THE CORRECT FAIL-CLOSED VALUE.
 *
 *     Rule 7 says fail closed on flags and fail open on cosmetics. Branding is
 *     the cosmetic case, and empty means "compiled defaults" — so a store
 *     outage renders the product under its built-in name rather than under no
 *     name at all. An unbranded page is a worse outage than a stale brand.
 */
const CLOSED:PlatformConfig={flags:{},flagSources:{},verticals:[],learningCategories:[],terms,branding:{},degraded:true};

export async function getConfig():Promise<PlatformConfig>{
  if(!DB_CONFIGURED)return CLOSED;
  try{
    const identity=await getIdentity();
    const key=identity?`${identity.userId}:${identity.activeRole??"none"}`:"anonymous";
    const hit=cache.get(key); if(hit&&Date.now()-hit.at<CACHE_MS)return hit.value;
    const data=store();
    const [flags,verticals,learningCategories,runtimeTerms,branding]=await Promise.all([
      data.config.effectiveFlags(identity?.activeRole??null),
      data.config.listVerticals(),
      data.config.listLearningCategories(),
      data.config.runtimeTerminology(identity?.activeRole??null),
      data.config.runtimeBranding(),
    ]);
    const flagMap=Object.fromEntries(flags.map((f)=>[f.key,f.enabled]));
    const categoryByKey=new Map(learningCategories.map((item)=>[item.key,item]));
    const value:PlatformConfig={
      flags:flagMap,
      flagSources:Object.fromEntries(flags.map((f)=>[f.key,f.source])),
      verticals:verticals
        .filter((v)=>!v.requiresFeatureFlag || flagMap[v.requiresFeatureFlag]===true)
        // A category is an approval record. The database prevents an enabled
        // child under an inactive category; this guard keeps a partial read
        // from turning into an invented category label on the public page.
        .filter((v)=>categoryByKey.has(v.category))
        .map((v)=>{
          const category=categoryByKey.get(v.category)!;
          return {key:v.key,label:v.label,category:v.category,sortOrder:v.sortOrder,requiresFeatureFlag:v.requiresFeatureFlag,searchExample:v.searchExample??null,categoryLabel:category.label,categorySortOrder:category.sortOrder};
        }),
      learningCategories,
      terms:termsFromRecord(runtimeTerms),
      /**
       * ⚠️  THE FLAG IS THE UNDO BUTTON, WHICH IS WHY IT GATES THE READ AND
       *     NOT THE WRITE.
       *
       *     Rows survive the flag being switched off, so an operator who sets
       *     an unreadable palette in production recovers with ONE TOGGLE
       *     instead of needing SQL access to delete rows — and their work is
       *     still there when they switch it back on. Gating the write instead
       *     would leave the bad palette live with no way back.
       */
      branding:flagMap.enableRuntimeBranding===true?branding:{},
      degraded:false,
    };
    cache.set(key,{at:Date.now(),value}); return value;
  }catch(error){console.error("[flags] store unreachable - failing closed",error);return CLOSED;}
}
export async function isEnabled(key:string):Promise<boolean>{return (await getConfig()).flags[key]===true;}
/**
 * Read a safety switch for a background worker. Unlike `isEnabled`, this
 * cannot be changed by the role or per-user override of the process caller.
 * A missing row, a listed rollout, a parent that is off, or an unreadable
 * database all answer false.
 */
export async function isPlatformFlagEnabled(key:string):Promise<boolean>{
  if(!DB_CONFIGURED)return false;
  try{
    const flags=await serviceStore().config.listFlags();
    const rows=new Map(flags.map((flag)=>[flag.key,{key:flag.key,enabled:flag.enabled===true,rollout:flag.rollout,parentKey:flag.parentKey}]));
    return platformFlagOn(key,rows);
  }catch(error){
    console.error("[flags] platform flag unreadable - failing closed",error instanceof Error?error.message:error);
    return false;
  }
}
export async function isVerticalEnabled(key:string):Promise<boolean>{return (await getConfig()).verticals.some((v)=>v.key===key);}
export function invalidateConfigCache():void{cache.clear();businessModelCache=null;}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  284 — WHICH BUSINESS MODEL PAID CLASSES RUN UNDER
 * ═══════════════════════════════════════════════════════════════════════
 *  `enableSellerModel` off = MARKETPLACE (the partner sells, a licensed
 *  aggregator collects on their behalf and splits). On = SELLER (the
 *  platform sells, learners pay the platform, the platform pays the partner
 *  after the class). The owner switches it in /admin/flags, either way, in
 *  production; nothing else changes text.
 *
 *  ⚠️  READ PLATFORM-WIDE, NEVER PER VIEWER — NOT THROUGH `isEnabled`.
 *      `isEnabled` resolves audiences and per-person overrides, so one
 *      override would show one learner "sold by the platform" while the
 *      invoice Postgres stamped for them says the partner sold it. The
 *      model is a single fact, so this reads the row the way the invoice
 *      stamp does (284's `stamp_invoice_business_model`, the 241/265 rule):
 *      on means `rollout = 'all'`, an ancestor that is off suppresses it,
 *      `listed` is off, audiences and overrides do not apply.
 *
 *  ⚠️  FAILS CLOSED TO MARKETPLACE — the model everything was built for and
 *      the one today's money path implements. Cached 5s like getConfig(),
 *      and cleared by invalidateConfigCache().
 */
export type BusinessModel="marketplace"|"seller";
export const SELLER_MODEL_FLAG="enableSellerModel";
type ModelFlagRow={key:string;enabled:boolean;rollout:string;parentKey:string|null};
/** Pure: the business model, given every flag row. */
export function businessModelFrom(rows:readonly ModelFlagRow[]):BusinessModel{
  const byKey=new Map(rows.map((r)=>[r.key,r]));
  let key:string|null=SELLER_MODEL_FLAG;
  for(let depth=0;key!==null;depth++){
    if(depth>10)return "marketplace";
    const row=byKey.get(key);
    if(!row||row.rollout!=="all"||row.enabled!==true)return "marketplace";
    key=row.parentKey&&row.parentKey.trim()!==""?row.parentKey:null;
  }
  return "seller";
}
let businessModelCache:{at:number;value:BusinessModel}|null=null;
export async function getBusinessModel():Promise<BusinessModel>{
  if(!DB_CONFIGURED)return "marketplace";
  if(businessModelCache&&Date.now()-businessModelCache.at<CACHE_MS)return businessModelCache.value;
  let value:BusinessModel="marketplace";
  try{
    const rows=await serviceStore().config.listFlags();
    value=businessModelFrom(rows.map((f)=>({key:f.key,enabled:f.enabled===true,rollout:f.rollout,parentKey:f.parentKey})));
  }catch(error){
    console.error("[flags] business model unreadable - marketplace until it reads",error instanceof Error?error.message:error);
  }
  // A failure is cached for the same 5s: fail closed without asking the
  // database again on every render of the home page.
  businessModelCache={at:Date.now(),value};
  return value;
}
