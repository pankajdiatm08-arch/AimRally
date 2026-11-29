"use client";

import { useState } from "react";
import { Award, Check, Copy, ExternalLink, X } from "lucide-react";
import { copyText } from "@/lib/sharing/copyText";

export default function SkillCredentialIssuer({ attemptId, candidateName, defaultSkillName }: { attemptId:string; candidateName:string; defaultSkillName:string }) {
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [issued,setIssued]=useState<{code:string}|null>(null);
  const [copied,setCopied]=useState<"idle"|"copied"|"failed">("idle");
  const [form,setForm]=useState({
    skillName:defaultSkillName,
    projectTitle:"",
    evidenceUrl:"",
    criteriaText:"",
    mentorEndorsement:"",
  });

  async function issue(e:React.FormEvent){
    e.preventDefault();setBusy(true);setError(null);
    try{
      const res=await fetch("/api/skill-credentials",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({attemptId,...form})});
      const json=await res.json();
      if(!json.ok){setError(json.error?.message??"Could not issue the credential.");return;}
      setIssued({code:String(json.data.credential.code)});
    }catch{setError("Could not reach the credential service.");}
    finally{setBusy(false);}
  }

  async function copy(){
    if(!issued)return;
    const ok=await copyText(`${window.location.origin}/credentials/skills/${issued.code}`);
    setCopied(ok?"copied":"failed");window.setTimeout(()=>setCopied("idle"),2400);
  }

  if(issued){return <div className="mt-2 rounded-xl border border-success/30 bg-success/10 p-3 text-xs">
    <p className="font-bold text-success">Skill credential issued for {candidateName}.</p>
    <div className="mt-2 flex flex-wrap gap-2">
      <a className="btn-ghost btn-sm" href={`/credentials/skills/${issued.code}`} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" aria-hidden/>Verify</a>
      <button type="button" className="btn-ghost btn-sm" onClick={()=>void copy()}>{copied==="copied"?<Check className="h-3.5 w-3.5" aria-hidden/>:<Copy className="h-3.5 w-3.5" aria-hidden/>}{copied==="copied"?"Copied":copied==="failed"?"Could not copy":"Copy verification link"}</button>
    </div>
  </div>}

  if(!open)return <button type="button" className="btn-ghost btn-sm mt-2" onClick={()=>setOpen(true)}><Award className="h-3.5 w-3.5" aria-hidden/>Issue skill credential</button>;

  return <form onSubmit={issue} className="mt-3 space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
    <div className="flex items-center justify-between gap-2"><div><p className="text-sm font-bold">Assessed skill credential</p><p className="text-xs text-muted-foreground">Requires passed assessment + recorded attendance + evidence + your endorsement.</p></div><button type="button" className="btn-ghost btn-sm" onClick={()=>setOpen(false)} aria-label="Close credential form"><X className="h-4 w-4" aria-hidden/></button></div>
    <div className="grid gap-3 sm:grid-cols-2">
      <div><label className="label" htmlFor={`skill-${attemptId}`}>Skill name</label><input id={`skill-${attemptId}`} className="input" maxLength={160} value={form.skillName} onChange={e=>setForm(v=>({...v,skillName:e.target.value}))}/></div>
      <div><label className="label" htmlFor={`project-${attemptId}`}>Project / evidence title</label><input id={`project-${attemptId}`} className="input" maxLength={180} value={form.projectTitle} onChange={e=>setForm(v=>({...v,projectTitle:e.target.value}))} placeholder="Deployment architecture case study"/></div>
    </div>
    <div><label className="label" htmlFor={`evidence-${attemptId}`}>Evidence URL</label><input id={`evidence-${attemptId}`} className="input" type="url" required placeholder="https://github.com/… or https://portfolio…" value={form.evidenceUrl} onChange={e=>setForm(v=>({...v,evidenceUrl:e.target.value}))}/></div>
    <div><label className="label" htmlFor={`criteria-${attemptId}`}>What the learner had to demonstrate</label><textarea id={`criteria-${attemptId}`} className="input min-h-20" required minLength={10} maxLength={1200} value={form.criteriaText} onChange={e=>setForm(v=>({...v,criteriaText:e.target.value}))} placeholder="Designed a deployment plan, justified failure handling, and passed the final assessment."/></div>
    <div><label className="label" htmlFor={`endorsement-${attemptId}`}>Your endorsement</label><textarea id={`endorsement-${attemptId}`} className="input min-h-20" required minLength={10} maxLength={1200} value={form.mentorEndorsement} onChange={e=>setForm(v=>({...v,mentorEndorsement:e.target.value}))} placeholder="I reviewed the submitted evidence and confirm it met the stated criteria."/></div>
    <p className="text-xs text-muted-foreground">Use your own name/role only. Do not imply that your employer sponsors or issues this credential unless the organisation has separately authorised that claim.</p>
    <button type="submit" className="btn-primary" disabled={busy}>{busy?"Issuing…":"Issue assessed credential"}</button>
    {error&&<p role="alert" className="text-sm font-semibold text-destructive">{error}</p>}
  </form>;
}
