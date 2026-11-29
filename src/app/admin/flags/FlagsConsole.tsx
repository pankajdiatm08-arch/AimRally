"use client";
import { useCallback,useEffect,useMemo,useState } from "react";
import { ChevronDown,ChevronRight } from "lucide-react";
import { Badge as UiBadge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useTerms } from "@/components/terminology/TerminologyProvider";

type Rollout="none"|"listed"|"all";
type Flag={key:string;label:string;enabled:boolean;rollout:Rollout;learnerEnabled:boolean|null;mentorEnabled:boolean|null;anonymousEnabled:boolean|null;description:string|null;category:string;riskLevel:"low"|"medium"|"high";lifecycle:string;isGuardrail:boolean;isConnected:boolean;parentKey:string|null;updatedBy:string|null;updatedAt:string|null};
type Vertical={key:string;label:string;category:string;enabled:boolean};
type LearningCategory={key:string;label:string;sortOrder:number;active:boolean};
type Override={userId:string;username:string|null;fullName:string|null;email:string|null;enabled:boolean;reason:string;updatedAt:string};
type Audience="learner"|"mentor"|"anonymous";
type Pending={kind:"flag"|"vertical";key:string;label:string;audience?:"global"|Audience;next:boolean|null;rollout?:Rollout};
const categoryLabels:Record<string,string>={learning:"Learning",delivery:"Live delivery",money:"Money",trust:"Trust & safety",growth:"Growth",support:"Support",operations:"Operations",experimental:"Experimental"};
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHY A FLAG'S CONTROLS ARE GREYED OUT
 * ═══════════════════════════════════════════════════════════════════════
 *  Every locked flag used to carry one badge: "not connected — no workflow
 *  behind it yet". An audit of all 162 showed that sentence is false for a
 *  third of them.
 *
 *  Of the 20 locked flags, six are GUARDRAILS whose behaviour is large and
 *  permanently on — `enableRescheduling` alone is referenced 28 times in
 *  migrations and 52 times in application code. Nothing reads the flag
 *  because there is deliberately no check: that is what makes automatic
 *  refunds and schedule-conflict limits impossible to switch off. Telling an
 *  operator "no workflow behind it yet" about mandatory learner protection
 *  is exactly backwards, and the one reading it is staff deciding what is
 *  safe to change.
 *
 *  Three states, three sentences. The controls stay disabled for all of
 *  them — the lock is right, only the explanation was wrong.
 */
function lockReason(f: Flag): string {
  if (f.lifecycle === "superseded") return "superseded — replaced, changing it does nothing";
  if (f.isGuardrail && f.enabled) return "always on — not switchable";
  if (f.isGuardrail) return "reserved — a guardrail for work not built yet";
  return "not built yet — no workflow behind it";
}

function lockTone(f: Flag): "safe" | "warn" | "neutral" {
  if (f.isGuardrail && f.enabled) return "safe";
  if (f.lifecycle === "superseded") return "neutral";
  return "warn";
}

type FlagFilter="all"|"enabled"|"high_risk"|"not_connected"|"changed_recently"|"audience_override"|"parent_suppressed";
const FLAG_FILTERS:{value:FlagFilter;label:string}[]=[
  {value:"all",label:"All"},
  {value:"enabled",label:"Effective ON"},
  {value:"high_risk",label:"High risk"},
  {value:"changed_recently",label:"Changed in 7 days"},
  {value:"audience_override",label:"Audience pinned"},
  {value:"parent_suppressed",label:"Parent-suppressed"},
  {value:"not_connected",label:"Not connected"},
];

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  OPERATOR GROUPS, NOT SCHEMA CATEGORIES
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  173 FLAGS PRESENTED AS EQUALS IS NOT A CONTROL PLANE, IT IS A LIST.
 *
 *     The eight `feature_flags.category` values are how the data is
 *     organised; they are not how somebody mid-incident thinks. An external
 *     review put the test precisely: an operator must be able to answer
 *
 *         "what can hurt payments right now?"
 *
 *     without visually scanning 173 rows. Flat alphabetical categories cannot
 *     answer that, because the dangerous ones are scattered through them.
 *
 *     So money and live delivery sort to the top — those are the two that
 *     move money and interrupt a class in progress — and experiments and
 *     infrastructure sort to the bottom. The DB categories are unchanged;
 *     only the reading order and the names are.
 */
const GROUP_ORDER:{category:string;label:string}[]=[
  {category:"money",label:"Payments & money"},
  {category:"delivery",label:"Live delivery"},
  {category:"trust",label:"Trust & identity"},
  {category:"learning",label:"Learning & assessments"},
  {category:"growth",label:"Discovery & growth"},
  {category:"support",label:"Support & notifications"},
  {category:"operations",label:"Infrastructure & operations"},
  {category:"experimental",label:"Experiments"},
];

/** Changed within the last seven days — the "what moved recently" question. */
function changedRecently(f: Flag): boolean {
  if (!f.updatedAt) return false;
  const when = Date.parse(f.updatedAt);
  return Number.isFinite(when) && Date.now() - when < 7 * 24 * 60 * 60 * 1000;
}

/** Any audience pinned to an explicit boolean rather than following the master. */
function audiencePinned(f: Flag): boolean {
  return f.learnerEnabled !== null || f.mentorEnabled !== null || f.anonymousEnabled !== null;
}

/*
 * Switches that must not be turned on until a lawyer has answered a question
 * the code cannot (outside review, 9 Oct). Shown on the row, in the danger
 * colour, so nobody flips one for a pilot without seeing why it is off.
 */
