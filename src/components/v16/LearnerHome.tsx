import Link from "next/link";
import SessionCard from "@/components/sessions/SessionCard";
import SessionTime from "@/components/common/SessionTime";
import { store, type LearningRecommendation, type SessionSummary } from "@/lib/db";
import { getConfig } from "@/lib/config/flags";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { learningRecommendations } from "@/lib/recommendations/service";
import LearnerInviteActions from "./LearnerInviteActions";
import SeasonalCountdown from "./SeasonalCountdown";
import LiveTrackShelf from "@/components/discovery/LiveTrackShelf";
import { buildLiveTrack } from "@/lib/discovery/liveTrack";
import { classState } from "@/lib/sessions/classState";
import { cardPartsFor } from "@/lib/sessions/cardPartsFor";
import Avatar from "@/components/media/Avatar";
import { avatarUrlsFor } from "@/lib/media/service";
import { BookOpenCheck, CalendarDays, MailOpen, Radio, Sparkles, Target, UserCheck, Zap } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import SpacedItems from "@/components/ui/SpacedItems";

function RecommendationCard({item}:{item:LearningRecommendation}){return <article className="card min-w-[260px] max-w-sm p-5"><span className="chip-brand">{item.kind.charAt(0).toUpperCase()+item.kind.slice(1)}</span><h3 className="mt-2 font-bold leading-snug"><Link href={item.href} className="hover:text-primary">{item.title}</Link></h3><p className="mt-1 text-sm text-muted-foreground">{item.subtitle}</p>{item.rankReasons.length>0&&<p className="mt-3 text-sm text-muted-foreground"><strong className="text-foreground">Why this:</strong> <SpacedItems items={item.rankReasons.slice(0,2)}/></p>}</article>}
function Strip({children}:{children:React.ReactNode}){return <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:thin] [&>*]:snap-start">{children}</div>}

