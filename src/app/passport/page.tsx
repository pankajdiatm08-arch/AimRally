import { notFound } from "next/navigation";
import Link from "next/link";
import SessionTime from "@/components/common/SessionTime";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { deriveAchievements, deriveSmartNextSteps } from "@/lib/engagement/achievements";
import Avatar from "@/components/media/Avatar";
import { avatarUrlsFor } from "@/lib/media/service";
import { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { Award, BookOpen, CalendarCheck2, CheckCircle2, Medal, Route, ShieldCheck, Trophy } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export const metadata = { title: "Learning passport" };
export const dynamic = "force-dynamic";

export default async function LearningPassportPage() {
  const identity = await getIdentity();
  if (!identity) return <div className="card mx-auto max-w-xl p-6 text-center"><h1 className="text-2xl font-bold">Your passport is private</h1><p className="mt-2 text-sm text-muted-foreground">Sign in to view it.</p><Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link></div>;
  if (!(await isEnabled("enableLearningPassport"))) notFound();
  const data = store();
  const [profile, progress, certificates, referrals, suggestions, achievementsEnabled, nextStepsEnabled] = await Promise.all([
    data.identity.getProfile(identity.userId), data.learners.progress(identity.userId),
    data.discovery.myCertificates(identity.userId), data.discovery.myReferrals(identity.userId),
    data.learners.suggestedNext(identity.userId), isEnabled("enableAchievements"),
    isEnabled("enableSmartNextSteps"),
  ]);
  // Raw `vertical_key`s are database identifiers; the chips and the next-step
  // sentence both read "cuet" without this. Same resolver as the cards.
  const { verticals } = await getConfig();
  const trackLabels = progress.verticals.map((key) => verticalLabel(verticals, key));
  const achievements = achievementsEnabled ? deriveAchievements({ progress, certificates, referrals }) : [];
  const nextSteps = nextStepsEnabled
    ? deriveSmartNextSteps({ progress: { ...progress, verticals: trackLabels }, suggestions, certificates }).slice(0, 3)
    : [];
  // The learner's own face, as everyone else sees it: a photograph only when
  // one is approved and photographs are on, otherwise the lettermark. No
  // seal — a learning record is not a partner verification.
  const photo = (await avatarUrlsFor([identity.userId]).catch(() => new Map<string, string>())).get(identity.userId) ?? null;
  /*
   * 9 Oct colour pass: a leaf band — this page is a record of things earned —
   * with the person's own face on it, then each section on a tinted panel
   * (leaf where it holds what you have earned, indigo while it is empty or
   * when it looks ahead). The h1 text is unchanged, and the "not a public
   * rank, credit score or loyalty balance" sentence is pinned by verify-v10.
   */
  return (
    <div className="mx-auto max-w-5xl space-y-6 py-6">
      <PageHeader
        tone="success"
        eyebrow="Private learning passport"
        title={<>{profile?.fullName ?? "Your"} learning record</>}
        description="Your record from attendance and completed work. It is not a public rank, credit score or loyalty balance."
        actions={<Avatar name={profile?.fullName ?? "You"} userId={identity.userId} size="lg" imageUrl={photo} />}
      />
      <SectionPanel tone="success" icon={Trophy} title="Your progress">
        <dl className="grid gap-3 sm:grid-cols-4"><Stat label="Attended" value={progress.attendedCount} icon={CalendarCheck2} /><Stat label="Completed classes" value={progress.completed.length} icon={CheckCircle2} /><Stat label="Certificates" value={certificates.length} icon={Award} /><Stat label="Tracks explored" value={progress.verticals.length} icon={BookOpen} /></dl>
      </SectionPanel>
      <SectionPanel tone="brand" icon={BookOpen} title="Skills and tracks">{progress.verticals.length ? <div className="card flex flex-wrap gap-2 p-4">{progress.verticals.map((vertical, i) => <span key={vertical} className="chip-brand px-3 py-1 text-sm">{trackLabels[i]}</span>)}</div> : <p className="card p-4 text-sm text-foreground">Attend a class and the track appears here.</p>}</SectionPanel>
      <SectionPanel tone={certificates.length === 0 ? "brand" : "success"} icon={Award} title="Evidence"><div className="grid gap-3 sm:grid-cols-2">{certificates.map((certificate) => { const family = inferDomainFamily({ key: certificate.verticalKey, label: verticalLabel(verticals, certificate.verticalKey), category: verticals.find((v) => v.key === certificate.verticalKey)?.category ?? null }); return <article key={certificate.id} data-domain={family} style={domainStyle(family, certificate.verticalKey)} className="card-domain p-5"><p className="eyebrow">Attendance-backed certificate</p><h3 className="card-title mt-2">{certificate.sessionTitle}</h3><p className="mt-1 text-sm text-muted-foreground"><span className="mr-3">with {certificate.mentorName}</span><SessionTime utc={certificate.sessionDate} /></p><Link href={`/certificates?code=${encodeURIComponent(certificate.code)}`} className="btn-ghost btn-sm mt-4 inline-flex">View verification</Link></article>; })}{certificates.length === 0 && <div className="card p-5 text-sm text-foreground">No certificates yet. Attend a class to earn one; paying alone never creates one.</div>}</div></SectionPanel>
      {achievementsEnabled && <SectionPanel tone="success" icon={Medal} title="Private achievements"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{achievements.map((achievement) => <article key={achievement.key} className={achievement.earned ? "card border-l-4 border-l-success p-4" : "card p-4"}><p className={achievement.earned ? "font-bold text-success" : "font-bold"}>{achievement.earned ? "✓ " : "○ "}{achievement.label}</p><p className="mt-1 text-sm text-muted-foreground">{achievement.detail}</p></article>)}</div></SectionPanel>}
      {nextSteps.length > 0 && <SectionPanel tone="brand" icon={Route} title="Next steps, with reasons"><ol className="space-y-3">{nextSteps.map((step, index) => <li key={step.key} className="card p-4"><Link href={step.href} className="rounded font-bold text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">{index + 1}. {step.title}</Link><p className="mt-1 text-sm text-muted-foreground">{step.reason}</p></li>)}</ol></SectionPanel>}
      <div className="flex items-start gap-3 rounded-2xl border border-l-4 border-primary/20 border-l-primary bg-accent p-5 text-sm text-accent-foreground"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><ShieldCheck className="h-5 w-5" /></span><p>Built only from facts already in your account. Attending a class here does not make you licensed, employed or formally qualified; only an accredited institution can issue that.</p></div>
      <nav className="flex flex-wrap gap-3"><Link href="/progress" className="btn-ghost">Full learning history</Link><Link href="/discover" className="btn-primary">Find the next class</Link></nav>
    </div>
  );
}
/* Solid leaf icon chips (9 Oct): these numbers are things done, and a pale
   chip in a white card is exactly the faded look the owner objected to. */
function Stat({ label, value, icon: Icon }: { label: string; value: number; icon: LucideIcon }) { return <div className="card flex items-center gap-3 p-4"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-success text-success-foreground" aria-hidden><Icon className="h-5 w-5" /></span><div className="min-w-0"><dt className="eyebrow">{label}</dt><dd className="mt-0.5 text-2xl font-bold leading-none">{value}</dd></div></div>; }
