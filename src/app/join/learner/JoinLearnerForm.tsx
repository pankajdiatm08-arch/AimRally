"use client";
import { useEffect, useMemo, useState } from "react";
import { Compass, Target, UserRound } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import TopicPicker from "@/components/common/TopicPicker";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect, { type SheetOption } from "@/components/ui/SheetSelect";
import { useRouter } from "next/navigation";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import type { Vertical } from "@/lib/config/flags";
import { fieldOptions } from "@/lib/landing/fieldChoice";
import FormError from "@/components/common/FormError";
import { requestApi } from "@/lib/api/client";

type Question={id:string;key:string;label:string;helpText:string|null;answerType:"text"|"single_select"|"multi_select"|"boolean";required:boolean;options:string[];sortOrder:number};
type Onboarding={enabled:boolean;settings?:{requireInstitution:boolean;requireAreaOfStudy:boolean;requireGoal:boolean;maxDynamicQuestions:number};questions:Question[]};
const STAGES=[{value:"class_12",label:"Class 12 / school"},{value:"graduate",label:"Graduate"},{value:"working",label:"Working professional"},{value:"repeat_aspirant",label:"Repeat aspirant"},{value:"other",label:"Other"}];
const GOALS=[{value:"exam",label:"Prepare for an exam / selection"},{value:"job",label:"Get ready for a role or placement"},{value:"promotion",label:"Grow in my current role"},{value:"skill",label:"Build a practical skill"},{value:"career_switch",label:"Move into another field"},{value:"certification",label:"Prepare for a certification"},{value:"project",label:"Complete a project"},{value:"other",label:"Other"}];
const LANGUAGES=[{value:"hi",label:"Hindi"},{value:"en",label:"English"},{value:"bn",label:"Bangla"}];
const LEVELS=[{value:1,label:"1. Starting from the basics"},{value:2,label:"2. Foundation, some practice"},{value:3,label:"3. Independent, intermediate"},{value:4,label:"4. Advanced"},{value:5,label:"5. Expert, specialist"}];
const pretty=(v:string)=>v.replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase());

/**
 * A bottom sheet on a phone, the native select from 640px (owner's outside
 * review, 9 Oct) — EVERY select on this form, short ones included: the rule is
 * "bottom sheets, not native dropdowns, on phones", not "for long lists".
 *
 * ⚠️  `getByLabel("Where you are")` now matches TWO elements — the select (its
 *     `<label htmlFor>`) and the phone trigger (its aria-label "Where you are
 *     now: Graduate"), one of them `display:none` at any width. The
 *     registration step filters to `{ visible: true }` for exactly this.
 *
 * Controlled (`value` + `onValueChange`), so `form` and `answers` stay the one
 * source of truth. No `name`: the body is built from state, not submitted.
 */
function SheetField({id,label,value,options,onPick}:{id:string;label:string;value:string;options:SheetOption[];onPick:(value:string)=>void}){
 return <SheetSelect id={id} label={label} value={value} onValueChange={onPick} groups={[{options}]}/>;
}

/**
 * The interest chips under the SAME field headings the landing page uses
 * (`fieldOptions`, A19). `fieldOptions` leaves out the catch-all track, so
 * anything it did not place is kept under "Something else" — a track that
 * could be picked before must still be pickable.
 */
function chipGroups(verticals:Vertical[]){
 const groups=fieldOptions(verticals).map(o=>({id:o.category as string,label:o.label,tracks:o.tracks}));
 const placed=new Set(groups.flatMap(g=>g.tracks.map(t=>t.key)));
 const rest=verticals.filter(v=>!placed.has(v.key)).map(v=>({key:v.key,label:v.label}));
 return rest.length?[...groups,{id:"other",label:"Something else",tracks:rest}]:groups;
}

