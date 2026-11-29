"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { HeartHandshake, MapPin, ShieldCheck, SlidersHorizontal, UserPlus, Users, Wifi } from "lucide-react";
import Avatar from "@/components/media/Avatar";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import type {
  LearningCircleCandidate, LearningCircleMatch, LearningCircleProfile,
} from "@/lib/db";

type Topic = { slug: string; label: string };
type Props = {
  initialProfile: LearningCircleProfile | null;
  initialCandidates: LearningCircleCandidate[];
  initialMatches: LearningCircleMatch[];
  topics: Topic[];
};

const LANGUAGES = [
  ["en", "English"], ["hi", "हिन्दी"], ["bn", "বাংলা"], ["ta", "தமிழ்"],
  ["te", "తెలుగు"], ["mr", "मराठी"], ["kn", "ಕನ್ನಡ"], ["ml", "മലയാളം"],
] as const;

function cityCode(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

export default function LearningCirclesClient({
  initialProfile, initialCandidates, initialMatches, topics,
}: Props) {
  const [profile, setProfile] = useState(initialProfile);
  const [candidates, setCandidates] = useState(initialCandidates);
  const [matches, setMatches] = useState(initialMatches);
  const [editing, setEditing] = useState(!initialProfile);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const topicLabels = useMemo(() => new Map(topics.map((topic) => [topic.slug, topic.label])), [topics]);

  async function parse(response: Response) {
    const json = await response.json();
    if (!json.ok) throw new Error(json.error?.message ?? "Request could not be completed.");
    return json.data;
  }

  async function reloadCircleData() {
    const profileData = await parse(await fetch("/api/learning-circles/profile", { cache: "no-store" }));
    const nextProfile = profileData.profile as LearningCircleProfile | null;
    setProfile(nextProfile);
    if (!nextProfile?.enabled) {
      setCandidates([]);
      setMatches([]);
      return;
    }
    const [candidateData, matchData] = await Promise.all([
      parse(await fetch("/api/learning-circles/candidates", { cache: "no-store" })),
      parse(await fetch("/api/learning-circles/matches", { cache: "no-store" })),
    ]);
    setCandidates(candidateData.candidates as LearningCircleCandidate[]);
    setMatches(matchData.matches as LearningCircleMatch[]);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const cityLabel = String(form.get("cityLabel") ?? "");
    setBusy("save"); setMessage("");
    try {
      await parse(await fetch("/api/learning-circles/profile", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayAlias: String(form.get("displayAlias") ?? ""),
          cityCode: cityCode(cityLabel), cityLabel,
          areaLabel: String(form.get("areaLabel") ?? "") || null,
          radiusKm: Number(form.get("radiusKm") ?? 10),
          onlineOk: form.get("onlineOk") === "on",
          inPersonOk: form.get("inPersonOk") === "on",
          languages: form.getAll("languages").map(String),
          topicSlugs: form.getAll("topics").map(String),
          availabilitySummary: String(form.get("availabilitySummary") ?? ""),
          intro: String(form.get("intro") ?? "") || null,
          adultConfirmed: form.get("adultConfirmed") === "on",
          enabled: form.get("enabled") === "on",
        }),
      }));
      await reloadCircleData();
      setMessage("Profile saved. Matching uses only the coarse criteria shown here.");
      setEditing(false);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save."); }
    finally { setBusy(""); }
  }

  async function act(peerId: string, action: "interest" | "decline") {
    setBusy(`${action}:${peerId}`); setMessage("");
    try {
      const data = await parse(await fetch(`/api/learning-circles/${action}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ peerId }),
      }));
      await reloadCircleData();
      if (action === "interest" && data.matched) {
        setMessage("It is mutual. You can now form a learning pool together—contact details remain private.");
      } else if (action === "interest") {
        setMessage("Interest recorded privately. The other learner is not notified unless it becomes mutual.");
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not update this suggestion."); }
    finally { setBusy(""); }
  }

  return (
    <div className="space-y-8 py-4">
      {/* 9 Oct (later): a flat indigo band — the shared PageHeader, never the
          pastel gradient with circles that was removed. The three rules
          below sit on their own panel. */}
      <PageHeader
        tone="brand"
        icon={Users}
        eyebrow="Private, criteria-based matching"
        title="Nearby learning circles"
        className="mb-0"
        actions={<button className="btn-inverse" onClick={() => setEditing((value) => !value)}>{editing ? "Close settings" : "Edit matching criteria"}</button>}
        description={
          <>
            {/*
              Trimmed from 238 characters. The list of what this is NOT stays,
              because it is the safety promise and the reason the feature is
              shaped the way it is — but as a list, not a sentence explaining
              that it is a list.

              ⚠️  IT NAMES NO COMPARISON, DELIBERATELY. Earlier copy here
                  read "not a dating app" and then "No swiping". Both refuse
                  a frame by invoking it — and nobody arriving at an
                  exam-prep study-partner page was holding that frame until
                  the page handed it to them. "Swiping" carries no
                  information at all; it is an app-culture reference.

                  The safety promise is not the disclaimer, it is the four
                  concrete rules, and those are enforceable and checkable in
                  a way a disclaimer never is: coarse location only, no
                  direct messaging, interest is mutual before anything is
                  revealed, and matches lead to an ordinary learning pool.
                  `verify-v10.mjs` asserts THOSE now, so the guard survives
                  the wording change instead of pinning one sentence.
            */}
            Find adult learners in your city who share your topics, language, mode and availability.
            Learning purpose only: no GPS or exact distance, no direct messaging, and interest is
            never one-sided.
          </>
        }
      />

      <SectionPanel tone="brand" icon={ShieldCheck} title="How matching stays private">
        <div className="grid gap-3 sm:grid-cols-3">
          <SafetyFact icon={<MapPin className="h-5 w-5" />} title="Coarse location only" body="Same area or same city—not a map pin or exact distance." />
          <SafetyFact icon={<ShieldCheck className="h-5 w-5" />} title="Mutual and private" body="Interest stays private until both learners choose it." />
          <SafetyFact icon={<Users className="h-5 w-5" />} title="Learning purpose only" body="Matches lead to a normal learning pool, with the usual safety controls." />
        </div>
      </SectionPanel>

      {editing && (
        <SectionPanel tone="brand" icon={SlidersHorizontal} title="Your matching criteria" description="Use a public alias. No phone number, email, social handle or exact address.">
        <form onSubmit={save} className="card space-y-5 p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Public alias" name="displayAlias" defaultValue={profile?.displayAlias ?? ""} required maxLength={40} />
            <Field label="City" name="cityLabel" defaultValue={profile?.cityLabel ?? ""} required maxLength={80} placeholder="Patna" />
            <Field label="Area (optional, no street/address)" name="areaLabel" defaultValue={profile?.areaLabel ?? ""} maxLength={80} placeholder="Boring Road area" />
            <div><label htmlFor="circle-radius-km" className="label">Discovery breadth</label><SheetSelect id="circle-radius-km" name="radiusKm" label="Discovery breadth" defaultValue={String(profile?.radiusKm ?? 10)} describedBy="circle-breadth-help" groups={[{ options: [{ value: "5", label: "Same area only" }, { value: "10", label: "Same area first" }, { value: "50", label: "Anywhere in the same city" }] }]} /><span id="circle-breadth-help" className="mt-1 block text-xs text-muted-foreground">Wider choices still show your area first. The platform never calculates or reveals exact distance.</span></div>
          </div>
          <fieldset><legend className="label">Learning mode</legend><div className="mt-2 flex flex-wrap gap-4 text-sm"><Check name="onlineOk" label="Online is fine" defaultChecked={profile?.onlineOk ?? true} /><Check name="inPersonOk" label="Open to safe public in-person study" defaultChecked={profile?.inPersonOk ?? false} /></div></fieldset>
          <fieldset><legend className="label">Languages</legend><div className="mt-2 flex flex-wrap gap-2">{LANGUAGES.map(([code, label]) => <label key={code} className="inline-flex min-h-[2.75rem] cursor-pointer items-center rounded-full border border-input bg-card px-3 py-1.5 text-sm text-foreground has-[:checked]:border-primary/40 has-[:checked]:bg-accent has-[:checked]:text-accent-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40"><input type="checkbox" name="languages" value={code} defaultChecked={profile?.languages.includes(code) ?? code === "en"} className="mr-2 h-4 w-4" />{label}</label>)}</div></fieldset>
          <fieldset><legend className="label">Topics</legend><div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{topics.map((topic) => <label key={topic.slug} className="flex min-h-[2.75rem] cursor-pointer items-center rounded-xl border border-input bg-card p-3 text-sm text-foreground has-[:checked]:border-primary/40 has-[:checked]:bg-accent has-[:checked]:text-accent-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40"><input type="checkbox" name="topics" value={topic.slug} defaultChecked={profile?.topicSlugs.includes(topic.slug)} className="mr-2 h-4 w-4 shrink-0" />{topic.label}</label>)}</div></fieldset>
          <div><label className="label" htmlFor="circle-availability">Availability</label><input id="circle-availability" name="availabilitySummary" className="input" required minLength={3} maxLength={240} defaultValue={profile?.availabilitySummary ?? ""} placeholder="Weekdays after 7 pm; Sunday mornings" /></div>
          <div><label className="label" htmlFor="circle-intro">Learning-only introduction (optional)</label><textarea id="circle-intro" name="intro" className="input min-h-24" maxLength={300} defaultValue={profile?.intro ?? ""} placeholder="What you are preparing for, and when you like to practise." /></div>
          <div className="grid gap-3 sm:grid-cols-2"><Check name="enabled" label="Keep my profile discoverable" defaultChecked={profile?.enabled ?? true} /><Check name="adultConfirmed" label="I am 18 or older and opt in to this matching feature" defaultChecked={Boolean(profile)} required /></div>
          <button className="btn-primary" disabled={busy === "save"}>{busy === "save" ? "Saving…" : "Save criteria"}</button>
        </form>
        </SectionPanel>
      )}

      {message && <p role="status" className="notice-info font-medium">{message}</p>}

      {/* Mutual: both said yes, so the leaf "confirmed" panel. */}
      {matches.length > 0 && (
        <SectionPanel tone="success" icon={HeartHandshake} title="Ready to form a learning pool" description="Mutual matches. Contact details stay private."><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{matches.map((match) => <MatchCard key={match.peerId} match={match} labels={topicLabels} />)}</div></SectionPanel>
      )}

      {/* People a circle could form around: the marigold "gathering" panel. */}
      <SectionPanel tone="forming" icon={UserPlus} title="People who fit your criteria" description="Suggestions only. Nobody is told unless interest is mutual.">
        {!profile ? <div className="card p-6 text-content text-foreground">Create your private matching criteria to see suggestions.</div>
          : candidates.length === 0 ? <div className="card p-6 text-content text-foreground">No new suggestions right now. Try a wider topic, language or learning mode. Your exact location is never needed.</div>
          : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{candidates.map((candidate) => <CandidateCard key={candidate.peerId} candidate={candidate} labels={topicLabels} busy={busy} onAction={act} />)}</div>}
      </SectionPanel>
    </div>
  );
}

/* A benefit card: the rule's icon in a SOLID chip, then the rule in words. */
function SafetyFact({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) { return <div className="card p-4 sm:p-5"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>{icon}</span><h3 className="mt-3 font-bold">{title}</h3><p className="mt-1 text-sm text-muted-foreground">{body}</p></div>; }
function Field(props: React.InputHTMLAttributes<HTMLInputElement> & { label: string; name: string }) {
  const { label, name, id = `circle-${name}`, ...input } = props;
  return <label htmlFor={id}><span className="label">{label}</span><input id={id} name={name} className="input" {...input} /></label>;
}
function Check({ name, label, defaultChecked, required }: { name: string; label: string; defaultChecked?: boolean; required?: boolean }) { return <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" name={name} defaultChecked={defaultChecked} required={required} /><span>{label}</span></label>; }
/* Topics in the brand tint (what you share), languages as plain chips. A
   language is shown as its stored code, which is data, not a label. */
function Chips({ values, labels }: { values: string[]; labels?: Map<string, string> }) { return <div className="flex flex-wrap gap-1.5">{values.map((value) => <span key={value} className={labels ? "chip-brand" : "chip"}>{labels?.get(value) ?? value.toUpperCase()}</span>)}</div>; }
/* The alias as a face: a lettermark only. No photograph is ever looked up
   here, because matching is by alias and a picture would identify. */
function Person({ alias, peerId, distanceBand, cityLabel }: { alias: string; peerId: string; distanceBand: string; cityLabel: string }) { return <div className="flex min-w-0 items-center gap-3"><span aria-hidden="true" className="shrink-0"><Avatar name={alias} userId={peerId} size="md" /></span><div className="min-w-0"><h3 className="break-words font-bold text-foreground">{alias}</h3><p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground"><span>{distanceBand.charAt(0).toUpperCase() + distanceBand.slice(1)}</span><span>{cityLabel}</span></p></div></div>; }
function CandidateCard({ candidate, labels, busy, onAction }: { candidate: LearningCircleCandidate; labels: Map<string, string>; busy: string; onAction: (id: string, action: "interest" | "decline") => void }) { return <article className="card flex flex-col p-5"><div className="flex items-start justify-between gap-3"><Person alias={candidate.displayAlias} peerId={candidate.peerId} distanceBand={candidate.distanceBand} cityLabel={candidate.cityLabel} /><span className="chip-brand shrink-0">fit {candidate.score}</span></div>{candidate.intro && <p className="mt-3 text-content text-foreground">{candidate.intro}</p>}<div className="mt-3 space-y-2"><Chips values={candidate.sharedTopics} labels={labels} /><Chips values={candidate.sharedLanguages} /></div><p className="mt-3 flex items-start gap-1.5 text-sm text-muted-foreground"><Wifi className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />{candidate.availabilitySummary}</p><div className="mt-auto flex gap-2 pt-4"><button className="btn-primary flex-1 text-sm" disabled={busy.endsWith(candidate.peerId)} onClick={() => onAction(candidate.peerId, "interest")}>Interested</button><button className="btn-ghost text-sm" disabled={busy.endsWith(candidate.peerId)} onClick={() => onAction(candidate.peerId, "decline")}>Not for me</button></div></article>; }
function MatchCard({ match, labels }: { match: LearningCircleMatch; labels: Map<string, string> }) { return <article className="card flex flex-col border-success/40 p-5"><div className="flex items-start justify-between gap-3"><Person alias={match.displayAlias} peerId={match.peerId} distanceBand={match.distanceBand} cityLabel={match.cityLabel} /><span className="chip-success shrink-0">Mutual</span></div><div className="mt-3 space-y-2"><Chips values={match.sharedTopics} labels={labels} /><Chips values={match.sharedLanguages} /></div><p className="mt-3 text-sm text-muted-foreground">{match.availabilitySummary}</p><Link href={`/campaigns/new?topics=${encodeURIComponent(match.sharedTopics.join(","))}`} className="btn-accent mt-4 inline-flex self-start text-sm">Start a learning pool</Link><p className="mt-2 text-xs text-muted-foreground">Contact details remain private. Use the platform’s invite and support controls.</p></article>; }
