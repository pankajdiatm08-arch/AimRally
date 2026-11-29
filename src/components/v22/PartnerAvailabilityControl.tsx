"use client";
import { useEffect, useState } from "react";
import SheetSelect from "@/components/ui/SheetSelect";

type Initial = { available?: boolean; availableUntil?: string; quickCallMinutes?: number; note?: string | null };

export default function PartnerAvailabilityControl({ initial }: { initial: Initial }) {
  const [available,setAvailable]=useState(initial.available===true);
  const [windowMinutes,setWindowMinutes]=useState(30);
  const [quickCallMinutes,setQuickCallMinutes]=useState(Number(initial.quickCallMinutes??30));
  const [note,setNote]=useState(initial.note??"");
  const [until,setUntil]=useState<string|null>(initial.availableUntil??null);
  const [busy,setBusy]=useState(false); const [message,setMessage]=useState("");

  useEffect(()=>{
    if(!available)return;
    let alive=true;
    const beat=async()=>{try{const r=await fetch("/api/mentor/availability",{method:"PATCH"});const j=await r.json();if(!alive)return;if(j.ok){setAvailable(j.data.availability.available===true);setUntil(j.data.availability.availableUntil??null);}}catch{/* next heartbeat retries */}};
    const timer=setInterval(()=>void beat(),30_000); return()=>{alive=false;clearInterval(timer);};
  },[available]);

  async function save(next:boolean){setBusy(true);setMessage("");try{const r=await fetch("/api/mentor/availability",{method:next?"POST":"DELETE",headers:{"Content-Type":"application/json"},body:next?JSON.stringify({available:true,windowMinutes,quickCallMinutes,note:note.trim()||null}):undefined});const j=await r.json();if(!j.ok)throw new Error(j.error?.message??"Could not update availability.");setAvailable(j.data.availability.available===true);setUntil(j.data.availability.availableUntil??null);setMessage(next?"Learners can see that you are taking quick requests while this dashboard stays active.":"Availability is off.");}catch(e){setMessage(e instanceof Error?e.message:"Could not reach the server.");}finally{setBusy(false);}}

  return <section className="card mb-6 border border-primary/20 p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="eyebrow">Optional quick guidance</p><h2 className="mt-1 text-lg font-bold">Taking requests now</h2><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Opt in only when you genuinely can respond. Presence expires automatically and never creates a paid class by itself.</p></div><span className={`rounded-full px-3 py-1 text-xs font-medium ${available?"bg-success/10 text-success":"bg-muted text-muted-foreground"}`}>{available?"Taking requests":"Offline"}</span></div>
    <div className="mt-4 grid gap-3 sm:grid-cols-3">{/* Bottom sheets on a phone, native selects from 640px up (SheetSelect). The labels sit beside them, not around them: the sheet's button and radios must not be inside another label. The ids are new; SheetSelect needs one. */}<div className="text-sm font-semibold"><label htmlFor="availability-window">Stay visible for</label><SheetSelect id="availability-window" label="Stay visible for" className="mt-1" value={String(windowMinutes)} onValueChange={v=>setWindowMinutes(Number(v))} disabled={available} groups={[{options:[{value:"15",label:"15 min"},{value:"30",label:"30 min"},{value:"60",label:"1 hour"},{value:"120",label:"2 hours"}]}]}/></div><div className="text-sm font-semibold"><label htmlFor="availability-quick-call">Typical quick session</label><SheetSelect id="availability-quick-call" label="Typical quick session" className="mt-1" value={String(quickCallMinutes)} onValueChange={v=>setQuickCallMinutes(Number(v))} disabled={available} groups={[{options:[{value:"30",label:"30 min"},{value:"45",label:"45 min"},{value:"60",label:"60 min"},{value:"90",label:"90 min"}]}]}/></div><label className="text-sm font-semibold">Short note<input className="input mt-1" maxLength={240} value={note} onChange={e=>setNote(e.target.value)} disabled={available} placeholder="e.g. Free for quick doubts this evening" /></label></div>
    <div className="mt-4 flex flex-wrap items-center gap-3"><button className={available?"btn-ghost":"btn-primary"} disabled={busy} onClick={()=>void save(!available)}>{busy?"Saving…":available?"Go offline":"Take quick requests"}</button>{available&&until&&<span className="text-xs text-muted-foreground">Window ends {new Date(until).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})}. Closing this dashboard also lets the heartbeat expire.</span>}</div>{message&&<p role="status" className="mt-2 text-xs text-muted-foreground">{message}</p>}
  </section>;
}