const LEGAL_HOLD: Record<string, string> = {
  enableStoreCreditRail:
    "A refund kept as a balance and spent later with independent partners may be a semi-closed prepaid payment instrument, which needs RBI authorisation. Under the marketplace model it also contradicts the invoice line that the platform does not hold learner funds. With this off, every refund goes back to how the learner paid. See docs/compliance.md.",
};
export default function FlagsConsole(){
 const terms=useTerms();
 const audienceLabel:Record<Audience,string>={learner:terms.learner,mentor:terms.partner,anonymous:"Anonymous"};
 const audiencePlural:Record<Audience,string>={learner:terms.learners,mentor:terms.partners,anonymous:"Anonymous users"};
 /**
  * ⚠️  THREE TABS, BECAUSE TWO OF THESE WERE THE SAME TAB AND SHOULD NOT BE.
  *
  *     "Tracks" used to hold the learning tracks a LEARNER chooses between —
  *     BPSC, CUET, SSC — immediately below the standing-request expiry
  *     window, the notification retention period, the milestone auto-split
  *     bounds and the idle session timeout.
  *
  *     Those are not the same kind of thing. One is the product's subject
  *     catalogue; the others are operational limits with retention and
  *     timeout semantics. Sharing a tab invited the mistake of reading a
  *     system policy as a learner-facing choice, and buried the catalogue
  *     under four forms nobody looking for it wanted.
  *
  *     `policies` is the new home for the operational half. No control was
  *     removed or renamed — only moved out of the learner's vocabulary.
  */
 const[flags,setFlags]=useState<Flag[]>([]),[verticals,setVerticals]=useState<Vertical[]>([]),[learningCategories,setLearningCategories]=useState<LearningCategory[]>([]),[tab,setTab]=useState<"flags"|"tracks"|"policies">("flags");
 const[query,setQuery]=useState(""),[category,setCategory]=useState("all"),[flagFilter,setFlagFilter]=useState<FlagFilter>("all");
 /**
  * ⚠️  `__reserved__` SAYS "Collapsed by default" IN ITS OWN COMMENT AND
  *     WAS NOT. The set started empty, so `collapsed.has("__reserved__")`
  *     was false and the whole reserved block — every flag with no runtime
  *     reader — rendered expanded under the live controls.
  *
  *     Found while fixing the screenshot sweep: once the console actually
  *     loaded its 174 rows instead of photographing "0 of 0", the page
  *     became tall enough to exceed the 32767px capture limit on three
  *     device profiles. An empty console had hidden how long this page is.
  */
 /**
  * ⚠️  AND EVEN COLLAPSING THE RESERVED BLOCK LEFT THE PAGE 52,157px TALL.
  *
  *     Measured with Playwright after that fix: **52,157px on desktop and
  *     82,156px on a Pixel 5**, 162 flag cards rendered at once. An external
  *     review reported 226,053px on the phone — higher because it predates
  *     the reserved-block fix — so that change helped and did not solve it.
  *
  *     82,000px is roughly 100 phone screens of scrolling to reach the last
  *     category. It is also past the browser's 32767px capture ceiling, so
  *     the screenshot sweep can only ever photograph the top of it.
  *
  *     ⚠️  NOTHING WAS MISSING FROM THIS PAGE. Search, a category select,
  *         seven quick filters, a pinned incident section and collapsible
  *         groups were all already here. The groups simply started OPEN, so
  *         every affordance for shortening the page existed and none of it
  *         was applied until the operator clicked. The default was the bug.
  *
  *     Now every category starts collapsed — headings and counts only — and
  *     `groupsForcedOpen` re-opens them the moment a query or filter narrows
  *     the set, because somebody who typed a search has already said what
  *     they want to see and must not have to expand groups to find it.
  *
  *     The "Live and consequential" section above is unaffected: it is
  *     pinned, unfiltered and always expanded, so the incident answer is
  *     still on screen with no clicks at all.
  */
 const[collapsed,setCollapsed]=useState<Set<string>>(new Set(["__reserved__"]));
 const[pending,setPending]=useState<Pending|null>(null),[reason,setReason]=useState(""),[busy,setBusy]=useState(false),[err,setErr]=useState("");
 const[overrideFlag,setOverrideFlag]=useState<Flag|null>(null),[overrides,setOverrides]=useState<Override[]>([]),[identifiers,setIdentifiers]=useState(""),[action,setAction]=useState<"set_on"|"set_off"|"clear">("set_on"),[result,setResult]=useState("");
 const[poolDays,setPoolDays]=useState(30),[poolOverride,setPoolOverride]=useState(true),[poolReason,setPoolReason]=useState(""),[poolBusy,setPoolBusy]=useState(false),[poolMsg,setPoolMsg]=useState("");
 const[notifyDays,setNotifyDays]=useState(5),[notifyMax,setNotifyMax]=useState(5),[notifyReason,setNotifyReason]=useState(""),[notifyBusy,setNotifyBusy]=useState(false),[notifyMsg,setNotifyMsg]=useState("");
 async function saveNotificationSettings(){setNotifyBusy(true);setNotifyMsg("");try{const r=await fetch("/api/admin/notification-settings",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({retentionDays:notifyDays,maxPerUser:notifyMax,reason:notifyReason})});const j=await r.json();if(j.ok){setNotifyMsg("Saved.");setNotifyReason("");}else setNotifyMsg(j.error?.message??"Could not save.");}finally{setNotifyBusy(false);}}
 const[splitMin,setSplitMin]=useState(2),[splitMax,setSplitMax]=useState(20),[splitReason,setSplitReason]=useState(""),[splitBusy,setSplitBusy]=useState(false),[splitMsg,setSplitMsg]=useState("");
 async function saveAutoSplitSettings(){setSplitBusy(true);setSplitMsg("");try{const r=await fetch("/api/admin/milestone-auto-split-settings",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({minParts:splitMin,maxParts:splitMax,reason:splitReason})});const j=await r.json();if(j.ok){setSplitMsg("Saved.");setSplitReason("");}else setSplitMsg(j.error?.message??"Could not save.");}finally{setSplitBusy(false);}}
 const[idleMinutes,setIdleMinutes]=useState(20),[graceMinutes,setGraceMinutes]=useState(5),[idleReason,setIdleReason]=useState(""),[idleBusy,setIdleBusy]=useState(false),[idleMsg,setIdleMsg]=useState(""),[idleEnforceable,setIdleEnforceable]=useState<boolean|null>(null);
 // 262: which field the signed-out landing page leads with when a visitor has not chosen. "" = none.
 const[featured,setFeatured]=useState<string>("exam"),[featuredReason,setFeaturedReason]=useState(""),[featuredBusy,setFeaturedBusy]=useState(false),[featuredMsg,setFeaturedMsg]=useState("");
 async function saveFeatured(){setFeaturedBusy(true);setFeaturedMsg("");try{const r=await fetch("/api/admin/landing-settings",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({featuredCategory:featured||null,reason:featuredReason})});const j=await r.json();if(j.ok){setFeaturedMsg("Saved. The landing page uses it from its next load.");setFeaturedReason("");}else setFeaturedMsg(j.error?.message??"Could not save.");}finally{setFeaturedBusy(false);}}
 async function saveIdleSettings(){setIdleBusy(true);setIdleMsg("");try{const r=await fetch("/api/admin/session-timeout",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({idleMinutes,graceMinutes,reason:idleReason})});const j=await r.json();if(j.ok){setIdleMsg("Saved. Applies to each session at its next keep-alive.");setIdleReason("");}else setIdleMsg(j.error?.message??"Could not save.");}finally{setIdleBusy(false);}}
 /**
  * What the product ACTUALLY reads, keyed by flag (164).
  *
  * Kept separate from `flags` on purpose: `flags` is the stored row and
  * this is the resolution, and since the parent chain became effective the
  * two legitimately disagree. Collapsing them would lose exactly the
  * information the badge below exists to show.
  */
 const[effective,setEffective]=useState<Record<string,{key:string;enabled:boolean;source:string}>>({});
 /**
  * ⚠️  STORED ON ≠ MONEY LIVE, AND THIS CONSOLE USED TO IMPLY OTHERWISE.
  *
  *     `PAYMENTS_DRY_RUN` is a deploy-time env var, so an admin switching
  *     `enablePayments` on gets the MOCK aggregator and no real money
  *     moves. Safe — and completely invisible here, which is its own
  *     defect: a screen that implies a state the system is not in. Same
  *     family as "0 of 0 controls shown" and as a stored value silently
  *     disagreeing with a resolved one.
  */
 const[readiness,setReadiness]=useState<{dryRun:boolean;credentialsPresent:boolean;webhookSecretPresent:boolean;blockedBy:string|null}|null>(null);
 const[liveMoneyFlags,setLiveMoneyFlags]=useState<string[]>([]);
 const[flagsLoaded,setFlagsLoaded]=useState(false);
 const load=useCallback(async()=>{
   const r=await fetch("/api/admin/flags");const j=await r.json();
    if(j.ok){setFlags(j.data.flags);setVerticals(j.data.verticals);setLearningCategories(j.data.learningCategories??[]);setReadiness(j.data.paymentsReadiness??null);setLiveMoneyFlags(j.data.liveMoneyFlags??[]);setEffective(Object.fromEntries((j.data.effective??[]).map((e:{key:string;enabled:boolean;source:string})=>[e.key,e])));}else setErr(j.error?.message??"Could not load release controls.");
   setFlagsLoaded(true);
   const pr=await fetch("/api/admin/pool-request-settings");const pj=await pr.json();
   if(pj.ok){setPoolDays(pj.data.defaultExpiryDays);setPoolOverride(pj.data.allowLearnerOverride);}
   const nr=await fetch("/api/admin/notification-settings");const nj=await nr.json();
   if(nj.ok){setNotifyDays(nj.data.retentionDays);setNotifyMax(nj.data.maxPerUser);}
   const sr=await fetch("/api/admin/milestone-auto-split-settings");const sj=await sr.json();
   if(sj.ok){setSplitMin(sj.data.minParts);setSplitMax(sj.data.maxParts);}
   const ir=await fetch("/api/admin/session-timeout");const ij=await ir.json();
   if(ij.ok){setIdleMinutes(ij.data.idleMinutes);setGraceMinutes(ij.data.graceMinutes);setIdleEnforceable(ij.data.enforceable===true);}
   const lr=await fetch("/api/admin/landing-settings");const lj=await lr.json();
   if(lj.ok)setFeatured(lj.data.featuredCategory??"");
 },[]);
 useEffect(()=>{void load();},[load]);
 async function savePoolSettings(){setPoolBusy(true);setPoolMsg("");try{const r=await fetch("/api/admin/pool-request-settings",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({defaultExpiryDays:poolDays,allowLearnerOverride:poolOverride,reason:poolReason})});const j=await r.json();if(j.ok){setPoolMsg("Saved.");setPoolReason("");}else setPoolMsg(j.error?.message??"Could not save.");}finally{setPoolBusy(false);}}
 /**
  * ⚠️  "EFFECTIVE ON" MEANS WHAT THE RESOLVER SAYS, NOT `enabled`.
  *
  *     This filter read `f.enabled`, which is the STORED value — and since
  *     164 a child under a switched-off parent stores `true` and resolves
  *     `false`. So "Enabled only" listed flags the product treats as off,
  *     which is the single most misleading thing a flag console can do.
  */
 const filtered=useMemo(()=>flags.filter(f=>{
   const live=effective[f.key];
   const isOn=live ? live.enabled : f.enabled;
   const passesFilter =
     flagFilter==="all"
     ||(flagFilter==="enabled"&&isOn)
     ||(flagFilter==="high_risk"&&f.riskLevel==="high")
     ||(flagFilter==="not_connected"&&!f.isConnected)
     ||(flagFilter==="changed_recently"&&changedRecently(f))
     ||(flagFilter==="audience_override"&&audiencePinned(f))
     ||(flagFilter==="parent_suppressed"&&live?.source==="parent_off");
   return (category==="all"||f.category===category)
     &&passesFilter
     &&(`${f.label} ${f.key} ${f.description??""}`).toLowerCase().includes(query.toLowerCase());
 }),[flags,category,flagFilter,query,effective]);

 /**
  * ⚠️  DISCONNECTED FLAGS LEAVE THE MAIN LIST ENTIRELY.
  *
  *     22 of the 173 have no runtime reader. They were interleaved with
  *     working switches, which is exactly the ambiguity that causes an
  *     incident mistake: during an outage an operator toggles something,
  *     sees no effect, and cannot tell whether the change failed or the flag
  *     was never wired. They get their own section, at the bottom, saying so.
  *
  *     NOT deleted — a reserved flag is future work and the key may already
  *     appear in a migration or a release plan.
  */
 const connectedFiltered=useMemo(()=>filtered.filter(f=>f.isConnected),[filtered]);
 const reservedFiltered=useMemo(()=>filtered.filter(f=>!f.isConnected),[filtered]);

 /**
  * The answer to "what can hurt payments right now?", pinned above
  * everything and NOT subject to the filters — a filter is how you lose the
  * one row that mattered.
  *
  * Money or high risk, effective ON, and actually wired. Plus any flag whose
  * stored and live states disagree, because that is the console lying and it
  * should be visible before anybody changes anything.
  */
 const needsAttention=useMemo(()=>flags.filter(f=>{
   const live=effective[f.key];
   if(!live) return false;
   const contradiction=live.enabled!==f.enabled;
   const dangerousAndLive=live.enabled&&f.isConnected&&(f.category==="money"||f.riskLevel==="high");
   return contradiction||dangerousAndLive;
 }),[flags,effective]);

 const grouped=useMemo(()=>{
   const byCat=new Map<string,Flag[]>();
   for(const f of connectedFiltered){const list=byCat.get(f.category)??[];list.push(f);byCat.set(f.category,list);}
   // Operator order, not alphabetical: money and live delivery first.
   const ordered:[string,Flag[]][]=[];
   for(const g of GROUP_ORDER){const list=byCat.get(g.category);if(list?.length){ordered.push([g.category,list]);byCat.delete(g.category);}}
   // Anything with a category GROUP_ORDER does not know about still shows,
   // rather than vanishing because the map is out of date.
   for(const [cat,list] of byCat) ordered.push([cat,list]);
   return ordered;
 },[connectedFiltered]);
 /*
  * ⚠️  A NARROWED LIST OPENS ITSELF. Somebody who typed "payout" or picked
  *     "High risk" has already stated what they want; making them then
  *     expand three groups to see it would be the collapse-by-default fix
  *     turning into its own usability bug. Only the DEFAULT view is
  *     collapsed.
  */
 const groupsForcedOpen=query.trim()!==""||category!=="all"||flagFilter!=="all";
 /*
  * Every category starts collapsed. Seeded from `grouped` after load rather
  * than from a hardcoded list, so a category added to the database later is
  * collapsed too — the opposite default would quietly re-lengthen the page.
  */
 useEffect(()=>{
   if(grouped.length===0)return;
   setCollapsed(prev=>{
     if(prev.has("__seeded__"))return prev;
     const next=new Set(prev);
     next.add("__seeded__");
     for(const [cat] of grouped) next.add(cat);
     return next;
   });
 },[grouped]);
 function toggleCollapsed(cat:string){setCollapsed(prev=>{const next=new Set(prev);if(next.has(cat))next.delete(cat);else next.add(cat);return next;});}
 async function commit(){if(!pending)return;setBusy(true);setErr("");try{const body=pending.kind==="vertical"?{scope:"vertical",key:pending.key,enabled:pending.next,reason}:pending.rollout?{key:pending.key,rollout:pending.rollout,reason}:{key:pending.key,audience:pending.audience??"global",enabled:pending.next,reason};const r=await fetch("/api/admin/flags",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const j=await r.json();if(j.ok){setPending(null);setReason("");await load();}else setErr(j.error?.message??"Change failed.");}finally{setBusy(false);}}
 async function openOverrides(flag:Flag){setOverrideFlag(flag);setResult("");const r=await fetch(`/api/admin/flags?key=${encodeURIComponent(flag.key)}`);const j=await r.json();setOverrides(j.ok?j.data.overrides:[]);}
 async function applyOverrides(){if(!overrideFlag)return;setBusy(true);setResult("");try{const list=identifiers.split(/[\n,]+/).map(v=>v.trim()).filter(Boolean);const r=await fetch("/api/admin/flags",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:overrideFlag.key,identifiers:list,action,reason})});const j=await r.json();if(j.ok){
  const unresolved=(j.data.unresolved??[]) as string[];
  // An identifier matching two people is REFUSED, not guessed — so it has
  // to be reported separately from "not found". Rolling it into one list
  // would tell the admin to go correct a typo that is not there.
  const ambiguous=(j.data.ambiguous??[]) as string[];
  const notes=[
    unresolved.length?`Not found: ${unresolved.join(", ")}`:"",
    ambiguous.length?`Matched more than one person, so skipped: ${ambiguous.join(", ")} — use the user id instead`:"",
  ].filter(Boolean);
  setResult(notes.length?`Applied. ${notes.join(". ")}`:"Applied to every matching user.");setIdentifiers("");const q=await fetch(`/api/admin/flags?key=${encodeURIComponent(overrideFlag.key)}`);const data=await q.json();if(data.ok)setOverrides(data.data.overrides);}else setResult(j.error?.message??"Could not apply overrides.");}finally{setBusy(false);}}
 return <div className="space-y-6 py-2">
  <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between"><div><p className="eyebrow">Platform operations</p><h1 className="mt-2 text-3xl font-bold">Release controls</h1><p className="mt-2 max-w-3xl text-sm text-muted-foreground">&ldquo;Off for everyone&rdquo; is the emergency stop and beats every list. Learner, {terms.partnerLower} and anonymous switches each independently follow the master until pinned. User overrides are explicit, auditable rows — not a hidden comma-separated setting.</p></div><div className="rounded-2xl border border-urgent/30 bg-urgent/10 px-4 py-3 text-xs text-foreground"><strong>Order:</strong> off for everyone → nobody, whatever the list says. Otherwise a named user wins, then &ldquo;only the people I list&rdquo; refuses everyone else, then the audience (or the master, if the audience was never pinned).</div></div>
  <div className="flex flex-wrap gap-2" role="group" aria-label="Console sections">
    <button className={tab==="flags"?"btn-primary":"btn-ghost"} onClick={()=>setTab("flags")}>Features</button>
    <button className={tab==="tracks"?"btn-primary":"btn-ghost"} onClick={()=>setTab("tracks")}>Learning tracks</button>
    {/* Retention, expiry, timeouts and bounds — system policy, not a learner concept. */}
    <button className={tab==="policies"?"btn-primary":"btn-ghost"} onClick={()=>setTab("policies")}>Platform policies</button>
  </div>
  {err&&<p role="alert" className="notice-error">{err}</p>}

  {/*
    ⚠️  SAID ONCE, AT THE TOP, WHERE A MONEY DECISION IS MADE.

        Not attached to each money flag as a badge: an operator about to
        switch payments on needs to know BEFORE they start reading rows,
        and repeating it nine times trains them to ignore it. The switches
        stay usable — this is not a block, it is the missing sentence.
  */}
  {readiness?.blockedBy&&<div className="notice-info" role="status">
    <p className="font-bold">Money is simulated in this environment.</p>
    <p className="mt-1 text-sm">{readiness.blockedBy}</p>
    <p className="mt-1 text-xs text-muted-foreground">
      Switching {liveMoneyFlags.length} payment control{liveMoneyFlags.length===1?"":"s"} on here makes the
      product behave as though money moves, against the mock aggregator. No
      learner is charged and no partner is paid until this is changed at
      deploy time — it is not a setting on this page.
    </p>
  </div>}

  {tab==="flags"?<>
   <div className="card grid gap-3 p-4 md:grid-cols-[1fr_220px]"><input className="input" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search controls, keys or descriptions" aria-label="Search release controls"/><select className="input" aria-label="Filter by category" value={category} onChange={e=>setCategory(e.target.value)}><option value="all">All categories</option>{Object.entries(categoryLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>
   <div className="flex flex-wrap gap-2" role="group" aria-label="Quick filters">{FLAG_FILTERS.map(f=><button key={f.value} className={flagFilter===f.value?"btn-primary text-xs":"btn-ghost text-xs"} onClick={()=>setFlagFilter(f.value)}>{f.label}</button>)}</div>
   {/* Before the first response this read "0 of 0 controls shown" — a count of nothing, stated as a fact. */}
   {!flagsLoaded?<p className="text-xs text-muted-foreground">Loading controls…</p>:
   <p className="text-xs text-muted-foreground">{connectedFiltered.length} of {flags.length} controls shown{flagFilter!=="all"||category!=="all"||query?" (filtered)":""}{reservedFiltered.length?` · ${reservedFiltered.length} reserved, listed separately below`:""}.
     {/* Say that they are closed, or a collapsed group reads as an empty one. */}
     {!groupsForcedOpen&&<> Groups are closed — open one, or search to filter across all of them.</>}</p>}

   {/*
     ⚠️  PINNED, AND DELIBERATELY NOT FILTERED.

         The question this answers is "what can hurt payments right now?" —
         asked during an incident, when the operator has not yet chosen a
         filter and should not have to. Applying the filters here would let a
         stale search box hide the one row that mattered.

         Two kinds of row qualify: live-and-dangerous (money or high risk,
         effective ON, actually wired), and CONTRADICTORY — where the stored
         value and the resolver disagree, which means this console is lying
         somewhere and that should be read before anything is changed.
   */}
   {needsAttention.length>0&&<section className="rounded-xl border-2 border-urgent/50 bg-urgent/5 p-4">
     <div className="flex flex-wrap items-baseline gap-2">
       <h2 className="font-bold">Live and consequential</h2>
       <span className="text-xs text-muted-foreground">({needsAttention.length}) — shown regardless of the filters above</span>
     </div>
     <p className="mt-1 text-xs text-muted-foreground">
       Money or high-risk controls the product is reading as ON right now, plus any
       whose stored and live states disagree. Start here during an incident.
     </p>
     <div className="mt-3 space-y-3">{needsAttention.map(f=><FlagCard key={`pinned-${f.key}`} f={f} resolved={effective[f.key]} onSetRollout={(next)=>setPending({kind:"flag",key:f.key,label:f.label,rollout:next,next:next==="all"})} onSetAudience={(audience,next)=>setPending({kind:"flag",key:f.key,label:f.label,audience,next})} onOverrides={()=>void openOverrides(f)} partnerLabel={terms.partner}/>)}</div>
   </section>}
   <div className="space-y-6">{grouped.map(([cat,list])=>{
     const isCollapsed=groupsForcedOpen?false:collapsed.has(cat);
     return <section key={cat}>
       <button type="button" className="flex w-full items-center gap-2 border-b border-input/60 pb-2 text-left hover:border-primary/60" onClick={()=>toggleCollapsed(cat)} aria-expanded={!isCollapsed}>
         {isCollapsed?<ChevronRight aria-hidden className="h-4 w-4 text-muted-foreground"/>:<ChevronDown aria-hidden className="h-4 w-4 text-muted-foreground"/>}
         {/*
           The OPERATOR name, not the schema's. `categoryLabels` is the data
           dictionary ("Money", "Growth"); GROUP_ORDER is how somebody
           mid-incident describes the same thing ("Payments & money",
           "Discovery & growth"). Falls back through both so a category added
           to the database later still renders a heading rather than a blank.
         */}
         <h2 className="font-bold">{GROUP_ORDER.find(g=>g.category===cat)?.label??categoryLabels[cat]??cat}</h2>
         <span className="text-xs text-muted-foreground">({list.length})</span>
       </button>
       {!isCollapsed&&<div className="mt-3 space-y-3">{list.map(f=><FlagCard key={f.key} f={f} resolved={effective[f.key]} onSetRollout={(next)=>setPending({kind:"flag",key:f.key,label:f.label,rollout:next,next:next==="all"})} onSetAudience={(audience,next)=>setPending({kind:"flag",key:f.key,label:f.label,audience,next})} onOverrides={()=>void openOverrides(f)} partnerLabel={terms.partner}/>)}</div>}
     </section>;
   })}

   {/*
     ⚠️  RESERVED FLAGS, SEPARATED FROM WORKING CONTROLS AND SAYING SO.

         22 of the 173 have no runtime reader. Sitting beside functioning
         switches, they create the ambiguity that produces incident
         mistakes: an operator toggles one, sees no effect, and cannot tell
         whether their change failed, the deploy is stale, or the flag was
         never wired at all.

         Collapsed by default and last. Not deleted: the keys exist in
         migrations and release plans, and removing them would break
         continuity for work that has not landed yet.
   */}
   {reservedFiltered.length>0&&<section className="rounded-xl border border-dashed border-border bg-muted/30 p-4">
     <button className="flex w-full items-center gap-2 text-left" onClick={()=>toggleCollapsed("__reserved__")} aria-expanded={!collapsed.has("__reserved__")}>
       {collapsed.has("__reserved__")?<ChevronRight aria-hidden className="h-4 w-4 text-muted-foreground"/>:<ChevronDown aria-hidden className="h-4 w-4 text-muted-foreground"/>}
       <h2 className="font-bold">Not connected / reserved</h2>
       <span className="text-xs text-muted-foreground">({reservedFiltered.length})</span>
     </button>
     <p className="mt-1 text-xs text-muted-foreground">
       <strong>Changing these values currently has no product effect.</strong> No code
       path reads them yet. They are kept because the keys are referenced by
       migrations and planned work — each row says which of the three reasons applies.
     </p>
     {!collapsed.has("__reserved__")&&<div className="mt-3 space-y-3">{reservedFiltered.map(f=><FlagCard key={f.key} f={f} resolved={effective[f.key]} onSetRollout={(next)=>setPending({kind:"flag",key:f.key,label:f.label,rollout:next,next:next==="all"})} onSetAudience={(audience,next)=>setPending({kind:"flag",key:f.key,label:f.label,audience,next})} onOverrides={()=>void openOverrides(f)} partnerLabel={terms.partner}/>)}</div>}
   </section>}
   </div>
  </>:tab==="tracks"?<>
   {/*
     The subject catalogue a learner picks from, on its own. Four
     operational forms used to sit above this list and pushed it off the
     first screen — see the note on the tab state.
   */}
   <p className="text-sm text-muted-foreground">
     The tracks a learner can choose between. A track switched off is <strong>absent</strong> from
     the product, not hidden: it cannot be selected even by crafting a request, and
     the same rule is enforced by row-level security.
   </p>
   <div className="card divide-y divide-border">{verticals.map(v=><div key={v.key} className="flex items-center justify-between gap-4 p-5"><div><p className="font-bold">{v.label}</p><p className="text-xs text-muted-foreground">{v.key} · {v.category}</p></div><UiSwitchRow label={v.label} on={v.enabled} onChange={()=>setPending({kind:"vertical",key:v.key,label:v.label,next:!v.enabled})}/></div>)}</div>
  </>:<>
   <p className="text-sm text-muted-foreground">
     Operational limits: how long things live, when they expire, and what bounds
     apply. Nothing here is a learner-facing choice — these are platform policies,
     and each one is audited with a mandatory reason.
   </p>
   <div className="card space-y-3 p-5">
   <p className="font-bold">Standing search-to-pool requests</p>
   <p className="text-xs text-muted-foreground">How long a learner&apos;s &ldquo;make this search discoverable&rdquo; request stays open before it silently expires.</p>
   <div className="flex flex-wrap items-end gap-4">
    <label className="text-xs font-medium">Default window (days)<input type="number" min={1} max={90} className="input mt-1 w-24" value={poolDays} onChange={e=>setPoolDays(Math.max(1,Math.min(90,Number(e.target.value)||30)))}/></label>
    <label className="flex items-center gap-2 text-xs font-medium"><input type="checkbox" checked={poolOverride} onChange={e=>setPoolOverride(e.target.checked)}/>Learners may choose their own window</label>
   </div>
   {!poolOverride&&<p className="text-xs text-urgent">Locked: every learner gets exactly {poolDays} days, no exceptions.</p>}
   <label className="label" htmlFor="pool-reason">Reason</label>
   <input id="pool-reason" className="input" value={poolReason} onChange={e=>setPoolReason(e.target.value)} placeholder="Release ticket or operational reason"/>
   <button className="btn-primary text-sm" disabled={poolBusy||poolReason.trim().length<3} onClick={()=>void savePoolSettings()}>{poolBusy?"Saving…":"Save"}</button>
   {poolMsg&&<p className="text-xs font-medium text-muted-foreground">{poolMsg}</p>}
  </div>
  <div className="card mt-4 space-y-3 p-5">
   <p className="font-bold">Notification retention</p>
   <p className="text-xs text-muted-foreground">A notification is deleted the moment its recipient opens it. This is only how long an unopened one survives before it is purged anyway.</p>
   <div className="flex flex-wrap items-end gap-4">
    <label className="text-xs font-medium">Retention (days)<input type="number" min={1} max={90} className="input mt-1 w-24" value={notifyDays} onChange={e=>setNotifyDays(Math.max(1,Math.min(90,Number(e.target.value)||5)))}/></label>
    <label className="text-xs font-medium">Max per learner (FIFO cap)<input type="number" min={1} max={200} className="input mt-1 w-24" value={notifyMax} onChange={e=>setNotifyMax(Math.max(1,Math.min(200,Number(e.target.value)||5)))}/></label>
   </div>
   <p className="text-xs text-muted-foreground">A new notification past this count evicts the oldest, independent of retention — a bounded FIFO stack per user.</p>
   <label className="label" htmlFor="notify-reason">Reason</label>
   <input id="notify-reason" className="input" value={notifyReason} onChange={e=>setNotifyReason(e.target.value)} placeholder="Release ticket or operational reason"/>
   <button className="btn-primary text-sm" disabled={notifyBusy||notifyReason.trim().length<3} onClick={()=>void saveNotificationSettings()}>{notifyBusy?"Saving…":"Save"}</button>
   {notifyMsg&&<p className="text-xs font-medium text-muted-foreground">{notifyMsg}</p>}
  </div>
  <div className="card mt-4 space-y-3 p-5">
   <p className="font-bold">Milestone auto-split bounds</p>
   <p className="text-xs text-muted-foreground">How many parts a mentor may divide one class into with the &ldquo;Split evenly&rdquo; shortcut. Manual one-at-a-time authoring is unaffected by this range.</p>
   <div className="flex flex-wrap items-end gap-4">
    <label className="text-xs font-medium">Minimum parts<input type="number" min={2} className="input mt-1 w-24" value={splitMin} onChange={e=>setSplitMin(Math.max(2,Number(e.target.value)||2))}/></label>
    <label className="text-xs font-medium">Maximum parts<input type="number" min={splitMin} max={200} className="input mt-1 w-24" value={splitMax} onChange={e=>setSplitMax(Math.min(200,Number(e.target.value)||20))}/></label>
   </div>
   <label className="label" htmlFor="split-reason">Reason</label>
   <input id="split-reason" className="input" value={splitReason} onChange={e=>setSplitReason(e.target.value)} placeholder="Release ticket or operational reason"/>
   <button className="btn-primary text-sm" disabled={splitBusy||splitReason.trim().length<3} onClick={()=>void saveAutoSplitSettings()}>{splitBusy?"Saving…":"Save"}</button>
   {splitMsg&&<p className="text-xs font-medium text-muted-foreground">{splitMsg}</p>}
  </div>
  {/* ⚠️  THE DURATIONS LIVE HERE, NEXT TO THE FLAG THAT GATES THEM. Two
          screens for one decision is how an operator ends up switching the
          feature on and never finding out the window is still 20 minutes. */}
  <div className="card mt-4 space-y-3 p-5">
   <p className="font-bold">Idle session timeout</p>
   <p className="text-xs text-muted-foreground">How long a signed-in tab may sit untouched before a warning appears, and how long that warning stays answerable before the session ends. Takes effect for each session at its next keep-alive, so an existing session may run out its old window once. Requires the <strong>Idle session timeout</strong> switch above.</p>
   {idleEnforceable===false&&<p className="notice-warning text-xs">Cannot be enforced on this deployment: <code>SESSION_ACTIVITY_SECRET</code> is not set, so the deadline cannot be signed. The switch above will not time anybody out until it is.</p>}
   <div className="flex flex-wrap items-end gap-4">
    <label className="text-xs font-medium">Idle before warning (minutes)<input type="number" min={1} max={1440} className="input mt-1 w-28" value={idleMinutes} onChange={e=>setIdleMinutes(Math.max(1,Math.min(1440,Number(e.target.value)||20)))}/></label>
    <label className="text-xs font-medium">Time to respond (minutes)<input type="number" min={1} max={60} className="input mt-1 w-28" value={graceMinutes} onChange={e=>setGraceMinutes(Math.max(1,Math.min(60,Number(e.target.value)||5)))}/></label>
    <p className="text-xs text-muted-foreground">Signed out after <strong>{idleMinutes+graceMinutes}</strong> idle minutes in total.</p>
   </div>
   <label className="label" htmlFor="idle-reason">Reason</label>
   <input id="idle-reason" className="input" value={idleReason} onChange={e=>setIdleReason(e.target.value)} placeholder="Release ticket, incident or shared-device complaint"/>
   <button className="btn-primary text-sm" disabled={idleBusy||idleReason.trim().length<3} onClick={()=>void saveIdleSettings()}>{idleBusy?"Saving…":"Save"}</button>
   {idleMsg&&<p className="text-xs font-medium text-muted-foreground">{idleMsg}</p>}
  </div>
  {/* 262. Was a hard-coded "exam first" inside the landing page's sort —
      a vertical decision nobody could see. Now it is stated, here. */}
  <div className="card mt-4 space-y-3 p-5" data-setting="featured-landing-field">
   <p className="font-bold">Featured landing field</p>
    <p className="text-xs text-muted-foreground">Which approved field the signed-out home page leads with when a visitor has not chosen one: the hero&rsquo;s learning pool, and the first of the upcoming classes. A visitor who picks a field sees only that field, whatever is set here.</p>
    <label className="text-xs font-medium" htmlFor="featured-field">Lead with
     <select id="featured-field" className="input mt-1 w-64" value={featured} onChange={e=>setFeatured(e.target.value)}>
      {(learningCategories.length?learningCategories.filter(category=>category.active).sort((a,b)=>a.sortOrder-b.sortOrder||a.label.localeCompare(b.label)):[
        {key:"exam",label:"Government exams",sortOrder:10,active:true},{key:"tech",label:"Software and tech",sortOrder:20,active:true},{key:"vocational",label:"Skilled trades",sortOrder:30,active:true},{key:"career",label:"Career and soft skills",sortOrder:40,active:true},{key:"research",label:"Research",sortOrder:50,active:true},{key:"wellness",label:"Health and wellbeing",sortOrder:60,active:true},
      ]).map(category=><option key={category.key} value={category.key}>{category.label}</option>)}
      <option value="">No featured field (neutral order)</option>
     </select>
   </label>
   <label className="label" htmlFor="featured-reason">Reason</label>
   <input id="featured-reason" className="input" value={featuredReason} onChange={e=>setFeaturedReason(e.target.value)} placeholder="Campaign, season or launch decision"/>
   <button className="btn-primary text-sm" disabled={featuredBusy||featuredReason.trim().length<3} onClick={()=>void saveFeatured()}>{featuredBusy?"Saving…":"Save"}</button>
   {featuredMsg&&<p className="text-xs font-medium text-muted-foreground">{featuredMsg}</p>}
  </div>
  </>}
  {pending&&<Modal title={`${pending.next===null?"Reset":pending.next?"Enable":"Disable"} ${pending.label}${pending.audience&&pending.audience!=="global"?` for ${audiencePlural[pending.audience]}`:""}`} onClose={()=>setPending(null)}><p className="text-sm text-muted-foreground">Scope: <strong>{pending.kind==="vertical"?"learning track":(!pending.audience||pending.audience==="global")?"master switch":`${audienceLabel[pending.audience]} audience`}</strong>.{pending.next===null&&" Resetting means this audience will follow the master switch again, rather than staying pinned."} A reason is mandatory and written to both audit trails.</p><label className="label mt-4" htmlFor="flag-reason">Reason</label><input id="flag-reason" autoFocus className="input" value={reason} onChange={e=>setReason(e.target.value)} placeholder="Release ticket, pilot cohort or incident reference"/><div className="mt-5 flex gap-2"><button className="btn-primary" disabled={busy||reason.trim().length<3} onClick={()=>void commit()}>{busy?"Applying…":"Apply change"}</button><button className="btn-ghost" onClick={()=>setPending(null)}>Cancel</button></div></Modal>}
  {overrideFlag&&<Modal wide title={`User overrides · ${overrideFlag.label}`} onClose={()=>setOverrideFlag(null)}><p className="text-sm text-muted-foreground">Paste usernames, user ids, email addresses or phone numbers, separated by commas or new lines. &ldquo;Force off&rdquo; exempts those users even when their role is on. &ldquo;Force on&rdquo; is what &ldquo;only the people I list&rdquo; reads — and it is still beaten by &ldquo;off for everyone&rdquo;.</p>{/* Labelled, not just placeheld. A placeholder disappears the moment
    somebody types and is not an accessible name — and on the screen that
    targets features at named users, "which box was which" matters. */}
<label className="label mt-4" htmlFor="ovr-ids">Users</label><textarea id="ovr-ids" className="input min-h-28" value={identifiers} onChange={e=>setIdentifiers(e.target.value)} placeholder="ravi, priya@mock.local, +91 98765 43210, 00000000-…"/><div className="mt-3 grid gap-3 md:grid-cols-2"><div><label className="label" htmlFor="ovr-action">What to apply</label><select id="ovr-action" className="input" value={action} onChange={e=>setAction(e.target.value as typeof action)}><option value="set_on">Force ON</option><option value="set_off">Force OFF / exempt</option><option value="clear">Clear override</option></select></div><div><label className="label" htmlFor="ovr-reason">Reason</label><input id="ovr-reason" className="input" value={reason} onChange={e=>setReason(e.target.value)} placeholder="Reason for this targeting change"/></div></div><button className="btn-primary mt-3" disabled={busy||!identifiers.trim()||reason.trim().length<3} onClick={()=>void applyOverrides()}>{busy?"Applying…":"Apply to users"}</button>{result&&<p className="mt-3 text-sm font-semibold">{result}</p>}<div className="mt-5 border-t border-border pt-4"><h3 className="text-sm font-bold">Current overrides</h3>{overrides.length===0?<p className="mt-2 text-sm text-muted-foreground">No user-specific rules.</p>:<div className="mt-2 space-y-2">{overrides.map(o=><div key={o.userId} className="flex items-start justify-between rounded-xl bg-muted px-3 py-2 text-sm"><div><p className="font-semibold">{o.username?`@${o.username}`:o.fullName??o.email??o.userId}</p><p className="text-xs text-muted-foreground">{o.reason}</p></div><Badge tone={o.enabled?"safe":"danger"}>{o.enabled?"forced on":"forced off"}</Badge></div>)}</div>}</div></Modal>}
 </div>;
}

