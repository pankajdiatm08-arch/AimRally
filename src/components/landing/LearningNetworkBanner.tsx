"use client";
import Link from "next/link";
import { BriefcaseBusiness, ShieldCheck, UsersRound, Video } from "lucide-react";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import { brand } from "@/config/brand";
import SeatFill from "@/components/sessions/SeatFill";

/*
  ⚠️  FOUR TITLES REWRITTEN OUT OF OUR OWN VOCABULARY.
      These were "Demand-led groups", "Live + resumable", "Verified
      expertise" and "IP-safe advisory" — the words we use in backlog
      tickets, on the first screen a stranger sees. "Demand-led" and
      "IP-safe" are not phrases anybody preparing for an exam has ever said
      out loud, and "resumable" and "live delivery" describe the mechanism
      rather than what the learner gets.

      "not another generic catalogue" also went: a swipe at competitors in a
      hero invites the comparison instead of making the case, and this
      product has enough of one. One list, used as boxes when there is no
      pool to show and as a row under the pool when there is.
*/
const FEATURES = (partners: string) => [
  { icon: UsersRound, title: "You set the goal", body: "A group forms around what you actually need to learn." },
  { icon: Video, title: "Live, easy to catch up", body: "Lost your connection? Rejoin. The recording starts where you stopped." },
  { icon: ShieldCheck, title: "Evidence-backed", body: `${partners} can teach only in areas supported by reviewed evidence.` },
  { icon: BriefcaseBusiness, title: "Personal guidance", body: "Talk through your skills and next steps. Confidential work stays out of it." },
];

/** A real pool still forming, chosen by the page — counts only, never who. */
export type FormingPool = { id: string; title: string; trackLabel: string; joined: number; required: number; shortfall: number };