// `personalization` (227): a server-rendered slot, empty unless the admin switch is on.
// `initialName` (A13): the name given at sign-up, so it is not asked for twice.
export default function JoinLearner({personalization,initialName=""}:{personalization?:React.ReactNode;initialName?:string}={}){
 const terms=useTerms();const router=useRouter();const[verticals,setVerticals]=useState<Vertical[]>([]);const[form,setForm]=useState({fullName:initialName,educationStage:"graduate",goal:"",preferredLanguage:"hi" as "en"|"hi"|"bn",timezone:"Asia/Kolkata",currentGoalCode:"",currentLevel:1,institutionName:"",areaOfStudy:""});const[picked,setPicked]=useState<string[]>([]);const[primary,setPrimary]=useState("");const[topics,setTopics]=useState<string[]>([]);const[answers,setAnswers]=useState<Record<string,unknown>>({});const[onboarding,setOnboarding]=useState<Onboarding>({enabled:false,questions:[]});const[err,setErr]=useState("");const[busy,setBusy]=useState(false);
 useEffect(()=>{setForm(f=>({...f,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||"Asia/Kolkata"}));fetch("/api/config").then(r=>r.json()).then(j=>j.ok&&setVerticals(j.data.verticals)).catch(()=>{});},[]);
 /**
  * ⚠️  WHICH (vertical, goal) THE LOADED QUESTIONS BELONG TO. `null` WHILE
  *     THEY ARE IN FLIGHT, AND THAT DISTINCTION IS THE WHOLE POINT.
  *
  *     The effect below CLEARS `questions` to `[]` and refetches whenever the
  *     pair changes. `dynamicReady` is an `.every()` over that array, and
  *     `.every()` on an empty array is TRUE — so "nothing is required" and
  *     "we have not asked yet" were indistinguishable, and Submit enabled
  *     itself in the window before the questions arrived.
  *
  *     Measured, not theorised. Driving this form in a browser:
  *
  *         submit disabled before click? false      <- already enabled
  *         GET /api/onboarding/config?... -> 200    <- questions arrive AFTER
  *         POST /api/register/learner -> 422 ONBOARDING_ANSWER_REQUIRED
  *
  *     So a learner who chooses a field and a goal and clicks promptly is
  *     refused because of a question the page had not drawn yet. The message
  *     is shown — the form is not silent — but it names something invisible.
  *
  *     `ProfileFocusEditor` already carries exactly this guard, added when
  *     the same defect was found there. This form never got it.
  */
 const[questionsFor,setQuestionsFor]=useState<string|null>(null);
 useEffect(()=>{if(!primary||!form.currentGoalCode){setOnboarding(o=>({...o,questions:[]}));setQuestionsFor(null);return;}const pair=`${primary}|${form.currentGoalCode}`;setQuestionsFor(null);const q=new URLSearchParams({vertical:primary,goal:form.currentGoalCode});fetch(`/api/onboarding/config?${q}`).then(r=>r.json()).then(j=>{if(j.ok){setOnboarding(j.data);setQuestionsFor(pair);}}).catch(()=>{});},[primary,form.currentGoalCode]);
 function toggle(key:string){setPicked(p=>{const next=p.includes(key)?p.filter(k=>k!==key):[...p,key];if(!next.includes(primary))setPrimary(next[0]??"");if(!primary&&next.length)setPrimary(next[0]??"");return next;});}
 function setAnswer(q:Question,value:unknown){setAnswers(a=>({...a,[q.key]:value}));}
 const dynamicReady=useMemo(()=>onboarding.questions.every(q=>!q.required||(()=>{const v=answers[q.key];return Array.isArray(v)?v.length>0:(q.answerType==="boolean"?typeof v==="boolean":String(v??"").trim().length>0);})()),[onboarding.questions,answers]);
 /**
  * A field and a goal are chosen but the questions for THAT pair have not
  * arrived. Distinct from a missing answer: there is nothing for the person
  * to do except wait a moment, so it holds the button without pretending a
  * field was forgotten.
  */
 /**
  * ⚠️  NOT GUARDED ON `onboarding.enabled`, AND THAT WAS THE FIRST ATTEMPT.
  *
  *     `onboarding` initialises to `{enabled:false,questions:[]}` and only
  *     learns otherwise from the same fetch this is waiting for. So requiring
  *     `onboarding.enabled` made the guard inert exactly when it was needed —
  *     and `ready`'s own `(!onboarding.enabled || …)` short-circuits to TRUE
  *     for the same reason, meaning the form declares itself ready because it
  *     does not YET KNOW that onboarding applies.
  *
  *     "Not required" and "not yet asked" are different states and this is
  *     the second place they were conflated. The pair being chosen is what
  *     makes questions relevant; whether any come back is the fetch's answer.
  */
 const questionsPending=Boolean(primary&&form.currentGoalCode&&questionsFor!==`${primary}|${form.currentGoalCode}`);
 /**
  * ⚠️  THE THREE CORE FIELDS ARE REQUIRED UNCONDITIONALLY, BECAUSE THE SERVER
  *     REQUIRES THEM UNCONDITIONALLY.
  *
  *     `POST /api/register/learner` opens with
  *
  *         if (!d.primaryVerticalKey || !d.currentLevel || !d.currentGoalCode)
  *           return fail("ONBOARDING_REQUIRED", …, 422)
  *
  *     before it consults onboarding at all. They used to sit INSIDE
  *     `(!onboarding.enabled || …)` here — and `onboarding.enabled` is false
  *     until the adaptive-questions fetch returns, and that fetch only fires
  *     once a field AND a goal are chosen. So with no goal selected the whole
  *     clause was vacuously true, Submit enabled itself, and the learner got
  *     a 422 naming three fields when only one was missing.
  *
  *     Reported from real use: "it is not giving error" — because the refusal
  *     arrives as a plain sentence under the button and lists everything.
  *
  *     Only the ADAPTIVE extras stay conditional on `onboarding.enabled`;
  *     they genuinely do not apply until the config says so.
  */
 const focusChosen=!!primary&&!!form.currentGoalCode&&form.currentLevel>=1;
 const ready=!questionsPending&&form.fullName.trim().length>1&&picked.length>0&&focusChosen&&(!onboarding.enabled||(dynamicReady&&(!onboarding.settings?.requireInstitution||form.institutionName.trim().length>=2)&&(!onboarding.settings?.requireAreaOfStudy||form.areaOfStudy.trim().length>=2)));

 /**
  * What is actually missing, named one by one. The server's message lists all
  * three every time, which is what made a single empty dropdown read as "you
  * have filled in nothing". Saying precisely what is absent is the difference
  * between a form that helps and a form that scolds.
  */
 const missing=[
  ...(form.fullName.trim().length>1?[]:["your name"]),
  ...(picked.length>0?[]:["at least one field you care about"]),
  ...(primary?[]:["a main focus"]),
  ...(form.currentGoalCode?[]:["the outcome you want"]),
  ...(form.currentLevel>=1?[]:["your current level"]),
 ];
 async function submit() {
  setBusy(true);
  setErr("");
  try {
   const result = await requestApi<{ redirectTo: string }>("/api/register/learner", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
     ...form,
     currentGoalCode: form.currentGoalCode || undefined,
     primaryVerticalKey: primary || undefined,
     institutionName: form.institutionName.trim() || null,
     areaOfStudy: form.areaOfStudy.trim() || null,
     onboardingAnswers: answers,
     interests: picked.map((key) => ({ verticalKey: key })),
    }),
   });
   if (!result.ok) {
    setErr(result.message);
    return;
   }
   if (topics.length) {
    await fetch("/api/topics", {
     method: "PUT",
     headers: { "Content-Type": "application/json" },
     body: JSON.stringify({ role: "learner", topics }),
    }).catch(() => {});
   }
   router.push(result.data.redirectTo);
  } finally {
   setBusy(false);
  }
 }
 /*
  * 8 Oct design-system pass: the fields are grouped into white sections, each
  * with a heading and one line saying what it is for, instead of fourteen
  * controls in one undivided card. Order is unchanged apart from language,
  * which now sits with the other "about you" answers.
  *
  * ⚠️  THE FIRST `button[aria-pressed]` ON THIS PAGE MUST BE AN INTEREST CHIP.
  *     `registration.steps.ts` clicks `.first()` to pick one, so nothing with
  *     `aria-pressed` may go above "Fields you care about".
  */
 const pill=(on:boolean)=>`min-h-[2.75rem] rounded-full border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${on?"border-primary bg-accent text-accent-foreground":"border-input bg-card text-foreground hover:border-primary"}`;
 const groups=useMemo(()=>chipGroups(verticals),[verticals]);
 /*
  * 9 Oct colour pass: a brand band (a person setting themselves up), then the
  * two sections on brand panels with their fields in white cards. The h1 text
  * is unchanged; the band adds no `aria-pressed` control (see above).
  */
 return <div className="mx-auto max-w-2xl py-8"><PageHeader back={<BackLink href="/" label="Back to home" />} tone="brand" icon={Compass} eyebrow={terms.learner} title="Tell us what you want to move toward" description="We use this to keep your home relevant. You can change any of it later."/><div className="space-y-6">
  <SectionPanel tone="brand" icon={UserRound} title="About you" description="Your name as people will see it, where you are now, and the language you learn best in.">
  <div className="card space-y-5 p-5 sm:p-6">
   <div><label className="label" htmlFor="name">Your name</label><input id="name" className="input" value={form.fullName} onChange={e=>setForm({...form,fullName:e.target.value})}/></div>
   <div><label className="label" htmlFor="stage">Where you are now</label><SheetField id="stage" label="Where you are now" value={form.educationStage} options={STAGES} onPick={v=>setForm(f=>({...f,educationStage:v}))}/></div>
   <div><label className="label" htmlFor="lang">Preferred language</label><SheetField id="lang" label="Preferred language" value={form.preferredLanguage} options={LANGUAGES} onPick={v=>setForm(f=>({...f,preferredLanguage:v as "en"|"hi"|"bn"}))}/></div>
  </div>
  </SectionPanel>
  <SectionPanel tone="brand" icon={Target} title="What you want to learn" description="Pick every field you care about. Your home follows the main one.">
  <div className="card space-y-5 p-5 sm:p-6">
   {/* Grouped under the landing page's field headings (A19). Each group is a
       labelled `role="group"`, and the chips inside are unchanged — the
       first `button[aria-pressed]` on the page is still an interest chip. */}
   <div><span className="label">Fields you care about</span><div className="space-y-4">{groups.map(g=><div key={g.id} role="group" aria-labelledby={`join-field-${g.id}`}><p id={`join-field-${g.id}`} className="mb-2 text-sm font-semibold text-foreground">{g.label}</p><div className="flex flex-wrap gap-2">{g.tracks.map(v=><button key={v.key} type="button" onClick={()=>toggle(v.key)} aria-pressed={picked.includes(v.key)} className={pill(picked.includes(v.key))}>{v.label}</button>)}</div></div>)}</div>{!verticals.length&&<p className="text-sm text-muted-foreground">No tracks are currently available.</p>}</div>
   {picked.length>1&&<div><label className="label" htmlFor="primary">Main focus right now</label><SheetField id="primary" label="Main focus right now" value={primary} options={picked.map(k=>({value:k,label:verticals.find(v=>v.key===k)?.label??k}))} onPick={setPrimary}/><p className="mt-1 text-sm text-muted-foreground">Your suggestions follow one main field at a time. The others stay saved.</p></div>}
   <TopicPicker value={topics} onChange={setTopics} label="Anything specific? (optional)" hint="More specific than a field, for example Selenium or solar inverter troubleshooting."/>
   <div><label className="label" htmlFor="goalCode">What is the outcome you want?</label><SheetField id="goalCode" label="What is the outcome you want?" value={form.currentGoalCode} options={[{value:"",label:"Choose one"},...GOALS]} onPick={v=>setForm(f=>({...f,currentGoalCode:v}))}/></div>
   <div><label className="label" htmlFor="level">Current level</label><SheetField id="level" label="Current level" value={String(form.currentLevel)} options={LEVELS.map(l=>({value:String(l.value),label:l.label}))} onPick={v=>setForm(f=>({...f,currentLevel:Number(v)}))}/><p className="mt-1 text-sm text-muted-foreground">Suggestions stay at this level or one step above. Search still covers everything.</p></div>
   {(onboarding.enabled||form.institutionName||form.areaOfStudy)&&<div className="grid gap-4 sm:grid-cols-2"><div><label className="label" htmlFor="institution">College / institution {onboarding.settings?.requireInstitution?"":"(optional)"}</label><input id="institution" className="input" placeholder="College, ITI, employer, training centre…" value={form.institutionName} onChange={e=>setForm({...form,institutionName:e.target.value})}/></div><div><label className="label" htmlFor="area">Area of study / current field {onboarding.settings?.requireAreaOfStudy?"":"(optional)"}</label><input id="area" className="input" placeholder="Computer Science, Fitter, QA…" value={form.areaOfStudy} onChange={e=>setForm({...form,areaOfStudy:e.target.value})}/></div></div>}
   {onboarding.questions.map(q=><div key={q.id}><label className="label" htmlFor={`q-${q.key}`}>{q.label}{q.required?" *":""}</label>{q.answerType==="text"&&<input id={`q-${q.key}`} className="input" value={String(answers[q.key]??"")} onChange={e=>setAnswer(q,e.target.value)}/>} {q.answerType==="single_select"&&<SheetField id={`q-${q.key}`} label={q.label} value={String(answers[q.key]??"")} options={[{value:"",label:"Choose one"},...q.options.map(o=>({value:o,label:pretty(o)}))]} onPick={v=>setAnswer(q,v)}/>} {q.answerType==="boolean"&&<label className="flex items-center gap-2 text-sm"><input id={`q-${q.key}`} type="checkbox" checked={answers[q.key]===true} onChange={e=>setAnswer(q,e.target.checked)}/> Yes</label>} {q.answerType==="multi_select"&&<div className="flex flex-wrap gap-2">{q.options.map(o=>{const list=Array.isArray(answers[q.key])?answers[q.key] as string[]:[];return <button key={o} type="button" aria-pressed={list.includes(o)} className={pill(list.includes(o))} onClick={()=>setAnswer(q,list.includes(o)?list.filter(v=>v!==o):[...list,o])}>{pretty(o)}</button>;})}</div>}{q.helpText&&<p className="mt-1 text-sm text-muted-foreground">{q.helpText}</p>}</div>)}
   <div><label className="label" htmlFor="goal">Anything else about the outcome? (optional)</label><input id="goal" className="input" placeholder="For example: clear prelims in 2027 or be interview-ready by October" value={form.goal} onChange={e=>setForm({...form,goal:e.target.value})}/></div>
  </div>
  </SectionPanel>
  {/* `empty:hidden`: the slot renders nothing while its admin switch is off. */}
  <SectionPanel tone="brand" className="empty:hidden">{personalization}</SectionPanel>
  <div className="space-y-3">
  <p className="text-sm text-muted-foreground">Timezone detected: <strong className="text-foreground">{form.timezone}</strong>. Class times are shown in your local time.</p><button className="btn-primary w-full" onClick={submit} disabled={busy||!ready}>{busy?"Saving…":"Build my learning home"}</button>
   {/*
     Says what is missing BEFORE the click, naming only the fields that are
     actually empty. `role="status"` so a screen reader announces it as it
     changes rather than only on focus.

     `questionsPending` gets its own wording: there is nothing for the person
     to do but wait a moment, and phrasing that as a forgotten field would
     send them hunting for a control that has not rendered yet.
   */}
   {!busy&&questionsPending&&<p role="status" className="text-sm text-muted-foreground">Loading a few more questions for that field…</p>}
   {!busy&&!questionsPending&&missing.length>0&&<p role="status" className="text-sm text-muted-foreground">Still needed: {missing.length===1?missing[0]:`${missing.slice(0,-1).join(", ")} and ${missing[missing.length-1]}`}.</p>}{err&&<FormError>{err}</FormError>}
  </div>
 </div></div>;
}
