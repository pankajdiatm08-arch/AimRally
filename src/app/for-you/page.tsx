import { notFound } from "next/navigation";
import Link from "next/link";import { Sparkles } from "lucide-react";import { requireRole } from "@/lib/auth/guards";import { isEnabled } from "@/lib/config/flags";import { store } from "@/lib/db";import { learningRecommendations } from "@/lib/recommendations/service";import RecommendationCard from "@/components/v13/RecommendationCard";
import PersonalizationSetting from "@/components/recommendations/PersonalizationSetting";
import { CalendarClock, Compass } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import SpacedItems from "@/components/ui/SpacedItems";
import { resolvePersonalization } from "@/lib/recommendations/personalization";
export const dynamic="force-dynamic";export const metadata={title:"For you"};

/** `session` -> "Session": a stored kind, in sentence case rather than spaced capitals. */
function kindLabel(kind: string): string {
  const words = kind.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default async function Page(){const g=await requireRole(["learner"]);if(!g.ok)return <div className="card mx-auto mt-10 max-w-xl p-6 text-center"><h1 className="text-2xl font-semibold">Sign in to see your learning path</h1><Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link></div>;if(!(await isEnabled("enableHyperPersonalRecommendations"))||!(await isEnabled("enableStrictDomainRecommendations")))notFound();const prefs=await store().v13.recommendationPreferences();const feed=prefs.enabled?await learningRecommendations({query:null,vertical:null,language:null,page:1,limit:prefs.maxCards}):{items:[],page:1,limit:prefs.maxCards,total:0,pages:0};const digest=(await isEnabled("enableRecommendationDigests"))?await store().v13.digest():[];const feedbackEnabled=await isEnabled("enableRecommendationBehaviorSignals");
/*
 * ⚠️  "NOTHING IN YOUR FIELD YET" WAS ALSO SHOWN WHEN SUGGESTIONS WERE OFF.
 *
 *     The empty state is right when the learner's field genuinely has nothing
 *     — and wrong in two other cases that reach the same empty list: the older
 *     "Personalise my learning suggestions" preference switched off (that
 *     route predates 3 Oct 2026), and, since 227, the admin switch on with the
 *     learner's own switch off. Both said "your field is empty" about a field
 *     nobody had looked in. Say what is actually true and offer the switch.
 */
const personal=await resolvePersonalization();
const suggestionsOff = personal.adminOn && personal.signedInLearner && !personal.active
  ? <div className="card p-6"><h3 className="font-semibold">Personalized suggestions are off</h3><p className="mt-2 text-content text-foreground">Turn them on to see classes picked for your learning focus. You can turn them off again at any time.</p><div className="mt-4"><PersonalizationSetting/></div></div>
  : !prefs.enabled
    ? <div className="card p-6"><h3 className="font-semibold">Suggestions are paused</h3><p className="mt-2 text-content text-foreground">You turned off suggestions in your preferences.</p><Link href="/settings/recommendations" className="btn-primary mt-4 inline-flex">Change this</Link></div>
    : null;
/*
 * 9 Oct (later): the indigo panel became the shared PageHeader band — same
 * solid brand fill, same words — so this page opens like every other one.
 * The digest and the suggestions each sit on an indigo SectionPanel. Section
 * order is unchanged: probe:search-discover-golden reads the order of the
 * links on this page.
 */
return (
  <div className="mx-auto max-w-5xl space-y-7 py-6">
    <PageHeader
      tone="brand"
      icon={Sparkles}
      eyebrow="Calm discovery"
      title="A few useful next steps. Not an endless feed."
      description="Suggestions stay in your field and level. Search still covers everything, and every card says why it is here."
      className="mb-0"
    />
    {digest.length>0&&(
      <SectionPanel tone="brand" icon={CalendarClock} title="Your scheduled digest">
        <div className="grid gap-3 md:grid-cols-2">{digest.slice(0,prefs.maxCards).map(x=><Link key={`${x.entityKind}:${x.entityId}:${x.generatedAt}`} href={x.href} className="card-interactive group p-5"><span className="chip-brand">{kindLabel(x.entityKind)}</span><h3 className="card-title mt-2 group-hover:text-primary">{x.title}</h3><p className="mt-2 flex items-start gap-1.5 text-sm text-muted-foreground"><Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden/>{x.reasons.length?<SpacedItems items={x.reasons}/>:<span>Fits your saved learning context</span>}</p></Link>)}</div>
      </SectionPanel>
    )}
    <SectionPanel
      tone="brand"
      icon={Compass}
      title="For your learning context"
      description="Fresh suggestions, each with the reason it appears."
      actions={<Link href="/settings/recommendations" className="btn-ghost btn-sm">Tune this</Link>}
    >
      <div className="grid gap-3 md:grid-cols-2">{feed.items.map((x,i)=><RecommendationCard key={`${x.kind}:${x.entityId}`} item={x} position={i+1} feedbackEnabled={feedbackEnabled&&prefs.behaviorSignalsEnabled}/>)}{feed.items.length===0&&suggestionsOff}{feed.items.length===0&&!suggestionsOff&&<div className="card p-6"><h3 className="font-semibold">Nothing in your field yet</h3><p className="mt-2 text-content text-foreground">We will not fill this with unrelated fields. Start a group to bring someone to teach your topic.</p><div className="mt-4 flex flex-wrap gap-2"><Link href="/campaigns/new" className="btn-accent">Start a group</Link><Link href="/search" className="btn-ghost">Search learning</Link></div></div>}</div>
    </SectionPanel>
  </div>
);}
