import Link from "next/link";
import { CheckCircle2, GraduationCap } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import SessionTime from "@/components/common/SessionTime";
import { rupees } from "@/components/sessions/SessionCard";
import { Progress } from "@/components/ui/progress";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { deriveAchievements, deriveSmartNextSteps } from "@/lib/engagement/achievements";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { CLASS_STATE_LABEL } from "@/lib/sessions/classState";
import LearnerActionPlanList from "@/components/v22/LearnerActionPlanList";

export const metadata = { title: "Your learning" };
export const dynamic = "force-dynamic";

/**
 * F46 — a learner's journey as a first-class view.
 *
 * Two things this page is careful about:
 *
 *   · **A declared-but-undelivered milestone stays visible.** That
 *     visibility is what makes a dispute answerable later, so the counts
 *     are shown even when they are unflattering to the mentor.
 *   · **The suggestion is honest about what it knows.** It is "more of
 *     the vertical you already finished something in", not a ranking
 *     engine. The research behind an engagement feed was the weakest in
 *     the set, and dressing a filter up as a recommendation would be a
 *     claim the code cannot support.
 */
export default async function ProgressPage() {
  const runtimeTerms = await getRuntimeTerms();
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your learning history is private to you.
        </p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const config = await getConfig();
  const [progress, suggested, certificates, referrals, achievementsEnabled, smartNextEnabled, actionItems, actionPlansEnabled] = await Promise.all([
    data.learners.progress(identity.userId),
    data.learners.suggestedNext(identity.userId),
    data.discovery.myCertificates(identity.userId),
    data.discovery.myReferrals(identity.userId),
    isEnabled("enableAchievements"),
    isEnabled("enableSmartNextSteps"),
    data.learningFlow.myActionItems(50).catch(() => []),
    isEnabled("enableSessionActionPlans"),
  ]);
  // `progress.verticals` is a list of raw `vertical_key`s. They are database
  // identifiers, so they go through the same resolver the cards use before
  // they reach a sentence — otherwise the Tracks stat reads "cuet".
  const trackLabels = progress.verticals.map((key) => verticalLabel(config.verticals, key));

  const achievements = achievementsEnabled
    ? deriveAchievements({ progress, certificates, referrals })
    : [];
  const smartNext = smartNextEnabled
    ? deriveSmartNextSteps({ progress: { ...progress, verticals: trackLabels }, suggestions: suggested, certificates })
    : [];
  const offlineEnabled = await isEnabled("enableOfflineLearning");

  const nothingYet =
    progress.completed.length === 0 && progress.upcoming.length === 0;

  return (
    <div className="mx-auto max-w-3xl py-6">
      {/* A leaf band: this page is what the learner has EARNED (9 Oct spec). */}
      <PageHeader
        back={<BackLink href="/" label="Back to home" />}
        tone="success"
        icon={GraduationCap}
        eyebrow="Your learning"
        title={nothingYet ? "Nothing here yet" : "History and what is next"}
      />

      {nothingYet ? (
        <div className="card mt-6 p-6">
          <p className="text-sm">
            Once you join a class it will show up here, along with the
            materials your {runtimeTerms.partnerLower} shares and anything still outstanding.
          </p>
          <Link href="/discover" className="btn-primary mt-4 inline-flex">
            Find a class
          </Link>
        </div>
      ) : (
        // Three across at every width — see the class page's stat row. (A
        // line comment, not `{/* */}`: this is expression position inside
        // the ternary, where braces would parse as an object literal.)
        <dl className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
          <Stat label="Completed" value={String(progress.completed.length)}
            note={`${progress.attendedCount} attended`} />
          <Stat label="Coming up" value={String(progress.upcoming.length)}
            note={progress.upcoming.length === 0 ? "nothing booked" : "booked"} />
          {/* The tracks of classes TAKEN, not the learner's focus — "Tracks:
              CUET" under "Focus: BPSC" read as a contradiction (9 Oct). */}
          <Stat label="Learned in" value={String(progress.verticals.length)}
            note={trackLabels.join(", ") || "no classes yet"} />
        </dl>
      )}

      {achievements.length > 0 && (
        <section className="mt-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">Private achievements</h2>
              <p className="mt-1 text-sm text-muted-foreground">Earned from your attendance, certificates and qualified referrals. Only you see them.</p>
            </div>
            <span className="text-sm font-bold text-muted-foreground">{achievements.filter((item) => item.earned).length}/{achievements.length} earned</span>
          </div>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {achievements.map((achievement) => {
              const percent = achievement.progress
                ? Math.round((achievement.progress.current / achievement.progress.target) * 100)
                : achievement.earned ? 100 : 0;
              return (
                <li key={achievement.key} className={`card p-4 ${achievement.earned ? "border-primary/40 bg-primary/5" : ""}`}>
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-semibold">{achievement.label}</h3>
                    {/* "○" read as an unselected radio button (UI review). In progress
                        now says how far along it is; earned keeps a check. */}
                    {achievement.earned
                      ? <CheckCircle2 className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                      : <span className="shrink-0 text-xs font-semibold text-muted-foreground" aria-hidden="true">{percent}%</span>}
                    <span className="sr-only">{achievement.earned ? "Earned" : "In progress"}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{achievement.detail}</p>
                  <Progress className="mt-3" value={percent} aria-label={`${achievement.label}: ${percent}%`} />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {smartNext.length > 0 && (
        <section className="mt-8 rounded-2xl border border-primary/20 bg-primary/5 p-5">
          {/*
            ⚠️  DO NOT REINSTATE A NOTE ABOUT HOW THIS IS COMPUTED.

                This carried "This is an in-house, rule-based guide—not an
                opaque AI score. Each suggestion states the fact that
                triggered it." Every clause of that is about our machinery:
                that we use rules, that we do not use a model, that each row
                carries its trigger. A learner reading their own progress
                does not need to be told which technique produced the list —
                and defending ourselves against a comparison nobody made
                invites the doubt it was trying to answer.

                The reason for each suggestion is already shown on the row
                itself, which is the honest version of the same promise:
                demonstrate it, do not describe it.
          */}
          <p className="eyebrow">Smart next steps</p>
          {/* "Recommended with the reason shown" described the machinery —
              the exact thing the note above says not to do. The reason is on
              every row; the heading only needs to say what the list is. */}
          <h2 className="mt-1 text-lg font-bold">Your next steps</h2>
          <ol className="mt-4 space-y-3">
            {smartNext.map((step, index) => (
              <li key={step.key} className="rounded-xl border border-border bg-card p-4">
                <div className="flex gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-white">{index + 1}</span>
                  <div>
                    <Link href={step.href} className="font-bold hover:text-primary">{step.title}</Link>
                    <p className="mt-1 text-sm text-muted-foreground">{step.reason}</p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}


      <LearnerActionPlanList initialItems={actionItems} editable={actionPlansEnabled} />

      {progress.upcoming.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-bold">Coming up</h2>
          <div className="mt-3 space-y-3">
            {progress.upcoming.map((s, index) => {
              // The track's colour, as on Discover and the partner's own
              // list, so a learner's next classes are told apart at a glance.
              const family = inferDomainFamily({ key: s.verticalKey, label: verticalLabel(config.verticals, s.verticalKey) });
              // The very next one is marked in the brand indigo ("the next
              // one in indigo"): of seven classes, this is the one to act on.
              const isNext = index === 0;
              return (
              <article key={s.id} data-domain={family} style={domainStyle(family, s.verticalKey)} className={`card-domain p-4 ${isNext ? "ring-2 ring-primary/35" : ""}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Words as well as the ring: colour is never the only signal. */}
                      {isNext && (
                        <span className="rounded-md bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">Next up</span>
                      )}
                      <p className="eyebrow">{verticalLabel(config.verticals, s.verticalKey)}</p>
                    </div>
                    <h3 className="mt-1 break-words font-bold leading-snug">
                      <Link href={`/sessions/${s.id}`} className="hover:text-primary">
                        {s.title}
                      </Link>
                    </h3>
                    {s.mentorName && (
                      <p className="mt-1 text-xs text-muted-foreground">with {s.mentorName}</p>
                    )}
                  </div>
                  {/*
                    ⚠️  THIS PRINTED THE RAW `status` COLUMN, CAPITALISED.

                        A learner read "Scheduled" on one class and
                        "Confirmed" on the next — two database values that
                        mean the same thing to them — and, worse, a class
                        showing "3 of 5 milestones delivered · 2
                        outstanding" was badged **Scheduled**. It had
                        plainly started. Reported from the screenshot set.

                    ⚠️  AND IT DELIBERATELY DOES NOT CALL `classState`.

                        `ProgressSession` carries no `durationMinutes`, and
                        `classState({ durationMinutes: 0 })` computes
                        `endsAt === scheduledAt`, so EVERY started class
                        would come back `completed` — the same family of
                        wrong label, introduced by the fix for it.

                        This list is `progress.upcoming`, which is the
                        lifecycle fact the projection already established:
                        anything finished is in the Completed list below.
                        So within this list, a start time in the past means
                        it is under way. If `durationMinutes` is ever added
                        to the projection, replace this with `classState`
                        rather than extending it.

                    No pill at all for a class that has not started: "Open"
                    on a class you have already booked read as a button, and
                    the time just below says everything it did.
                  */}
                  {(s.status === "cancelled" || Date.parse(s.scheduledAt) <= Date.now()) && (
                    <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium ${s.status === "cancelled" ? "border-border bg-muted text-muted-foreground" : "border-primary/30 bg-accent text-accent-foreground"}`}>
                      {s.status === "cancelled" ? CLASS_STATE_LABEL.cancelled : CLASS_STATE_LABEL.in_progress}
                    </span>
                  )}
                </div>
                <div className="mt-2 text-sm">
                  <SessionTime utc={s.scheduledAt} canonicalTz={s.timezone ?? "Asia/Kolkata"} />
                </div>
                <Milestones sessionId={s.id} done={s.milestonesDone} total={s.milestonesTotal}
                  notStarted={s.status !== "cancelled" && Date.parse(s.scheduledAt) > Date.now()} />
              </article>
              );
            })}
          </div>
        </section>
      )}

      {progress.completed.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-bold">Completed</h2>
          <div className="mt-3 space-y-3">
            {progress.completed.map((s) => (
              /*
                On THIS page a finished class is an achievement, not a
                closed listing, so one you attended is green (done) — the
                design-system brief's "completed in leaf". One you missed is
                neutral: green there would congratulate an absence. Never
                faded text either way.
              */
              <article
                key={s.id}
                className={`card p-4 ${s.attended === false ? "border-border bg-muted/60" : "border-success/30 bg-success/[0.06]"}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="eyebrow">{verticalLabel(config.verticals, s.verticalKey)}</p>
                    <h3 className="mt-1 break-words font-bold leading-snug">
                      <Link href={`/sessions/${s.id}`} className="hover:text-primary">
                        {s.title}
                      </Link>
                    </h3>
                    {/* Spaced items, not a "·" run (9 Oct capture review). */}
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      {s.mentorName && <span>with {s.mentorName}</span>}
                      <SessionTime utc={s.scheduledAt} />
                    </p>
                  </div>
                  {s.attended === false && (
                    <span className="shrink-0 rounded-full border border-urgent/30 bg-urgent/10 px-2.5 py-0.5 text-xs font-medium text-urgent">
                      Did not attend
                    </span>
                  )}
                  {/* Only when attendance is RECORDED — an unknown is not a tick. */}
                  {s.attended === true && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Attended
                    </span>
                  )}
                </div>

                <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span>{s.materials ?? 0} material{(s.materials ?? 0) === 1 ? "" : "s"}</span>
                  {s.myRating ? <span>You rated it {s.myRating}/5</span> : null}
                </p>
                {/* `finished` — this is the Completed list, so an
                    undelivered part is never coming. See `Milestones`. */}
                <Milestones sessionId={s.id} done={s.milestonesDone} total={s.milestonesTotal} finished />
              </article>
            ))}
          </div>
        </section>
      )}

      {suggested.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-bold">You might want next</h2>
          {/* Say what the suggestion is BASED ON. A recommendation with no
              stated basis invites the reader to imagine a cleverer one
              than exists. */}
          <p className="mt-1 text-sm text-muted-foreground">
            More {trackLabels.join(" and ")} classes with verified {runtimeTerms.partnersLower}, because that is
            what you have been studying.
          </p>
          <div className="mt-3 space-y-3">
            {suggested.map((s) => (
              <article key={s.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words font-semibold leading-snug">
                      <Link href={`/sessions/${s.id}`} className="hover:text-primary">
                        {s.title}
                      </Link>
                    </h3>
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      {s.mentorName && <span>{s.mentorName}</span>}
                      {s.verifiedTitle && <span>{s.verifiedTitle}</span>}
                      {s.followingMentor && <span>You follow them</span>}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-bold">
                    {s.pricePaise === 0 ? "Free" : rupees(s.pricePaise)}
                  </span>
                </div>
                <div className="mt-2 text-sm">
                  <SessionTime utc={s.scheduledAt} canonicalTz={s.timezone} />
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* The learner's own hub. These four pages otherwise exist with
          nothing linking to them, which for a user is the same as not
          existing at all. */}
      <nav className="mt-10 border-t border-border pt-5">
        <h2 className="text-sm font-bold text-muted-foreground">Also yours</h2>
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <li><Link href="/orders" className="underline hover:text-primary">Your payments</Link></li>
          <li><Link href="/certificates" className="underline hover:text-primary">Certificates</Link></li>
          <li><Link href="/referrals" className="underline hover:text-primary">Refer a friend</Link></li>
          {offlineEnabled && <li><Link href="/offline" className="underline hover:text-primary">Offline library</Link></li>}
          <li><Link href="/settings/privacy" className="underline hover:text-primary">Privacy and your data</Link></li>
        </ul>
      </nav>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card min-w-0 p-3 sm:p-4">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1.5 text-2xl font-bold leading-none tabular-nums sm:text-3xl">{value}</dd>
      <p className="mt-0.5 break-words text-sm leading-snug text-muted-foreground">{note}</p>
    </div>
  );
}

/**
 * Outstanding milestones are shown, not hidden. An undelivered one is the
 * evidence a dispute rests on, so it stays visible on the learner's own
 * page rather than only in an admin queue.
 */
/**
 * ⚠️  THE SUMMARY IS NOW A LINK, BECAUSE IT WAS ANSWERING HALF A QUESTION.
 *
 *     Reported by the product owner: "it is showing 2 of the 3 milestones
 *     completed and when I click milestones nothing shows." Exactly right —
 *     this was a progress bar and a caption with nothing behind them. It told
 *     a learner "1 outstanding" and gave them no way to find out WHICH, which
 *     is the only thing they actually want at that moment.
 *
 *     The detail was never missing, only unreachable: `MilestoneProgress` on
 *     the class page already renders every part with its state, its duration
 *     and its price. So this links there rather than duplicating it — a
 *     second milestone list would be a second thing to keep true.
 *
 *     `sessionId` is required rather than optional on purpose. Both call
 *     sites have it, and an optional id would let a future caller
 *     reintroduce exactly the dead-end this fixes.
 */
/**
 * ⚠️  "OUTSTANDING" IS A PROMISE. ON A FINISHED CLASS IT IS A FALSE ONE.
 *
 *     The Completed list showed "CUET strategy — completed cohort ·
 *     2 of 3 milestones delivered · 1 outstanding". Reported from the
 *     screenshot set with the right question: either it is not truly
 *     completed, or the undelivered part needs naming as a failure rather
 *     than as pending work.
 *
 *     It IS completed — the class is over. So the part was never
 *     delivered, and "outstanding" tells a learner to keep waiting for
 *     something that is not coming. That matters beyond wording: an
 *     undelivered part on a finished class is the evidence a refund or
 *     dispute rests on, and the word decides whether the learner knows
 *     they have a claim.
 */
function Milestones({
  sessionId,
  done,
  total,
  finished = false,
  notStarted = false,
}: {
  sessionId: string;
  done: number;
  total: number;
  /** The class is over, so nothing further will be delivered. */
  finished?: boolean;
  /** The class has not begun: nothing is due, so nothing is "outstanding". */
  notStarted?: boolean;
}) {
  if (total === 0) return null;
  /*
   * ⚠️  ONLY LATE IS LATE, HERE TOO (9 Oct capture): an upcoming class said
   *     "0 of 5 milestones delivered · 5 outstanding" in the warning colour —
   *     the alarm the milestone review objected to on the class page. Before
   *     the class starts it says what is promised, calmly.
   */
  /*
   * ⚠️  THESE ARE PAYMENT STAGES, NOT PARTS (9 Oct capture review: one name
   *     per concept). The counts are `session_deliverables` — what the
   *     partner promised and marks delivered, each releasing its share of the
   *     money — so they say "payment stages", as the instalments page does.
   *     "Parts" are the priced `session_chapters`, a different thing.
   */
  const stages = (n: number) => `${n} payment stage${n === 1 ? "" : "s"}`;
  if (notStarted) {
    return (
      <Link href={`/sessions/${sessionId}`} className="group mt-2 block rounded-lg text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
        {stages(total)}, delivered once the class runs.
        <span className="ml-2 font-semibold text-primary underline-offset-2 group-hover:underline">See each stage</span>
      </Link>
    );
  }
  const outstanding = total - done;
  const label = `${done} of ${stages(total)} delivered.`;
  const shortfall = finished
    ? ` ${outstanding} ${outstanding === 1 ? "was" : "were"} never delivered.`
    : ` ${outstanding} ${outstanding === 1 ? "is" : "are"} not delivered yet.`;

  return (
    <Link
      href={`/sessions/${sessionId}`}
      /* A block link so the bar and the caption are one target, not a 12px
         line of text. `group` drives the hover cue on the caption below. */
      className="group mt-2 block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      aria-label={`${label} See each stage of this class.`}
    >
      <Progress value={Math.round((done / total) * 100)} aria-label={label} />
      <p className={`mt-1 text-xs ${outstanding > 0 ? "text-urgent" : "text-muted-foreground"}`}>
        {label}
        {outstanding > 0 ? shortfall : ""}
        {/* `ml-2`, not `ml-1`: at 320px 4px read as no gap at all against
            the sentence before it. The space was there; it was not enough. */}
        <span className="ml-2 font-semibold text-primary underline-offset-2 group-hover:underline">
          {finished && outstanding > 0 ? "See what was missed" : "See each stage"}
        </span>
      </p>
    </Link>
  );
}