/** One real pool is stronger proof than a generic feature claim. */
export function FormingPoolPreview({ pool, className = "" }: { pool: FormingPool; className?: string }) {
  const terms = useTerms();
  return (
    <Link
      href={`/campaigns/${pool.id}`}
      className={`block rounded-2xl bg-card p-5 text-card-foreground shadow-[var(--shadow-3)] transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-foreground/40 sm:p-6 ${className}`}
    >
      <p className="text-xs font-semibold text-forming-deep">
        {pool.shortfall === 0 ? "A learning pool ready for a partner" : "A learning pool forming now"}
      </p>
      <p className="mt-2 text-lg font-bold leading-snug sm:text-xl">{pool.title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{pool.trackLabel}, started by {terms.learnersLower}</p>
      <SeatFill
        size="lg"
        className="mt-4"
        enrolled={pool.joined}
        capacity={pool.required}
        floor={pool.required}
        label={<span className="text-sm">{pool.joined} of {pool.required} joined</span>}
      />
      <p className="mt-3 text-sm font-semibold">
        {pool.shortfall === 0
          ? `Enough people have joined. A ${terms.partnerLower} can take it on now.`
          : pool.shortfall === 1
            ? `One more person and it opens to ${terms.partnersLower}.`
            : `${pool.shortfall} more people and it opens to ${terms.partnersLower}.`}
      </p>
    </Link>
  );
}

/**
 * Responsive, dependency-free hero artwork.
 *
 * It is deliberately an inline SVG/CSS composition rather than a remotely
 * hosted marketing image: the first contentful paint has no image CDN
 * dependency, the artwork remains sharp on mobile, and the product can be
 * self-hosted without changing a URL.
 */
export default function LearningNetworkBanner({
  advisoryEnabled,
  formingPool = null,
  outcomeFirst = false,
}: {
  advisoryEnabled: boolean;
  formingPool?: FormingPool | null;
  /** The existing anonymous acquisition experiment, never the default page. */
  outcomeFirst?: boolean;
}) {
  const terms=useTerms();
  /*
   * ⚠️  FLAT, MATCHING `.dashboard-hero`. THIS ONE WAS MISSED FIRST TIME.
   *
   *     The partner and search heroes were flattened in globals.css, but
   *     the LANDING hero is this component with its own
   *     `bg-gradient-to-br from-primary via-primary to-accent-foreground`
   *     plus an absolutely-positioned SVG of haloes, circles and dashed
   *     connector lines. So the first screen a stranger ever sees — the
   *     one the "96.5% of saturated pixels in one hue" measurement was
   *     taken from — still had the exact treatment the others had lost.
   *
   *     Found by looking at the rendered landing page, not by grepping
   *     for `gradient`: that grep returns 21 matches and I had assumed
   *     the hero ones were dealt with.
   *
   *     `hsl(245 58% 33%)` is the same flat value the other two heroes
   *     use, so all three now agree. It does NOT pick a new hue — that
   *     decision is still open. The decorative SVG goes entirely; it was
   *     the "abstract circles and connector lines" that three separate
   *     reviews named as template signature.
   *
   *     (Comment sits above the `return`: a braced JSX comment there is a
   *     second child of the returned expression and will not parse.)
   */
  return (
    <section className="relative overflow-hidden rounded-[2rem] border border-white/10 bg-[hsl(231_56%_25%)] px-6 py-8 text-primary-foreground shadow-xl shadow-primary/15 sm:px-10 sm:py-12">

      <div className="relative grid items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(280px,.9fr)]">
        <div>
          {/* Sentence case, like every other eyebrow in the product now. */}
          {/* Name and slogan spaced, not joined by "·" (9 Oct capture review). */}
          <p className="flex flex-wrap gap-x-3 text-xs font-medium text-primary-foreground/80">
            <span>{brand.name}</span>
            {brand.slogan ? <span>{brand.slogan}</span> : null}
          </p>
          <h1 className="mt-4 max-w-3xl text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
            {outcomeFirst
              ? "Find—or form—the cohort for your exact goal."
              : "The right people, around the exact outcome you need."}
          </h1>
          {/*
            ⚠️  THE SECOND SENTENCE USED TO BE A DISCLAIMER, AND IT COST US
                THE OPENING LINE OF THE PRODUCT.

                It read: "Payments stay protected and practical guidance
                stays clear of confidential employer or client information."

                Nineteen words of that are a confidentiality caveat, in the
                first paragraph a stranger ever reads. Nobody arriving here
                has yet worried about leaking their employer's secrets — so
                raising it introduces a fear rather than answering one, and
                it buries the half that IS a buying concern: what happens to
                my money. The caveat is real and still stated, on the
                advisory card where somebody is actually deciding to book a
                private conversation.
          */}
          <p className="mt-5 max-w-2xl text-base leading-relaxed text-primary-foreground/80 sm:text-lg">
            {outcomeFirst
              ? "Search for what you want to achieve. If nothing fits, start a learning pool and bring the right people together."
              : <>Build a small learning group, join a live class, or speak personally with a verified {terms.advisorLower}. Your money is held safely until the class has been taught.</>}
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            {/* Marigold on indigo — the brief's one bold accent on the landing
                page, and the action that starts a group forming. Ink on it
                (8.26:1), never white. */}
            <Link href={outcomeFirst ? "#home-outcome-search" : "/discover"} className="inline-flex items-center gap-2 rounded-xl bg-forming px-5 py-3 text-sm font-bold text-forming-foreground shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg hover:brightness-[0.97] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-foreground/40">
              {/* No arrow: the label says what happens (the brief's rule). */}
              {outcomeFirst ? "Find my learning goal" : "Explore live learning"}
            </Link>
            {advisoryEnabled && (
              <Link href="/advisory/new" className="inline-flex items-center gap-2 rounded-xl border border-primary-foreground/35 bg-primary-foreground/10 px-5 py-3 text-sm font-bold text-primary-foreground backdrop-blur transition hover:bg-primary-foreground/20 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-foreground/30">
                Ask an {terms.advisor} <BriefcaseBusiness className="h-4 w-4" aria-hidden />
              </Link>
            )}
          </div>
        </div>

        {formingPool ? (
          /*
            ⚠️  THE PRODUCT WORKING, NOT FOUR FEATURE BOXES (8 Oct, design-
                system brief + its outside review). One real pool still
                forming: its own title, its seats, and the gap to opening —
                which explains the whole idea in one picture. Counts only:
                who is in a pool is never shown, here or on its card.
          */
          <div className={outcomeFirst ? "hidden sm:block" : undefined}>
            <FormingPoolPreview pool={formingPool} />
          </div>
        ) : (
        /* Phones: these four come AFTER the search box (`LandingPoints`, review 13 Oct). */
        <div className="hidden gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {FEATURES(terms.partners).map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-primary-foreground/20 bg-primary-foreground/10 p-4 backdrop-blur-md">
              <Icon className="h-5 w-5 text-primary-foreground/80" aria-hidden />
              <h2 className="mt-3 text-sm font-bold">{title}</h2>
              <p className="mt-1 text-xs leading-relaxed text-primary-foreground/80">{body}</p>
            </div>
          ))}
        </div>
        )}
      </div>
      {/* With a pool in the hero, the four points stay — as a light row of
          words under it, not four more boxes competing with the pool. */}
      {formingPool && (
        <ul className="relative mt-8 hidden gap-x-6 gap-y-4 border-t border-primary-foreground/15 pt-6 sm:grid sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES(terms.partners).map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex gap-3">
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary-foreground/80" aria-hidden />
              <span>
                <span className="block text-sm font-bold">{title}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-primary-foreground/80">{body}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The banner's four points, for PHONES only, placed by the page after its
 * search box (outside review, 13 Oct: on a phone a first-time visitor
 * scrolled past four feature cards before reaching Search, the product's
 * main action). From `sm` up the banner shows them as before.
 */
export function LandingPoints() {
  const terms = useTerms();
  return (
    <ul className="mt-4 grid gap-3 sm:hidden">
      {FEATURES(terms.partners).map(({ icon: Icon, title, body }) => (
        <li key={title} className="card flex gap-3 p-4">
          <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
          <span>
            <span className="block text-sm font-bold">{title}</span>
            <span className="mt-0.5 block text-sm leading-relaxed text-muted-foreground">{body}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
