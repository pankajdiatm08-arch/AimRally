import { NextResponse } from "next/server";
import { isEnabled } from "@/lib/config/flags";
import { siteUrl } from "@/lib/seo/site";

const SAFE_PREFIXES=["/","/discover","/search","/sessions/","/campaigns/","/mentors/","/vocational","/trust","/install","/join/learner"];
function safeNext(raw:string|null):string{
  if(!raw||!raw.startsWith("/")||raw.startsWith("//"))return "/join/learner";
  if(["/api","/admin","/orders","/settings","/recover","/demo"].some(p=>raw===p||raw.startsWith(`${p}/`)))return "/join/learner";
  return SAFE_PREFIXES.some(p=>p==="/"?raw==="/":raw===p||raw.startsWith(p))?raw:"/join/learner";
}
export async function GET(req:Request,{params}:{params:Promise<{code:string}>}){
  const {code}=await params;const clean=code.trim().toUpperCase();const next=safeNext(new URL(req.url).searchParams.get("next"));
  const response=NextResponse.redirect(new URL(next,siteUrl()));
  if(/^[A-Z0-9]{4,16}$/.test(clean)&&await isEnabled("enableReferralDeepLinks")){
    response.cookies.set("mentorpool_referral",clean,{httpOnly:true,sameSite:"lax",secure:siteUrl().protocol==="https:",path:"/",maxAge:60*60*24*30});
  }
  return response;
}