export default async function LearnerHome({userId}:{userId:string}){
 const cfg=await getConfig();const data=store();const runtimeTerms=await getRuntimeTerms();
 const [focus,sessions,topics]=await Promise.all([data.v16.learnerFocus().catch(()=>null),data.sessions.listForLearner(userId),data.topics.mineAsLearner(userId).catch(()=>[])]);
 /*
  * ⚠️  "LIVE" FROM THE CLOCK, NOT FROM THE STORED STATUS.
  *
  *     `status === "live"` alone put "Your live class is ready → Join now"
  *     above an "Ongoing now" row of cards each labelled FINISHED: the stored
  *     status is routinely stale after a class ends (classState.ts says so),
  *     and the cards read the clock. Found in the 3 Oct 2026 UI review. A
  *     class whose time has passed is past learning, whatever the column says.
  */
 const over=(s:SessionSummary)=>classState({scheduledAt:s.scheduledAt,durationMinutes:s.durationMinutes,status:s.status,seatsLeft:s.seatsLeft})==="completed";
 const now=Date.now();const live=sessions.filter(s=>s.status==="live"&&new Date(s.scheduledAt).getTime()<=now&&!over(s));const upcoming=sessions.filter(s=>(s.status==="scheduled"||s.status==="confirmed"||s.status==="live")&&new Date(s.scheduledAt).getTime()>now).sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt));const past=sessions.filter(s=>s.status==="completed"||(s.status==="live"&&over(s))).sort((a,b)=>b.scheduledAt.localeCompare(a.scheduledAt)).slice(0,8);
 const strictOn=cfg.flags.enableSmartRecommendations===true&&cfg.flags.enableHyperPersonalRecommendations===true&&cfg.flags.enableStrictDomainRecommendations===true;
 const rec= strictOn?await learningRecommendations({query:null,vertical:null,language:null,page:1,limit:10}).catch(()=>({items:[],page:1,limit:10,total:0,pages:0})): {items:[] as LearningRecommendation[],page:1,limit:10,total:0,pages:0};
 const rankedTrack=await buildLiveTrack({userId,verticals:cfg.verticals,limit:14}).catch(()=>[]);
 // Where each multi-part class stands, batched for every card on the page.
 const parts=await cardPartsFor([...live,...upcoming.slice(0,8)].map(s=>s.id).concat(rankedTrack.map(i=>i.id)),now);
 const liveTrack=rankedTrack.map(i=>({...i,parts:parts.get(i.id)??null}));
 const [partners,spotlights,invites]=await Promise.all([
   cfg.flags.enableTrustWeightedPartnerRanking===true?data.v16.recommendedPartners(6).catch(()=>[]):Promise.resolve([]),
   cfg.flags.enableSeasonalSpotlights===true?data.v16.seasonalSpotlights("learner",3).catch(()=>[]):Promise.resolve([]),
   cfg.flags.enablePartnerSessionInvites===true?data.v16.myPartnerInvites().catch(()=>[]):Promise.resolve([]),
 ]);
 // Faces for the recommended partners. Cosmetic: fails open to the lettermark.
 const partnerPhotos=await avatarUrlsFor(partners.map(p=>p.mentorId)).catch(()=>new Map<string,string>());
 const pendingInvites=invites.filter(i=>i.status==="pending"&&new Date(i.expiresAt).getTime()>now);
 const next=live[0]??upcoming[0]??null;const seasonal=!next?spotlights[0]??null:null;const nextRec=!next&&!seasonal?rec.items[0]??null:null;
 // "Anything else" (`general`) is the catch-all track: as a focus it names no field, so a sentence that quotes the field read "Stay focused on Anything else" (12 Oct). Only a real field is quoted.
 const fieldLabel=focus?.primaryVerticalKey&&focus.primaryVerticalKey!=="general"?cfg.verticals.find(v=>v.key===focus.primaryVerticalKey)?.label??null:null;
 /*
  * 9 Oct: the learner home opens on the shared indigo PageHeader band, and
  * every section sits on a tinted panel by meaning — "Right now" orange when
  * a class is live, marigold when the only next step is starting a pool;
  * ongoing classes orange; invitations marigold; past learning leaf. The
  * section ORDER is unchanged (probe:search-discover-golden reads the order
  * of the links on "/"), and the four pinned headings are word for word.
  */
 const nowTone=live.length?"urgent":next||seasonal||nextRec?"brand":"forming";
 return <div className="space-y-9 py-2">
  <PageHeader tone="brand" icon={Target} eyebrow="Your learning home" title={fieldLabel?`Stay focused on ${fieldLabel}`:"Choose a field to focus on"} description={fieldLabel?"Suggestions stay in your field, at your level or one step up. Edit your interests any time.":"Pick a field and suggestions stay in it, at your level or one step up."} className="mb-0" actions={<><Link href="/settings/profile" className="btn-inverse-ghost">Edit focus</Link><Link href="/discover" className="btn-inverse">Search anything</Link></>}/>
  <SectionPanel tone={nowTone} icon={Zap} title="Right now"><div className="card p-5 sm:p-6">{next?<div><h3 className="text-2xl font-bold">{live.length?"Your live class is ready":`Next: ${next.title}`}</h3><div className="mt-2 text-sm"><SessionTime utc={next.scheduledAt} canonicalTz={next.timezone}/></div><Link href={`/sessions/${next.id}`} className="btn-primary mt-4 inline-flex">{live.length?"Join now":"Open class"}</Link></div>:seasonal?<div><div className="flex flex-wrap items-center gap-2"><h3 className="text-2xl font-bold">{seasonal.title}</h3>{seasonal.officialSource&&<span className="chip-success">Official source</span>}</div><p className="mt-2 max-w-3xl text-sm text-muted-foreground">{seasonal.summary}</p>{cfg.flags.enableSeasonalCountdowns===true&&seasonal.importantAt&&<div className="mt-2"><SeasonalCountdown at={seasonal.importantAt}/></div>}<div className="mt-4 flex flex-wrap gap-2"><Link href={seasonal.ctaHref} className="btn-primary">{seasonal.ctaLabel}</Link><a href={seasonal.sourceUrl} target="_blank" rel="noreferrer" className="btn-ghost">Source: {seasonal.sourceLabel}</a></div></div>:nextRec?<div><h3 className="text-2xl font-bold">Your next useful step</h3><p className="mt-2 text-sm text-muted-foreground">{nextRec.title} — <SpacedItems items={nextRec.rankReasons.slice(0,2)}/></p><Link href={nextRec.href} className="btn-primary mt-4 inline-flex">Explore</Link></div>:<div><h3 className="text-2xl font-bold">{fieldLabel?`No classes match ${fieldLabel} right now`:"No classes match your interests right now"}</h3><p className="mt-2 max-w-2xl text-sm text-foreground">Start a learning pool for the outcome you need, or search beyond your saved focus.</p><div className="mt-4 flex flex-wrap gap-2"><Link href="/campaigns/new" className="btn-accent">Start a learning pool</Link><Link href="/search" className="btn-ghost">Search the network</Link></div><Link href="/settings/profile" className="mt-3 inline-flex min-h-[2.75rem] items-center text-sm font-medium text-primary">Update your focus</Link></div>}</div></SectionPanel>
  {liveTrack.length>0&&<LiveTrackShelf items={liveTrack} signedIn />}
  {live.length>0&&<SectionPanel tone="urgent" icon={Radio} title="Ongoing now" actions={<Link href="/progress" className="btn-ghost btn-sm">Your learning</Link>}><Strip>{live.map(s=><div key={s.id} className="min-w-[280px]"><SessionCard session={s} verticalLabel={verticalLabel(cfg.verticals,s.verticalKey)} parts={parts.get(s.id)}/></div>)}</Strip></SectionPanel>}
  {upcoming.length>0&&<SectionPanel tone="brand" icon={CalendarDays} title="Your upcoming classes" description="Classes you have booked."><Strip>{upcoming.slice(0,8).map(s=><div key={s.id} className="min-w-[280px]"><SessionCard session={s} verticalLabel={verticalLabel(cfg.verticals,s.verticalKey)} parts={parts.get(s.id)}/></div>)}</Strip></SectionPanel>}
  {rec.items.length>0&&<SectionPanel tone="brand" icon={Sparkles} title="Your next useful steps" description="Matched to your current focus. Use Search to explore beyond it."><Strip>{rec.items.slice(0,8).map(i=><RecommendationCard key={`${i.kind}:${i.entityId}`} item={i}/>)}</Strip></SectionPanel>}
  {partners.length>0&&<SectionPanel tone="brand" icon={UserCheck} title={`Relevant ${runtimeTerms.partners}`} description="People who already match your field, ordered by trust."><Strip>{partners.map(p=><article key={p.mentorId} className="card min-w-[270px] max-w-sm p-5"><div className="flex items-start justify-between gap-2"><div className="flex min-w-0 items-center gap-3"><Avatar name={p.mentorName||runtimeTerms.partner} userId={p.mentorId} size="md" verified={Boolean(p.verifiedTitle)} verifiedTitle={p.verifiedTitle||null} imageUrl={partnerPhotos.get(p.mentorId)??null}/><div className="min-w-0"><p className="eyebrow">Verified</p><h3 className="break-words font-semibold"><Link href={`/mentors/${p.mentorId}`} className="hover:text-primary hover:underline">{p.mentorName}</Link></h3><p className="break-words text-sm text-muted-foreground">{p.verifiedTitle}</p></div></div>{cfg.flags.enableProfileMatchScores===true&&<span className="chip-brand shrink-0">{p.matchScore}% match</span>}</div><p className="mt-3 text-xs text-muted-foreground"><SpacedItems items={p.rankReasons.slice(0,3)}/></p></article>)}</Strip></SectionPanel>}
  {pendingInvites.length>0&&<SectionPanel tone="forming" icon={MailOpen} title="Invitations for your current need"><div className="grid gap-3 sm:grid-cols-2">{pendingInvites.map(i=><article key={i.id} className="card p-5"><span className="chip-urgent">Relevant class invitation</span><h3 className="mt-2 font-semibold leading-snug">{i.sessionTitle}</h3><p className="mt-1 text-sm text-muted-foreground">From {i.mentorName??"a Learning Partner"}{cfg.flags.enableProfileMatchScores===true?`, ${i.matchScore}% field match`:""}</p>{i.message&&<p className="mt-2 text-sm">{i.message}</p>}<LearnerInviteActions inviteId={i.id} sessionId={i.sessionId}/></article>)}</div></SectionPanel>}
  {past.length>0&&<SectionPanel tone="success" icon={BookOpenCheck} title="Past learning" description="Reopen a class for its recordings, notes, feedback and completion record." actions={<Link href="/progress" className="btn-ghost btn-sm">Full history</Link>}><Strip>{past.map((s:SessionSummary)=><article key={s.id} className="card min-w-[260px] p-5"><span className="chip-success">Completed</span><h3 className="mt-2 font-semibold leading-snug"><Link href={`/sessions/${s.id}`} className="hover:text-primary">{s.title}</Link></h3><p className="mt-2 flex flex-wrap gap-x-3 text-sm text-muted-foreground"><span>{verticalLabel(cfg.verticals,s.verticalKey)}</span><span>{s.durationMinutes} min</span></p><Link href={`/sessions/${s.id}`} className="btn-ghost mt-3 inline-flex text-sm">Review class</Link></article>)}</Strip></SectionPanel>}
  <SectionPanel tone="brand" icon={Target} title="Your focus is yours" description={topics.length?`Saved topics: ${topics.slice(0,5).map(t=>typeof t==="string"?t:(t as {label?:string}).label??"").filter(Boolean).join(", ")}.`:"Add specific topics if you want tighter matching."} actions={<Link href="/settings/profile" className="btn-ghost">Update profile</Link>} className="[&>div]:mb-0"/>
 </div>;
}
