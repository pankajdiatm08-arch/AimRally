"use client";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import FormError from "@/components/common/FormError";
import SheetSelect from "@/components/ui/SheetSelect";
/** A numbered section opening: the number on a SOLID indigo chip (colour pass, 9 Oct), then the heading and its one line. */
function StepHeading({ step, title, children }: { step: number; title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">{step}</span>
      <div className="min-w-0">
        <h2 className="text-lg font-bold leading-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}
type Q={prompt:string;stage:"screening"|"survey";responseType:"text"|"single_choice"|"multi_choice"|"yes_no"|"number";options:string;required:boolean};
const blank=():Q=>({prompt:"",stage:"screening",responseType:"text",options:"",required:true});
export default function ResearchStudyForm(){const r=useRouter();const [busy,setBusy]=useState(false),[error,setError]=useState(""),[questions,setQuestions]=useState<Q[]>([blank()]);function patch(i:number,v:Partial<Q>){setQuestions(q=>q.map((x,n)=>n===i?{...x,...v}:x))}async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError("");const f=new FormData(e.currentTarget);const body={title:f.get("title"),institution:f.get("institution"),purpose:f.get("purpose"),mode:f.get("mode"),eligibility:f.get("eligibility"),information:f.get("information"),target:Number(f.get("target")),duration:Number(f.get("duration")),compensationPaise:Math.round(Number(f.get("compensation"))*100),recordingPolicy:f.get("recordingPolicy"),retentionDays:Number(f.get("retentionDays")),ethicsReference:f.get("ethicsReference")||undefined,questions:questions.map(q=>({...q,options:q.options.split("\n").map(x=>x.trim()).filter(Boolean)}))};/* try/finally (9 Oct 2026): a network or JSON failure threw past setBusy(false) and left "Submitting…" on the button for good. */try{const res=await fetch("/api/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const j=await res.json();if(!j.ok){setError(j.error?.message??"Could not create study");return}r.push("/research");r.refresh()}catch{setError("Could not reach the server. Your answers are still here; try again.")}finally{setBusy(false)}}
  // The logic line above is untouched. The markup below was one minified
  // line; it is now white sections, one decision each (design-system pass,
  // 9 Oct), on the page's indigo SectionPanel. Every `name` and `aria-label` is unchanged,
  // and FormData reads by name, so the order of the fields does not matter.
  return (
    <form onSubmit={submit} className="space-y-5">
      <section className="card p-5">
        <StepHeading step={1} title="About the study">Who is running it, what it is for, and how it is conducted.</StepHeading>
        <div className="mt-4 space-y-4">
          <div><label className="label">Study title</label><input name="title" aria-label="Study title" className="input" required minLength={5}/></div>
          <div><label className="label">Institution / lab</label><input name="institution" aria-label="Institution or lab" className="input" required/></div>
          <div><label className="label">Research purpose</label><textarea name="purpose" aria-label="Research purpose" className="input min-h-28" required minLength={20}/></div>
          <div className="grid gap-4 sm:grid-cols-2">
            {/* Bottom sheets on a phone, native selects from 640px up
                (SheetSelect). Same names and aria-labels; FormData reads them
                by name as before. The ids are new: SheetSelect needs one. */}
            <div><label className="label">Mode</label><SheetSelect id="research-mode" name="mode" ariaLabel="Study mode" label="Mode" defaultValue="survey" groups={[{ options: [{ value: "survey", label: "Survey" }, { value: "interview", label: "Interview" }, { value: "focus_group", label: "Focus group" }, { value: "mixed", label: "Mixed" }] }]} /></div>
            <div><label className="label">Recording</label><SheetSelect id="research-recording" name="recordingPolicy" ariaLabel="Recording policy" label="Recording" defaultValue="none" groups={[{ options: [{ value: "none", label: "No recording" }, { value: "optional", label: "Optional consent" }, { value: "required", label: "Required with explicit consent" }] }]} /></div>
          </div>
          <div><label className="label">Ethics / IRB reference (when applicable)</label><input name="ethicsReference" aria-label="Ethics or IRB reference" className="input"/></div>
        </div>
      </section>

      <section className="card p-5">
        <StepHeading step={2} title="Who can take part">Who qualifies, and what every participant is told before they consent.</StepHeading>
        <div className="mt-4 space-y-4">
          <div><label className="label">Eligibility</label><textarea name="eligibility" aria-label="Eligibility criteria" className="input min-h-20" required/></div>
          <div><label className="label">Participant information / consent summary</label><textarea name="information" aria-label="Participant information and consent summary" className="input min-h-28" required minLength={20}/></div>
        </div>
      </section>

      {/* Money stays plain: compensation is an ordinary field in a white section. */}
      <section className="card p-5">
        <StepHeading step={3} title="Size, time and compensation">How many people you need, how long each takes part, what they receive, and how long data is kept.</StepHeading>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div><label className="label">Target</label><input name="target" aria-label="Target participants" type="number" min={1} max={5000} defaultValue={20} className="input"/></div>
          <div><label className="label">Minutes</label><input name="duration" aria-label="Duration in minutes" type="number" min={5} max={360} defaultValue={30} className="input"/></div>
          <div><label className="label">Compensation ₹</label><input name="compensation" aria-label="Compensation in rupees" type="number" min={0} defaultValue={0} className="input"/></div>
          <div><label className="label">Retention days</label><input name="retentionDays" aria-label="Retention days" type="number" min={1} max={730} defaultValue={90} className="input"/></div>
        </div>
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <StepHeading step={4} title="Screening / survey questions">At least one question is required before review. Choice options go one per line.</StepHeading>
          <button type="button" className="btn-ghost" disabled={questions.length>=30} onClick={()=>setQuestions(q=>[...q,blank()])}>Add question</button>
        </div>
        <div className="mt-4 space-y-4">
          {questions.map((q,i)=>(
            // A white block with an indigo edge, not a grey box (colour pass, 9 Oct).
            <div key={i} className="rounded-xl border border-l-4 border-primary/20 border-l-primary bg-card p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="chip-brand">Question {i+1}</p>
                {questions.length>1&&<button type="button" className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-destructive hover:underline focus-visible:ring-2 focus-visible:ring-ring/40" onClick={()=>setQuestions(x=>x.filter((_,n)=>n!==i))}>Remove</button>}
              </div>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                <div>
                  <p className="label">Stage</p>
                  <SheetSelect id={`research-q${i+1}-stage`} label="Stage" ariaLabel={`Question ${i+1} stage`} value={q.stage} onValueChange={v=>patch(i,{stage:v as Q["stage"]})} groups={[{ options: [{ value: "screening", label: "Screening" }, { value: "survey", label: "Survey" }] }]} />
                </div>
                <div>
                  <p className="label">Answer type</p>
                  <SheetSelect id={`research-q${i+1}-type`} label="Answer type" ariaLabel={`Question ${i+1} response type`} value={q.responseType} onValueChange={v=>patch(i,{responseType:v as Q["responseType"]})} groups={[{ options: [{ value: "text", label: "Text" }, { value: "yes_no", label: "Yes / No" }, { value: "number", label: "Number" }, { value: "single_choice", label: "Single choice" }, { value: "multi_choice", label: "Multiple choice" }] }]} />
                </div>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 self-end text-sm font-medium text-foreground"><input type="checkbox" className="h-5 w-5 accent-[hsl(var(--primary))]" checked={q.required} onChange={e=>patch(i,{required:e.target.checked})}/>Required</label>
              </div>
              <textarea className="input mt-3 min-h-16" aria-label={`Question ${i+1}`} required minLength={3} maxLength={500} value={q.prompt} onChange={e=>patch(i,{prompt:e.target.value})} placeholder="Question"/>
              {["single_choice","multi_choice"].includes(q.responseType)&&<textarea className="input mt-2 min-h-20" aria-label={`Question ${i+1} options`} required value={q.options} onChange={e=>patch(i,{options:e.target.value})} placeholder={'Option 1\nOption 2'}/>}
            </div>
          ))}
        </div>
      </section>

      <p className="notice-warning">Recruitment opens only after our review. Participants are never named publicly, recording needs its own consent, and exports stay pseudonymous.</p>
      {error&&<FormError>{error}</FormError>}
      <button disabled={busy} className="btn-primary w-full sm:w-auto">{busy?"Submitting…":"Submit for review"}</button>
    </form>
  );
}