/**
 * ⚠️  ONE CARD, EVERY DIMENSION AN EXTERNAL REVIEW ASKED FOR: a
 *     human-readable label (falling back to the key only if genuinely
 *     unset — see 044), a "not connected" badge for a flag no code path
 *     reads, three-state audience controls that show FOLLOWING THE MASTER
 *     as its own visible state rather than collapsing it into a boolean,
 *     and who/when it last changed.
 */
function FlagCard({f,resolved,onSetRollout,onSetAudience,onOverrides,partnerLabel}:{f:Flag;resolved:{enabled:boolean;source:string}|undefined;onSetRollout:(next:Rollout)=>void;onSetAudience:(a:Audience,next:boolean|null)=>void;onOverrides:()=>void;partnerLabel:string}){
 /**
  * Is this row telling the truth?
  *
  * ⚠️  SINCE 164 THE STORED VALUE AND THE RESOLVED VALUE CAN DISAGREE. A
  *     child under a switched-off parent stores `enabled: true` and
  *     resolves `false`, so the console showed a switch as ON for
  *     something the product treats as OFF — with nothing on the page
  *     naming the switch responsible. That is worse than no console.
  */
 const suppressed=resolved?.source==="parent_off";
  /*
   * `data-flag-row` is a TEST HOOK, and deliberately a stable one. The
   * screenshot sweep photographed this console reading "0 of 0 controls
   * shown" on BOTH desktop widths — the flags load client-side and the
   * shutter opened first — so the shot proved the opposite of what it was
   * added for. `shoot-screens.mjs` now waits for a row to exist, and it
   * needs something to wait on that a Tailwind class rename cannot
   * silently break.
   */
  return <article data-flag-row={f.key} className="card overflow-hidden shadow-soft">
    <div className="grid gap-4 p-5 lg:grid-cols-[minmax(220px,1fr)_auto]">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          {/*
            ⚠️  EFFECTIVE STATE FIRST, AND LOUDER THAN THE SWITCHES.

                The controls on the right show what is STORED. This shows
                what the product actually reads — and since 164 those two can
                disagree, because a child under a switched-off parent stores
                `true` and resolves `false`.

                An operator scanning for "what is live right now" was reading
                the switch positions, which is the wrong number. This is
                deliberately the first thing on the row and the only element
                with a solid fill, so the answer to "is this on?" is legible
                without interpreting three controls and a badge.

                Falls back to the stored value only when the resolver has not
                answered yet, and says so, rather than silently presenting a
                stored value as an effective one.
          */}
          <span
            className={`rounded-md px-2 py-0.5 text-xs font-medium uppercase tracking-wide ${
              resolved === undefined
                ? "bg-muted text-muted-foreground"
                : resolved.enabled
                  ? "bg-success text-white"
                  : "bg-foreground/70 text-white"
            }`}
            title={resolved === undefined
              ? "The resolver has not answered for this flag yet"
              : `Resolved by: ${resolved.source}`}
          >
            {resolved === undefined ? "stored " + (f.enabled ? "on" : "off") : resolved.enabled ? "live · on" : "live · off"}
          </span>
          <h3 className="font-semibold">{f.label}</h3>
          <Badge>{categoryLabels[f.category]??f.category}</Badge>
          <Badge tone={f.riskLevel==="high"?"danger":f.riskLevel==="medium"?"warn":"neutral"}>{f.riskLevel} risk</Badge>
          {f.isGuardrail&&<Badge tone="safe">guardrail</Badge>}
          {!f.isConnected&&<Badge tone={lockTone(f)}>{lockReason(f)}</Badge>}
          {suppressed&&<Badge tone="warn">off — {f.parentKey} is off</Badge>}
        </div>
        {/*
          ⚠️  CLAMPED TO TWO LINES, FULL TEXT ON HOVER, STILL SEARCHABLE.

              179 flags each rendered their entire description, and those
              run to several sentences — the longest row in the seed is 485
              characters. That is the single biggest reason this console
              reached ~20,000px on a phone: an operator hunting one switch
              scrolled past paragraphs about every other switch.

              Nothing is lost. `title` carries the full sentence, the filter
              above still matches the whole description (see the `query`
              predicate), and an expanded row is unaffected. This shortens
              the SCAN, not the information.
        */}
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground" title={f.description ?? undefined}>{f.description}</p>
        {LEGAL_HOLD[f.key]&&<p className="notice-danger mt-2 text-xs" data-legal-hold={f.key}><strong>Legal review required before switching this on.</strong> {LEGAL_HOLD[f.key]}</p>}
        {suppressed&&<p className="notice-warning mt-2 text-xs">This is switched on here, but the product reads it as off because <code>{f.parentKey}</code> is off. Turn that on first — changing anything on this row will not take effect until you do.</p>}
        <code className="mt-2 block text-xs text-muted-foreground">{f.key}</code>
        <p className="mt-2 text-xs text-muted-foreground">
          {f.updatedAt?<>Last changed {new Date(f.updatedAt).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"})}{f.updatedBy?` by ${f.updatedBy}`:""}</>:"Never changed since seeding."}
        </p>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <RolloutControl value={f.rollout} disabled={!f.isConnected} onSet={onSetRollout}/>
        <AudienceControl label="Learner" value={f.learnerEnabled} masterOn={f.enabled} disabled={!f.isConnected} onSet={(next)=>onSetAudience("learner",next)}/>
        <AudienceControl label={partnerLabel} value={f.mentorEnabled} masterOn={f.enabled} disabled={!f.isConnected} onSet={(next)=>onSetAudience("mentor",next)}/>
        <AudienceControl label="Anonymous" value={f.anonymousEnabled} masterOn={f.enabled} disabled={!f.isConnected} onSet={(next)=>onSetAudience("anonymous",next)}/>
        <button className="btn-ghost self-center text-xs" onClick={onOverrides}>User overrides</button>
      </div>
    </div>
  </article>;
}

/**
 * ⚠️  NAMED IN THE ADMIN'S WORDS, NOT THE SCHEMA'S. The column says
 *     none/listed/all; nobody thinks in those. What an operator is actually
 *     choosing is "who gets this" — and the middle option is the whole
 *     point of migration 125, so it says what it does rather than making
 *     anyone learn a word for it.
 *
 *     "Off for everyone" is FIRST and deliberately styled as the stop: it
 *     beats the user list, which is the one thing about this control that
 *     is not guessable from the labels.
 */
const ROLLOUTS:{value:Rollout;label:string;hint:string}[]=[
  {value:"none",label:"Off for everyone",hint:"Including anyone on the list below. Use this to stop a feature."},
  {value:"listed",label:"Only the people I list",hint:"Nobody else, whatever their role."},
  {value:"all",label:"On for everyone",hint:"Minus anyone you have forced off."},
];

function RolloutControl({value,disabled,onSet}:{value:Rollout;disabled:boolean;onSet:(next:Rollout)=>void}){
  const current=ROLLOUTS.find(r=>r.value===value)??ROLLOUTS[0]!;
  return <div className="flex flex-col gap-1">
    <span className="text-xs font-medium text-muted-foreground">Who gets this</span>
    <div role="radiogroup" aria-label="Who gets this feature"
      className="inline-flex overflow-hidden rounded-xl border border-input text-xs font-medium">
      {ROLLOUTS.map(r=>{
        const on=r.value===value;
        const tone=on
          ? r.value==="none"?"bg-destructive/15 text-destructive"
            :r.value==="listed"?"bg-urgent/20 text-foreground"
            :"bg-success/15 text-success"
          : "bg-card hover:enabled:bg-muted";
        return <button key={r.value} type="button" role="radio" aria-checked={on} disabled={disabled}
          title={disabled?"Not connected — no workflow reads this flag yet":r.hint}
          onClick={()=>onSet(r.value)}
          className={`px-2.5 py-1.5 transition disabled:cursor-not-allowed disabled:opacity-40 ${r.value!=="none"?"border-l border-input":""} ${tone}`}>
          {r.label}
        </button>;
      })}
    </div>
    <span className="text-xs text-muted-foreground">{current.hint}</span>
  </div>;
}

/**
 * Three real states, not a checkbox pretending to have two. `null` —
 * "follow the master switch" — is what migration 039 added and what the
 * repository used to erase on the way out by coalescing it into whatever
 * the master happened to be. Configurable regardless of whether the
 * master is currently on: `admin_set_flag_audience` never checked that,
 * only this component's own (now removed) `disabled` prop did.
 *
 * `disabled` is back, but on a different axis: `isConnected`, not
 * `masterOn`. Flipping an audience switch that no code path reads is the
 * same false confidence as flipping the master — the fix belongs here too.
 */
function AudienceControl({label,value,masterOn,disabled,onSet}:{label:string;value:boolean|null;masterOn:boolean;disabled:boolean;onSet:(next:boolean|null)=>void}){
  const state=value===null?"master":value?"on":"off";
  return <div className="flex flex-col items-center gap-1">
    <span className="text-xs font-medium text-muted-foreground">{label}</span>
    <div role="radiogroup" aria-label={`${label} audience`} className={`inline-flex overflow-hidden rounded-lg border border-input text-xs font-semibold ${disabled?"opacity-40":""}`}>
      <button type="button" role="radio" aria-checked={state==="master"} disabled={disabled} onClick={()=>onSet(null)}
        className={`px-2 py-1 transition disabled:cursor-not-allowed ${state==="master"?"bg-muted":"bg-card hover:enabled:bg-muted"}`}>Master</button>
      <button type="button" role="radio" aria-checked={state==="on"} disabled={disabled} onClick={()=>onSet(true)}
        className={`border-l border-input px-2 py-1 transition disabled:cursor-not-allowed ${state==="on"?"bg-success/15 text-success":"bg-card hover:enabled:bg-muted"}`}>On</button>
      <button type="button" role="radio" aria-checked={state==="off"} disabled={disabled} onClick={()=>onSet(false)}
        className={`border-l border-input px-2 py-1 transition disabled:cursor-not-allowed ${state==="off"?"bg-destructive/15 text-destructive":"bg-card hover:enabled:bg-muted"}`}>Off</button>
    </div>
    {state==="master"&&<span className="text-xs text-muted-foreground">= {masterOn?"on":"off"} today</span>}
  </div>;
}

function UiSwitchRow({label,on,onChange}:{label:string;on:boolean;onChange:()=>void}){
  return <button type="button" role="switch" aria-checked={on} aria-label={`${label}: ${on?"on":"off"}`} onClick={onChange}
    className={`rounded-full border px-3 py-1 text-xs font-bold ${on?"border-success/40 bg-success/15 text-success":"border-destructive/30 bg-destructive/10 text-destructive"}`}>
    {on?"On":"Off"}
  </button>;
}
function Badge({children,tone="neutral"}:{children:React.ReactNode;tone?:"neutral"|"warn"|"danger"|"safe"}){const variant={neutral:"secondary",warn:"warning",danger:"destructive",safe:"success"}[tone] as "secondary"|"warning"|"destructive"|"success";return <UiBadge variant={variant}>{children}</UiBadge>}
function Modal({title,onClose,children,wide=false}:{title:string;onClose:()=>void;children:React.ReactNode;wide?:boolean}){return <Dialog open onOpenChange={o=>{if(!o)onClose();}}><DialogContent wide={wide} aria-label={title}><DialogTitle>{title}</DialogTitle><div className="mt-3">{children}</div></DialogContent></Dialog>}
