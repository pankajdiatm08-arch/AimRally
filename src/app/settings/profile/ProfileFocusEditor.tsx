"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Radar, Target, UserRound } from "lucide-react";
import TopicPicker from "@/components/common/TopicPicker";
import FormError from "@/components/common/FormError";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect, { type SheetOption } from "@/components/ui/SheetSelect";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import { searchTopicFor, topicHintFor } from "@/lib/discovery/searchExample";

type Vertical={key:string;label:string;category:string;searchExample?:string|null};
type Question={id:string;key:string;label:string;helpText:string|null;answerType:"text"|"single_select"|"multi_select"|"boolean";required:boolean;options:string[];sortOrder:number};
type Onboarding={enabled:boolean;settings?:{requireInstitution:boolean;requireAreaOfStudy:boolean;requireGoal:boolean;maxDynamicQuestions:number};questions:Question[]};
type Focus={primaryVerticalKey:string|null;currentLevel:number|null;currentGoalCode:string|null;institutionName:string|null;areaOfStudy:string|null;completedAt:string|null;answers:Record<string,unknown>};
type PartnerPrefs={discoverable:boolean;allowInvites:boolean;showActivityBand:boolean};
const GOALS=[{value:"exam",label:"Prepare for an exam / selection"},{value:"job",label:"Get ready for a role or placement"},{value:"promotion",label:"Grow in my current role"},{value:"skill",label:"Build a practical skill"},{value:"career_switch",label:"Move into another field"},{value:"certification",label:"Prepare for a certification"},{value:"project",label:"Complete a project"},{value:"other",label:"Other"}];
const LEVELS=[1,2,3,4,5];
/**
 * The fixed fields' labels, read by both the form and the save hint, so the
 * hint names a missing field in exactly the words the form labels it with.
 */
const FIELD_LABELS={field:"Main field right now",goal:"Current outcome",level:"Current level",institution:"College / institution",area:"Area of study / current field"} as const;
const pretty=(v:string)=>v.replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase());
const LEVEL_NAMES=["Starting","Foundation","Independent","Advanced","Expert"];

/**
 * ⚠️  A BOTTOM SHEET ON A PHONE, THE NATIVE SELECT FROM 640px (owner's outside
 *     review, 9 Oct). Same `id`, so every `<label htmlFor>` still names it and
 *     the journeys still find `#focus-field`, `#focus-goal`, `#focus-level` and
 *     `#focus-q-<key>`. Controlled (`value` + `onValueChange`), so the focus
 *     state stays the one source of truth exactly as with the plain selects.
 *     No `name`: there is no <form> here and nothing is submitted.
 *
 *     ⚠️  BELOW 640px THE NATIVE SELECT IS `display:none`, so a Playwright
 *         `selectOption` against it needs `{ force: true }` (or must drive
 *         the sheet) at a phone width.
 */
function FocusSelect({id,label,value,options,onPick}:{id:string;label:string;value:string;options:SheetOption[];onPick:(value:string)=>void}){
 return <SheetSelect id={id} label={label} value={value} onValueChange={onPick} groups={[{options}]}/>;
}

