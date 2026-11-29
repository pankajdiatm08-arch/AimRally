"use client";
import { useEffect,useState } from "react";
import { copyText } from "@/lib/sharing/copyText";

type InstallPromptEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:"accepted"|"dismissed"}>};
export default function InstallHubClient({androidUrl,iosUrl,nativeLinks,qrEnabled}:{androidUrl:string|null;iosUrl:string|null;nativeLinks:boolean;qrEnabled:boolean}){
 const [prompt,setPrompt]=useState<InstallPromptEvent|null>(null);const [installed,setInstalled]=useState(false);const [copyState,setCopyState]=useState<"idle"|"copied"|"failed">("idle");
 useEffect(()=>{const standalone=window.matchMedia("(display-mode: standalone)").matches||Boolean((navigator as Navigator&{standalone?:boolean}).standalone);setInstalled(standalone);const onPrompt=(e:Event)=>{e.preventDefault();setPrompt(e as InstallPromptEvent);};window.addEventListener("beforeinstallprompt",onPrompt);return()=>window.removeEventListener("beforeinstallprompt",onPrompt);},[]);
 async function install(){if(!prompt)return;await prompt.prompt();const choice=await prompt.userChoice;if(choice.outcome==="accepted")setInstalled(true);setPrompt(null);}
 /*
  * ⚠️  THIS USED TO SAY "Copied" WHETHER OR NOT IT HAD COPIED ANYTHING.
  *     `navigator.clipboard?.writeText(…)` guards the undefined case — every
  *     non-secure origin — and then `setCopied(true)` ran regardless, so the
  *     learner pasted whatever was on the clipboard before. When the write
  *     REJECTED instead, the unhandled rejection surfaced as a pageerror and
  *     the button did nothing. `copyText` reports the truth either way.
  */
 async function copy(){const ok=await copyText(window.location.origin+"/install");setCopyState(ok?"copied":"failed");setTimeout(()=>setCopyState("idle"),2400);}
 return <div className="space-y-5">
   <div className="grid gap-4 sm:grid-cols-2">
    <div className="card p-5"><p className="eyebrow">Fastest option</p><h2 className="mt-2 text-lg font-bold">Install the web app</h2><p className="mt-2 text-sm text-muted-foreground">Works from the same website, keeps shared links meaningful and does not require an app-store account.</p>{installed?<p className="mt-4 text-sm font-semibold text-success">Installed on this device.</p>:prompt?<button className="btn-primary mt-4" onClick={install}>Install on this device</button>:<p className="mt-4 text-sm text-muted-foreground">On iPhone/iPad: open Share → Add to Home Screen. On supported Android/desktop browsers, use the browser Install/Add to Home Screen action.</p>}</div>
    {/*
     ⚠️  THE HEADING PROMISED A QR CODE THAT MIGHT NOT BE THERE.

         The `<img>` below is correctly gated on `qrEnabled`, but this
         heading said "Open from a QR code or link" either way — so with
         QR sharing switched off the card announced a QR code and then
         showed none. Caught by `probe:flag-ui` matching on the heading;
         the probe was reading prose rather than a control, and the prose
         turned out to be wrong too.
    */}
    <div className="card p-5"><p className="eyebrow">Share</p><h2 className="mt-2 text-lg font-bold">{qrEnabled?"Open from a QR code or link":"Open from a link"}</h2><p className="mt-2 text-sm text-muted-foreground">A QR code and normal HTTPS link both land here. If a native app is added later, the same domain can deep-link into it.</p>{/* eslint-disable-next-line @next/next/no-img-element -- dynamically generated same-origin SVG; next/image's SVG optimizer needs a next.config security opt-in this isn't the place to add */}
{qrEnabled&&<img src="/api/share/qr?path=%2Finstall" alt="QR code for the install page" className="mt-4 h-40 w-40 rounded-xl border bg-card p-2"/>}<button className="btn-ghost mt-4" onClick={copy}>{copyState==="copied"?"Copied":copyState==="failed"?"Copy it from the address bar":"Copy install link"}</button></div>
   </div>
   {nativeLinks&&<section className="card p-5"><h2 className="font-bold">Native apps</h2><p className="mt-1 text-sm text-muted-foreground">Store buttons appear only after real published store URLs are configured.</p><div className="mt-4 flex flex-wrap gap-3">{androidUrl&&<a className="btn-ghost" href={androidUrl} rel="noopener noreferrer">Google Play</a>}{iosUrl&&<a className="btn-ghost" href={iosUrl} rel="noopener noreferrer">Apple App Store</a>}</div></section>}
 </div>;
}