export default function ProfileFocusEditor({
 campaignReturnPath=null,
}:{
 /** Vetted by the server page; present only for the flagged username setup return. */
 campaignReturnPath?:string|null;
}){
 const router=useRouter();
 const terms=useTerms();
 const[verticals,setVerticals]=useState<Vertical[]>([]);const[flags,setFlags]=useState<Record<string,boolean>>({});const[focus,setFocus]=useState<Focus|null>(null);const[onboarding,setOnboarding]=useState<Onboarding>({enabled:false,questions:[]});const[topics,setTopics]=useState<string[]>([]);const[prefs,setPrefs]=useState<PartnerPrefs>({discoverable:false,allowInvites:false,showActivityBand:true});const[busy,setBusy]=useState(false);const[msg,setMsg]=useState("");const[identityMsg,setIdentityMsg]=useState("");const[identityErr,setIdentityErr]=useState("");const[err,setErr]=useState("");
 const[loadState,setLoadState]=useState<"loading"|"ready"|"error">("loading");
 const[loadError,setLoadError]=useState("");
 /**
  * ⚠️  THE NAME, WHICH THIS PAGE COULD NOT EDIT UNTIL NOW.
  *
  *     Reported directly: "there was an edit option when he visits his
  *     profile". There is — this page — and it edited field, goal, level,
  *     institution and area, but NOT the one thing most likely to be wrong:
  *     the name. It was writable exactly once, by `/api/register/learner`
  *     during onboarding, so a typo was permanent from the user's side.
  *
  *     `null` while loading, so the input is not briefly empty and then
  *     filled — which would look like the page had wiped their name.
  */
 const[fullName,setFullName]=useState<string|null>(null);
 /**
  * What the server last told us the name is, so `save()` can tell "edited"
  * from "loaded and untouched" and skip a PATCH nobody asked for.
  */
 const[loadedName,setLoadedName]=useState<string>("");
 /**
  * ⚠️  THE USERNAME, WHICH NOTHING COULD SET — A DEAD END WITH INSTRUCTIONS.
  *
  *     `phoneSignIn.ts` writes `username: null` on sign-up and the column is
  *     nullable, so anybody who joins by OTP has no username. `patchMeSchema`
  *     has always ACCEPTED one and `PATCH /api/me` has always written it —
  *     but no screen called it. Every `username:` sent by the UI is somebody
  *     ELSE'S (a cohort invite, adding institution staff, assigning an
  *     assessment).
  *
  *     Worse than merely missing: `/credentials` says "Save a username and
  *     enable the profile when you are ready to share it", telling a learner
  *     to do something the product provided no way to do.
  *
  *     A null username is not cosmetic. Every person-picker in the product
  *     resolves by username, so without one you cannot be invited to a
  *     cohort, added as institution staff, added as a co-teacher, targeted
  *     by a feature-flag override, or given a public profile at
  *     `/learners/[username]`.
  *
  *     Same shape as the `fullName` gap fixed alongside it, and the same
  *     resolution: one field, wired to the endpoint that already exists.
  */
 const[username,setUsername]=useState<string|null>(null);
 const[loadedUsername,setLoadedUsername]=useState<string>("");
 /**
  * ⚠️  WHICH (vertical, goal) THE LOADED QUESTIONS BELONG TO — `null` WHILE
  *     THEY ARE IN FLIGHT, AND THAT DISTINCTION IS THE WHOLE POINT.
  *
  *     The adaptive questions arrive from a SECOND fetch that only starts
  *     once a field and a goal are chosen. Until it lands, `onboarding.questions`
  *     is still `[]` — so "nothing is required" and "we have not asked yet"
  *     looked identical, Save enabled itself in that window, and a learner
  *     who clicked fast got `422 ONBOARDING_ANSWER_REQUIRED` from a server
  *     that knew about a question the page had not drawn yet.
  *
  *     Worse, the refusal surfaced as "Request could not be completed." —
  *     the generic fallback — so the message named neither the problem nor
  *     the field. The journey suite hit it on both widths.
  */
 const[questionsFor,setQuestionsFor]=useState<string|null>(null);
 const[questionsError,setQuestionsError]=useState("");
 const[questionsRetry,setQuestionsRetry]=useState(0);

 /**
  * Initial profile data has one explicit state machine: loading, ready or
  * failed. Previously a rejected `/api/onboarding/focus` request simply left
  * `focus === null`, and that same null was rendered as "Loading…" forever.
  * A network failure is recoverable; pretending it is still loading is not.
  */
 const loadProfile=useCallback(async()=>{
  setLoadState("loading");setLoadError("");setFocus(null);
  const controller=new AbortController();
  const timeout=window.setTimeout(()=>controller.abort(),15000);
  try{
   const responses=await Promise.all([
    fetch("/api/config",{cache:"no-store",signal:controller.signal}),
    fetch("/api/onboarding/focus",{cache:"no-store",signal:controller.signal}),
    fetch("/api/topics",{cache:"no-store",signal:controller.signal}),
    fetch("/api/settings/partner-discovery",{cache:"no-store",signal:controller.signal}),
    fetch("/api/me",{cache:"no-store",signal:controller.signal}),
   ]);
   const [configResponse,focusResponse,topicsResponse,prefsResponse,meResponse]=responses;
   const [configJson,focusJson,topicsJson,prefsJson,meJson]=await Promise.all(
    responses.map(r=>r.json().catch(()=>({ok:false,error:{message:"The server returned an unreadable response."}})))
   );
   if(!configResponse.ok||!configJson.ok){
    throw new Error(configJson.error?.message??"Could not load available learning fields.");
   }
   if(!focusResponse.ok||!focusJson.ok){
    throw new Error(focusJson.error?.message??"Could not load your learning profile.");
   }
   setVerticals(configJson.data.verticals??[]);setFlags(configJson.data.flags??{});
   /**
    * `currentLevel` is defaulted because the select already displays level 1.
    * State and the visible control must never disagree about whether the form
    * is complete.
    */
   setFocus({...focusJson.data,currentLevel:focusJson.data.currentLevel??1});
   setTopics(topicsResponse.ok&&topicsJson.ok?(topicsJson.data.mine?.learner??[]).map((t:{label?:string;slug?:string})=>t.label??t.slug??"").filter(Boolean):[]);
   if(prefsResponse.ok&&prefsJson.ok)setPrefs(prefsJson.data);

   // Identity is useful but not allowed to hold the whole focus editor
   // hostage. On failure, render editable blank fields instead of placeholders
   // that keep saying "Loading…" after the rest of the page is ready.
   const n=meResponse.ok&&meJson.ok?meJson.data.user?.fullName??"":"";
   const u=meResponse.ok&&meJson.ok?meJson.data.user?.username??"":"";
   setFullName(n);setLoadedName(n);setUsername(u);setLoadedUsername(u);
   setLoadState("ready");
  }catch(e){
   controller.abort();
   setFullName("");setUsername("");
   setLoadError(e instanceof DOMException&&e.name==="AbortError"
    ?"The profile request took too long. Check your connection and try again."
    :e instanceof Error?e.message:"Could not load your learning profile.");
   setLoadState("error");
  }finally{window.clearTimeout(timeout);}
 },[]);
 useEffect(()=>{void loadProfile();},[loadProfile]);
 useEffect(()=>{
  if(!focus?.primaryVerticalKey||!focus.currentGoalCode){
   setQuestionsFor(null);
   setQuestionsError("");
   setOnboarding({enabled:false,questions:[]});
   return;
  }

  const pair=`${focus.primaryVerticalKey}|${focus.currentGoalCode}`;
  const controller=new AbortController();
  let timedOut=false;
  const timeout=window.setTimeout(()=>{timedOut=true;controller.abort();},12000);
  // Clear FIRST: the questions in state belong to the previous pair, and
  // treating them as this pair's is how you get "ready" against the wrong
  // required set. Abort the older request too, otherwise a slower response
  // can overwrite the questions for the learner's newer selection.
  setQuestionsFor(null);
  setQuestionsError("");
  setOnboarding({enabled:false,questions:[]});
  const p=new URLSearchParams({vertical:focus.primaryVerticalKey,goal:focus.currentGoalCode});
  void fetch(`/api/onboarding/config?${p}`,{cache:"no-store",signal:controller.signal})
   .then(async r=>({response:r,json:await r.json().catch(()=>({ok:false,error:{message:"The server returned an unreadable response."}}))}))
   .then(({response,json})=>{
    if(!response.ok||!json.ok)throw new Error(json.error?.message??"Could not load the questions for this learning goal.");
    setOnboarding(json.data);
    setQuestionsFor(pair);
   })
   .catch(e=>{
    if(e instanceof DOMException&&e.name==="AbortError"&&!timedOut)return;
    setQuestionsError(timedOut
     ?"The questions took too long to load. Check your connection and try again."
     :e instanceof Error?e.message:"Could not load the questions for this learning goal.");
   })
   .finally(()=>window.clearTimeout(timeout));

  return()=>{window.clearTimeout(timeout);controller.abort();};
 },[focus?.primaryVerticalKey,focus?.currentGoalCode,questionsRetry]);
 function setAnswer(q:Question,v:unknown){setFocus(f=>f?{...f,answers:{...f.answers,[q.key]:v}}:f);}
 /**
  * ⚠️  NAME WHAT IS MISSING. A DISABLED BUTTON IS NOT AN ERROR MESSAGE.
  *
  *     `ready` used to be a bare boolean, so the only thing the page could do
  *     with an incomplete form was grey out Save and say nothing. `missing`
  *     is the same rules, evaluated one at a time, so the button can explain
  *     itself — and `ready` is now simply "nothing is missing", which keeps
  *     the two from ever disagreeing.
  *
  * ⚠️  LABELS AS THE FORM SHOWS THEM, NOT SPLICED INTO A SENTENCE.
  *
  *     This was lowercased into "Add … to save.", which read "Add which exam
  *     or selection process are you targeting? to save." — an admin-written
  *     onboarding label can be a whole question, and no sentence survives
  *     having one dropped into its middle. Verbatim labels in a list read
  *     correctly whatever their shape, and match the field on screen.
  */
 const missing=useMemo(()=>{
  if(!focus)return[] as string[];
  const out:string[]=[];
  if(!focus.primaryVerticalKey)out.push(FIELD_LABELS.field);
  if(!focus.currentGoalCode)out.push(FIELD_LABELS.goal);
  if(!focus.currentLevel)out.push(FIELD_LABELS.level);
  for(const q of onboarding.questions){
   if(!q.required)continue;
   const v=focus.answers[q.key];
   const answered=Array.isArray(v)?v.length>0:q.answerType==="boolean"?typeof v==="boolean":String(v??"").trim().length>0;
   if(!answered)out.push(q.label);
  }
  if(onboarding.settings?.requireInstitution&&String(focus.institutionName??"").trim().length<2)out.push(FIELD_LABELS.institution);
  if(onboarding.settings?.requireAreaOfStudy&&String(focus.areaOfStudy??"").trim().length<2)out.push(FIELD_LABELS.area);
  return out;
 },[focus,onboarding]);
 /**
  * A field and a goal are chosen but the questions for THAT pair have not
  * arrived. Distinct from `missing`: there is nothing for the person to do
  * except wait a moment, so it gets its own wording and its own hold on the
  * button rather than being phrased as a field they forgot.
  */
 const questionsPending=Boolean(focus?.primaryVerticalKey&&focus?.currentGoalCode&&!questionsError&&questionsFor!==`${focus.primaryVerticalKey}|${focus.currentGoalCode}`);
 const ready=focus!==null&&missing.length===0&&!questionsPending&&!questionsError;

 /**
  * ⚠️  IDENTITY SAVES ON ITS OWN BUTTON. IT MUST NOT WAIT ON `ready`.
  *
  *     The name and username first shipped inside the focus card, under the
  *     focus's Save — which is `disabled={busy || !ready || …}`, and `ready`
  *     demands a complete learning focus: a field, a goal, a level and an
  *     answer to every required onboarding question.
  *
  *     That locked the wrong door. Someone who joins by OTP has no focus AND
  *     no username, because `phoneSignIn.ts` writes `username: null` — so the
  *     one person who most needs a handle could not set one until they had
  *     finished an unrelated questionnaire. The field's own hint says
  *     "Without one, nobody can find you to invite you", which made the page
  *     state the consequence and withhold the remedy.
  *
  *     They are also genuinely separate concerns: `PATCH /api/me` and
  *     `PUT /api/onboarding/focus` are different endpoints with different
  *     validation, and neither needs the other to have succeeded.
  */
 const identityChanged=(fullName!==null&&fullName.trim()!==(loadedName??"")&&fullName.trim().length>=2)
  ||(username!==null&&username.trim()!==(loadedUsername??"")&&username.trim().length>0);

 /**
  * Returns whether anything was sent, so the focus save can stay silent about
  * identity when there was no identity change to report. Throws on refusal —
  * the caller owns the error surface.
  */
 async function saveIdentity(){
  const identityPatch: Record<string,string> = {};
  if(fullName!==null&&fullName.trim().length>=2&&fullName.trim()!==loadedName){
   identityPatch.fullName=fullName.trim();
  }
  if(username!==null&&username.trim()!==loadedUsername&&username.trim().length>0){
   identityPatch.username=username.trim();
  }
  if(Object.keys(identityPatch).length===0)return false;

  /**
   * Checked here as well as by Zod because the server's answer to a bad
   * handle is a generic validation failure, and the rule is short enough to
   * state plainly. The regex is `patchMeSchema`'s, copied deliberately: a
   * mismatch would show a message for a save that then succeeds, which is
   * worse than no message.
   */
  if(identityPatch.username&&!/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/.test(identityPatch.username)){
   throw new Error("A username is 3 to 40 characters: letters, numbers, dot, dash or underscore, starting with a letter or number.");
  }

  const m=await fetch("/api/me",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(identityPatch)});
  const mj=await m.json().catch(()=>({}));
  if(!mj.ok){
   /**
    * ⚠️  ONLY BLAME THE USERNAME IF A USERNAME WAS SENT.
    *
    *     A unique violation now arrives as `CONFLICT` (mapped in
    *     `toDataError`, because Postgres's own message reached the user as
    *     "500 — Something went wrong. Quote this if you get in touch." for
    *     the ordinary act of picking a taken handle).
    *
    *     But CONFLICT is a shared code. Claiming "that username is taken"
    *     on a save that changed only the NAME would be a confident lie
    *     about a field they did not touch — so the specific message is
    *     conditional on having actually sent one.
    */
   const raw=String(mj.error?.message??"");
   const conflict=mj.error?.code==="CONFLICT"||/duplicate|unique/i.test(raw);
   if(conflict&&identityPatch.username){
    throw new Error(`"${identityPatch.username}" is already taken. Try another username.`);
   }
   throw new Error(raw||"Could not save your name or username.");
  }
  if(identityPatch.fullName)setLoadedName(identityPatch.fullName);
  if(identityPatch.username)setLoadedUsername(identityPatch.username);
  return true;
 }

 function continueToCampaignRequest(){
  if(!campaignReturnPath)return false;
  router.replace(campaignReturnPath);
  router.refresh();
  return true;
 }

 async function saveIdentityOnly(){
  // Its own message and error, shown under its own button (review, 13 Oct:
  // a taken username was reported at the foot of the whole form).
  setBusy(true);setIdentityMsg("");setIdentityErr("");
  try{
   if(await saveIdentity()){
    if(continueToCampaignRequest())return;
    setIdentityMsg("Saved. Others can now find you by that username.");
    // The username banner is rendered by the server layout. Refresh that
    // layout after the profile mutation so it disappears immediately instead
    // of waiting for a full browser reload.
    router.refresh();
   }
  }catch(e){setIdentityErr(e instanceof Error?e.message:"Could not save your name or username.");document.getElementById("identity-username")?.focus();}
  finally{setBusy(false);}
 }

 async function save(){if(!focus)return;setBusy(true);setMsg("");setErr("");try{
  /**
   * ⚠️  THE NAME GOES TO `PATCH /api/me`, WHICH HAS ALWAYS ACCEPTED IT.
   *
   *     `patchMeSchema` covers username, fullName, preferredLanguage and
   *     timezone, and `PATCH /api/me` writes them. Nothing in the product
   *     called it — the endpoint existed and no screen used it, which is why
   *     a name looked unchangeable. A first attempt at this added `fullName`
   *     to the FOCUS schema instead; that was a second writer for one
   *     column and was backed out.
   *
   *     Sent only when it has loaded (`!== null`) and differs from what was
   *     loaded, so an untouched name is never re-sent, and `min(2)` cannot
   *     reject a save the user made about something else.
   */
  /**
   * Still saved from here too, so a person who edits their name and their
   * focus in one visit gets both from one click. `saveIdentity` is a no-op
   * when nothing identity-shaped changed.
   *
   * A name/username failure is reported under THOSE fields with focus back on
   * the username, never at the foot of the form (review, 14 Oct: this path
   * still used the form-wide error). The focus is not saved after it.
   */
  setIdentityErr("");setIdentityMsg("");
  try{await saveIdentity();}catch(e){setIdentityErr(e instanceof Error?e.message:"Could not save your name or username.");document.getElementById("identity-username")?.focus();return;}
   const r=await fetch("/api/onboarding/focus",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({primaryVerticalKey:focus.primaryVerticalKey,currentLevel:focus.currentLevel,currentGoalCode:focus.currentGoalCode,institutionName:focus.institutionName||null,areaOfStudy:focus.areaOfStudy||null,answers:focus.answers})});const j=await r.json();if(!j.ok)throw new Error(j.error?.message??"Could not save your learning focus.");const t=await fetch("/api/topics",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({role:"learner",topics})});const tj=await t.json();if(!tj.ok)throw new Error(tj.error?.message??"Your focus saved, but topics could not be updated.");if(flags.enablePartnerLearnerDiscovery===true){const p=await fetch("/api/settings/partner-discovery",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(prefs)});const pj=await p.json();if(!pj.ok)throw new Error(pj.error?.message??"Focus saved, but discovery preferences could not be updated.");}setFocus(j.data);if(continueToCampaignRequest())return;setMsg("Saved. Your home and digests now follow this focus.");}catch(e){setErr(e instanceof Error?e.message:"Could not save your profile.");}finally{setBusy(false);}}
 /*
  * The page (`page.tsx`) owns the column and the h1 now, so the error heading
  * is an h2. 9 Oct: the loading card sits on the same brand panel the loaded
  * form does, so nothing changes colour when it arrives; the error card keeps
  * its own red with a solid edge.
  */
 if(loadState==="loading")return <div aria-live="polite" aria-busy="true"><SectionPanel tone="brand"><div className="card overflow-hidden p-5 sm:p-6"><div className="h-2 w-24 animate-pulse rounded-full bg-accent"/><div className="mt-5 h-8 max-w-xl animate-pulse rounded-xl bg-muted"/><div className="mt-3 h-4 max-w-2xl animate-pulse rounded-lg bg-muted"/><div className="mt-8 grid gap-4 sm:grid-cols-2"><div className="h-24 animate-pulse rounded-2xl bg-accent"/><div className="h-24 animate-pulse rounded-2xl bg-muted"/></div><p className="mt-6 text-sm font-semibold text-muted-foreground">Loading your learning profile…</p></div></SectionPanel></div>;
 if(loadState==="error"||!focus)return <div><div className="card border-l-4 border-destructive/30 border-l-destructive bg-destructive/10 p-6 sm:p-8"><p className="eyebrow text-destructive">Profile unavailable</p><h2 className="mt-2 text-2xl font-bold">Your profile did not load</h2><p role="alert" className="mt-3 text-sm leading-relaxed text-foreground">{loadError||"The profile response was incomplete."} Your saved information has not been changed.</p><div className="mt-5 flex flex-wrap gap-3"><button type="button" className="btn-primary" onClick={()=>void loadProfile()}>Try again</button><Link href="/" className="btn-ghost">Back to your home</Link></div></div></div>;
 /*
  * Two panels, because these are two things: who you are (saved on its own
  * button, see `saveIdentity`) and what you are learning (saved by the page's
  * one primary action at the bottom). They used to share one card under a
  * focus heading, which made the name read as part of the questionnaire.
  *
  * 9 Oct colour pass: each heading sits on a tinted panel with its solid icon
  * chip, and the fields stay in a white card on it. Partner discovery is the
  * marigold one — it puts your learning need in front of people who could
  * teach it, which is demand gathering.
  *
  * ⚠️  NO STATIC COPY HERE MAY CONTAIN "saved", "taken" OR "could not". The
  *     username journey polls the page text for exactly those words to know
  *     its save has answered.
  */
 return <div className="space-y-6">
  <SectionPanel tone="brand" icon={UserRound} title="Your name and username" description="How people see you, and how they find you to invite you.">
  <div className="card space-y-5 p-5 sm:p-6">
   {campaignReturnPath&&<div className="notice-info text-sm">Choose a username, then continue to your learning request.</div>}
   {/*
     ⚠️  `identity-*`, NOT `focus-*`. THE PREFIX IS LOAD-BEARING.

         Every other field on this page is part of the LEARNING FOCUS, and
         `scripts/journey-ui.mjs` relies on that: it fills every empty
         `input[id^="focus-"]` with the string "Journey check" to get the
         form into a saveable state.

         These two are IDENTITY, not focus. Naming them `focus-name` and
         `focus-username` put them in the harness's blast radius — and
         "Journey check" contains a space, so it fails the username format
         CHECK. Today's personas all have a username already, so the filler
         skipped them and every journey stayed green; the very first persona
         WITHOUT one (anyone who joined by OTP) would have turned a working
         save into a 422 and blamed the product.

         The name goes first because it is the field a person came here to
         change, and the only one that was previously unreachable.
   */}
   <div>
    <label className="label" htmlFor="identity-name">Your name</label>
    <input
      id="identity-name"
      className="input"
      autoComplete="name"
      value={fullName ?? ""}
      placeholder={fullName === null ? "Loading…" : "e.g. Ravi Kumar"}
      onChange={e=>setFullName(e.target.value)}
    />
    <p className="mt-1 text-sm text-muted-foreground">
     Shown to the people you book and printed on your certificates.
    </p>
   </div>
   <div>
    <label className="label" htmlFor="identity-username">Your username</label>
    <input
      id="identity-username"
      className="input"
      autoComplete="username"
      value={username ?? ""}
      placeholder={username === null ? "Loading…" : "e.g. ravi.kumar"}
      onChange={e=>setUsername(e.target.value)}
    />
    {/*
      Says what it is FOR, not just what it is. A handle nobody can explain
      is a field nobody fills in — and an empty one has real consequences:
      every person-picker in the product resolves by username.
    */}
    <p className="mt-1 text-sm text-muted-foreground">
     How others add you to a batch, as a co-teacher or to an institution.
     Without one, nobody can invite you. 3 to 40 letters, numbers, dot, dash or underscore.
    </p>
   </div>
   {/*
     Its own button, deliberately. See `saveIdentity` — the focus Save is held
     until the whole learning focus is answered, and your name is not part of
     your learning focus. Disabled only when nothing changed, so it never sits
     enabled promising a save it would not perform.
   */}
   <div className="flex flex-wrap items-center gap-3">
    <button
      type="button"
      className="btn-ghost"
      disabled={busy||!identityChanged}
      onClick={()=>void saveIdentityOnly()}
    >
      {busy?"Saving…":campaignReturnPath?"Save and continue":"Save name and username"}
    </button>
    {!identityChanged&&(
      <span className="text-sm text-muted-foreground">Change your name or username to enable this.</span>
    )}
   </div>
   {identityMsg&&<p role="status" className="text-sm text-success">{identityMsg}</p>}
   {identityErr&&<FormError>{identityErr}</FormError>}
  </div>
  </SectionPanel>
  <SectionPanel tone="brand" icon={Target} title="Learning focus" description="Your suggestions follow this. Change it whenever your plans do; Search still covers everything.">
  <div className="card space-y-5 p-5 sm:p-6">
   <div><label className="label" htmlFor="focus-field">{FIELD_LABELS.field}</label><FocusSelect id="focus-field" label={FIELD_LABELS.field} value={focus.primaryVerticalKey??""} options={[{value:"",label:"Choose a field"},...verticals.map(v=>({value:v.key,label:v.label}))]} onPick={v=>setFocus(f=>f?{...f,primaryVerticalKey:v}:f)}/></div>
   <div className="grid gap-4 sm:grid-cols-2"><div><label className="label" htmlFor="focus-goal">{FIELD_LABELS.goal}</label><FocusSelect id="focus-goal" label={FIELD_LABELS.goal} value={focus.currentGoalCode??""} options={[{value:"",label:"Choose one"},...GOALS]} onPick={v=>setFocus(f=>f?{...f,currentGoalCode:v}:f)}/></div><div><label className="label" htmlFor="focus-level">{FIELD_LABELS.level}</label><FocusSelect id="focus-level" label={FIELD_LABELS.level} value={String(focus.currentLevel??1)} options={LEVELS.map(v=>({value:String(v),label:`${v}. ${LEVEL_NAMES[v-1]}`}))} onPick={v=>setFocus(f=>f?{...f,currentLevel:Number(v)}:f)}/></div></div>
   <TopicPicker value={topics} onChange={setTopics} label="Specific topics" hint={topicHintFor((()=>{const v=verticals.find((x)=>x.key===focus.primaryVerticalKey);return v?searchTopicFor(v.key,v.label,v.searchExample):null;})())}/>
   <div className="grid gap-4 sm:grid-cols-2"><div><label className="label" htmlFor="focus-institution">{FIELD_LABELS.institution} {onboarding.settings?.requireInstitution?"":"(optional)"}</label><input id="focus-institution" className="input" value={focus.institutionName??""} onChange={e=>setFocus({...focus,institutionName:e.target.value})} placeholder="e.g. college or employer"/></div><div><label className="label" htmlFor="focus-area">{FIELD_LABELS.area} {onboarding.settings?.requireAreaOfStudy?"":"(optional)"}</label><input id="focus-area" className="input" value={focus.areaOfStudy??""} onChange={e=>setFocus({...focus,areaOfStudy:e.target.value})} placeholder="e.g. subject or branch"/></div></div>
   {onboarding.questions.map(q=><div key={q.id}><label className="label" htmlFor={`focus-q-${q.key}`}>{q.label}{q.required?" *":""}</label>{q.answerType==="text"&&<input id={`focus-q-${q.key}`} className="input" value={String(focus.answers[q.key]??"")} onChange={e=>setAnswer(q,e.target.value)}/>} {q.answerType==="single_select"&&<FocusSelect id={`focus-q-${q.key}`} label={q.label} value={String(focus.answers[q.key]??"")} options={[{value:"",label:"Choose one"},...q.options.map(o=>({value:o,label:pretty(o)}))]} onPick={v=>setAnswer(q,v)}/>} {q.answerType==="boolean"&&<label className="flex items-center gap-2 text-sm"><input id={`focus-q-${q.key}`} type="checkbox" checked={focus.answers[q.key]===true} onChange={e=>setAnswer(q,e.target.checked)}/> Yes</label>} {q.answerType==="multi_select"&&<div className="flex flex-wrap gap-2">{q.options.map(o=>{const a=Array.isArray(focus.answers[q.key])?focus.answers[q.key] as string[]:[];return <button type="button" key={o} aria-pressed={a.includes(o)} className={`min-h-[2.75rem] rounded-full border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${a.includes(o)?"border-primary bg-accent text-accent-foreground":"border-input bg-card text-foreground hover:border-primary"}`} onClick={()=>setAnswer(q,a.includes(o)?a.filter(x=>x!==o):[...a,o])}>{pretty(o)}</button>;})}</div>}{q.helpText&&<p className="mt-1 text-sm text-muted-foreground">{q.helpText}</p>}</div>)}
  </div>
  </SectionPanel>
  {flags.enablePartnerLearnerDiscovery===true&&<SectionPanel tone="forming" icon={Radar} title={`Let ${terms.partnersLower} find your learning need`} description="Optional and off by default. Your contact details are never shown."><div className="card space-y-4 p-5 sm:p-6"><label className="flex gap-3 text-sm"><input type="checkbox" checked={prefs.discoverable} onChange={e=>setPrefs({...prefs,discoverable:e.target.checked,allowInvites:e.target.checked?prefs.allowInvites:false})}/><span><strong>Include my active learning intent in partner matching</strong><br/><span className="text-muted-foreground">Only verified {terms.partnersLower} in your field can see it.</span></span></label><label className="flex gap-3 text-sm"><input type="checkbox" disabled={!prefs.discoverable} checked={prefs.allowInvites} onChange={e=>setPrefs({...prefs,allowInvites:e.target.checked})}/><span><strong>Allow relevant class invitations</strong><br/><span className="text-muted-foreground">An invitation names the class. Your email and phone stay private.</span></span></label><label className="flex gap-3 text-sm"><input type="checkbox" disabled={!prefs.discoverable} checked={prefs.showActivityBand} onChange={e=>setPrefs({...prefs,showActivityBand:e.target.checked})}/><span><strong>Share roughly how active you are</strong><br/><span className="text-muted-foreground">For example “active this week”. Never your browsing history.</span></span></label></div></SectionPanel>}
  <div className="flex flex-wrap items-center gap-3"><button className="btn-primary" disabled={busy||!ready||flags.enableProfileFocusEditing===false} onClick={()=>void save()}>{busy?"Saving…":"Save learning profile"}</button><Link href="/" className="btn-ghost">Back to your home</Link>{flags.enableProfileFocusEditing===false&&<span className="text-sm text-urgent">Changing your learning focus is not open yet.</span>}
   {/* The flag notice above already explains a disabled button, so do not
       stack a second reason on top of it. */}
   {flags.enableProfileFocusEditing!==false&&questionsError&&
    <span role="alert" className="inline-flex flex-wrap items-center gap-2 text-sm text-destructive">{questionsError}<button type="button" className="font-bold underline" onClick={()=>setQuestionsRetry(v=>v+1)}>Retry questions</button></span>}
   {flags.enableProfileFocusEditing!==false&&!questionsError&&questionsPending&&
    <span role="status" className="text-sm text-muted-foreground">Loading a few more questions for that field…</span>}
   {flags.enableProfileFocusEditing!==false&&!questionsError&&!questionsPending&&missing.length>0&&
    <span role="status" className="text-sm text-muted-foreground">Still needed to save: {missing.join(", ")}</span>}</div>{msg&&<p role="status" className="text-sm text-success">{msg}</p>}{err&&<FormError>{err}</FormError>}
 </div>;
}
