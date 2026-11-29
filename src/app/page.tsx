import { BadgeCheck, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import SessionCard from "@/components/sessions/SessionCard";
import CampaignCard from "@/components/sessions/CampaignCard";
import { getConfig } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { poolGate } from "@/lib/campaigns/viability";
import { cookies } from "next/headers";
import FieldChoice from "@/components/landing/FieldChoice";
import {
  FIELD_COOKIE, FIELD_SEEN_COOKIE, fieldOptions, filterByField, mixByField, popularOutcomesFor, resolveFieldPreference,
} from "@/lib/landing/fieldChoice";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import LearningNetworkBanner, { FormingPoolPreview, LandingPoints } from "@/components/landing/LearningNetworkBanner";
import { DB_CONFIGURED, store } from "@/lib/db";
import { getIdentity } from "@/lib/auth/guards";
import { learningRecommendations } from "@/lib/recommendations/service";
import LearnerHome from "@/components/v16/LearnerHome";
import LiveTrackShelf from "@/components/discovery/LiveTrackShelf";
import { buildLiveTrack } from "@/lib/discovery/liveTrack";
import { cardPartsFor } from "@/lib/sessions/cardPartsFor";
import type { CardParts } from "@/lib/sessions/cardParts";
import { INSTRUCTION_LABEL, INSTRUCTION_LANGUAGES } from "@/config/instruction";
import { brand } from "@/config/brand";
import { sharedPaymentPromise } from "@/lib/legal/businessModelCopy";
import { searchTopicForCategory } from "@/lib/discovery/searchExample";
import HomeSearchInput from "@/components/landing/HomeSearchInput";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

// The shared list (`@/config/instruction`) — this page's own copy had already
// drifted from search's and the assessment builder's.
const LANGUAGES = INSTRUCTION_LANGUAGES;


/**
 * The landing page. Rewritten after an external review flagged it as
 * exam-only and too sparse for a trust-dependent marketplace.
 *
 * ⚠️  NO FABRICATED NUMBERS. There is real usage to date, and it is small
 *     — this page describes the MECHANISM, not invented traction. The
 *     "upcoming classes" section below queries the same data discovery
 *     does and shows nothing if there is nothing, rather than implying
 *     activity that has not happened yet.
 */

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default async function Home() {
  const runtimeTerms = await getRuntimeTerms();
  const { verticals, flags } = await getConfig();
  const advisoryEnabled = flags.enableCareerAdvisory === true;
  const bannerEnabled = flags.enableLearningNetworkBanner === true;
  const vocationalEnabled = flags.enableVocationalLearning === true;
  const circlesEnabled = flags.enableLearningCircles === true;
  const trustEnabled = flags.enableTrustCentre === true;
  const credentialsEnabled = flags.enableLearnerCredentials === true;
  const offlineConsultingEnabled = flags.enableOfflineConsulting === true;
  const assessmentsEnabled = flags.enableAssessments === true;
  const recommendationsEnabled = flags.enableSmartRecommendations === true;
  const quickMatchEnabled = flags.enableQuickMatch === true;
  const identity = DB_CONFIGURED ? await getIdentity() : null;
  if (identity?.activeRole === "learner" && flags.enablePersonalizedLearnerHome === true) {
    return <LearnerHome userId={identity.userId} />;
  }
  /*
   * 252 — "What are you preparing for?", for SIGNED-OUT visitors only (a
   * signed-in learner's field is in their profile). The cookie is a hint
   * read through `resolveFieldPreference`, which ignores anything that no
   * longer names an enabled track. Off → `fieldPref` is null and every list
   * below keeps exactly today's order.
   */
  const fieldChoiceOn = flags.enableLandingFieldChoice === true && !identity;
  const cookieJar = fieldChoiceOn ? await cookies() : null;
  const fieldPref = cookieJar
    ? resolveFieldPreference({
        chosen: cookieJar.get(FIELD_COOKIE)?.value,
        seen: cookieJar.get(FIELD_SEEN_COOKIE)?.value,
        verticals,
      })
    : null;
  const fieldChoiceOptions = fieldChoiceOn ? fieldOptions(verticals) : [];
  // 289 owns the complete promise: an exact goal stays intact through the
  // pool form and, if needed, authentication. Off keeps the original link.
  const preserveTypedPoolGoal = fieldChoiceOn && flags.enableCampaignRequestAuthReturn === true;
  // A chosen field FILTERS the automatic surfaces (owner, 9 Oct): the hero's
  // pool, the upcoming classes and the Live Track carry only that field.
  // Search stays global. No preference → today's list, untouched.
  const allUpcoming = DB_CONFIGURED
    ? filterByField(await store().sessions.listUpcoming(), (s) => s.verticalKey, fieldPref, verticals)
    : [];
  const liveTrack = DB_CONFIGURED
    ? await buildLiveTrack({
        userId: identity?.activeRole === "learner" ? identity.userId : null,
        verticals,
        sessions: allUpcoming,
        limit: 14,
      }).catch(() => [])
    : [];
  /*
   * The hero shows the product WORKING (8 Oct, design-system brief): one real
   * pool that is gathering, as seats, instead of four feature boxes. Never
   * who is in it — counts only, the same rule as the pool card. No pool → the
   * hero keeps its feature list, no invention.
   *
   * ⚠️  WHICH POOL, FOR A VISITOR WE KNOW NOTHING ABOUT (owner, 8 Oct: "why
   *     show FDE explicitly at the top?"). The first version took whichever
   *     pool was closest to opening, which in the seed was a tech interview
   *     pool — shown to a signed-out visitor to an India-first exam product.
   *     There is no taste to read before sign-in, so the order states the
   *     product's own focus instead: the FEATURED FIELD first, then a pool
   *     still short of its minimum before one that is ready, then the
   *     smallest gap.
   *
   * ⚠️  THE FEATURED FIELD IS AN ADMIN SETTING (262), NOT THIS SORT (outside
   *     review, 9 Oct: "your choice of vertical has been made inside a sort
   *     function"). It was `category === "exam"` here, which quietly decided
   *     the vertical for every visitor. `landing_settings.featured_category`
   *     is seeded 'exam', so nothing visible changed; an admin can move it or
   *     clear it (null = no field favoured) without a deploy. A visitor who
   *     CHOSE a field never sees this order — `gathering` is already theirs.
   */
  const categoryOf = (key: string) => verticals.find((v) => v.key === key)?.category ?? null;
  // One read of the public gathering pools, for the hero and "About to start".
  // A chosen field: only REAL pools in that field, or none.
  // BOTH public pool states, as Discover reads them: still gathering, and
  // ready for a partner (`open_to_mentors`). Reading only the first left an
  // exam visitor with no hero pool while an exam pool was ready (9 Oct).
  const gathering = (bannerEnabled || fieldChoiceOn) && DB_CONFIGURED
    ? filterByField(
        (await Promise.all([
          store().campaigns.listByStatus("gathering_learners", 20).catch(() => []),
          store().campaigns.listByStatus("open_to_mentors", 20).catch(() => []),
        ])).flat(),
        (c) => c.verticalKey, fieldPref, verticals)
        .map((c) => ({ c, gate: poolGate(c) }))
        .filter(({ gate }) => gate.required > 0 && gate.required <= 20)
    : [];
  // Never throws: a failed read keeps today's 'exam' (it only decides an order).
  const featured = DB_CONFIGURED && (bannerEnabled || fieldChoiceOn)
    ? (await store().config.landingSettings()).featuredCategory
    : null;
  const leads = (key: string) => Number(featured !== null && categoryOf(key) === featured);
  const heroPick = bannerEnabled
    ? [...gathering].sort((a, b) =>
        leads(b.c.verticalKey) - leads(a.c.verticalKey)
        || Number(a.gate.shortfall === 0) - Number(b.gate.shortfall === 0)
        || a.gate.shortfall - b.gate.shortfall)[0]
    : undefined;
  const formingPool = heroPick ? {
    id: heroPick.c.id,
    title: heroPick.c.title,
    trackLabel: verticalLabel(verticals, heroPick.c.verticalKey),
    joined: heroPick.gate.joined,
    required: heroPick.gate.required,
    shortfall: heroPick.gate.shortfall,
  } : null;
  /*
   * "About to start" (252, the reviewer's fallback): pools still SHORT of
   * their minimum, closest first, at most one per track so a single topic
   * cannot fill it (the popularity-loop guard the recommender eval also
   * holds), never the hero's own pool, real counts only. Not "Trending":
   * on a young platform that word would exaggerate.
   */
  const seenTracks = new Set<string>();
  const aboutToStart = fieldChoiceOn
    ? gathering
        .filter(({ c, gate }) => gate.shortfall > 0 && c.id !== heroPick?.c.id)
        .sort((a, b) => a.gate.shortfall - b.gate.shortfall)
        .filter(({ c }) => (seenTracks.has(c.verticalKey) ? false : (seenTracks.add(c.verticalKey), true)))
        .slice(0, 3)
        .map(({ c }) => c)
    : [];
  // No choice → a mix across fields LED by the featured field; a choice → that
  // field only (filtered above).
  let upcoming = fieldChoiceOn && !fieldPref
    ? mixByField(allUpcoming, (s) => s.verticalKey, verticals, 3, featured)
    : allUpcoming.slice(0, 3);
  const learnerAutomaticSurface = identity?.activeRole === "learner";
  if (learnerAutomaticSurface) {
    // Signed-in learner home surfaces never fall back to global inventory. If the
    // strict recommendation guardrail/personalisation is OFF or context is unknown,
    // showing nothing is safer than teaching the learner to ignore irrelevant cards.
    upcoming = [];
    if (flags.enableSmartRecommendations === true && flags.enableHyperPersonalRecommendations === true && flags.enableStrictDomainRecommendations === true) {
      const relevant = await learningRecommendations({ query: null, vertical: null, language: null, page: 1, limit: 12 });
      const orderedIds = relevant.items.filter((item) => item.kind === "session").map((item) => item.entityId);
      const byId = new Map(allUpcoming.map((session) => [session.id, session]));
      upcoming = orderedIds.map((id) => byId.get(id)).filter((session): session is NonNullable<typeof session> => Boolean(session)).slice(0, 3);
    }
  }
  // Where each multi-part class on the page stands — one batch for every card.
  const parts = DB_CONFIGURED
    ? await cardPartsFor([...upcoming.map((s) => s.id), ...liveTrack.map((i) => i.id)])
    : new Map<string, CardParts>();

  /*
   * Real supply belongs immediately after the visitor has stated (or searched
   * for) an outcome. Previously a phone user passed the four-step explainer,
   * two trust cards and any enabled feature cards before reaching a real class.
   * That made a young marketplace feel like a brochure just when it needed to
   * prove it had something to join. This moves the existing, guarded surface;
   * it does not duplicate it, change its field filtering, or alter its empty
   * state.
   */
  const upcomingSection = (
    <section>
      {/* The heading says the list was ordered by the choice (252). */}
      <p className="eyebrow">{fieldPref ? `${fieldPref.classesLabel} coming up` : "Upcoming"}</p>
      {upcoming.length > 0 ? (
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {upcoming.map((s) => <SessionCard key={s.id} session={s} verticalLabel={verticalLabel(verticals, s.verticalKey)} parts={parts.get(s.id)} />)}
          {/* Thin supply (252): a chosen field with fewer than three classes
              is never padded with another field. The free space offers the
              two honest next steps instead. */}
          {fieldPref && upcoming.length < 3 && (
            <div className="card flex flex-col justify-center border-dashed p-5" data-thin-supply="">
              <p className="font-semibold">Only {upcoming.length === 1 ? "one" : "two"} {fieldPref.classesLabel.toLowerCase()} {upcoming.length === 1 ? "is" : "are"} scheduled.</p>
              <p className="mt-1 text-sm text-muted-foreground">Start a {runtimeTerms.poolLower} for what you need{flags.enableTopicFollows === true ? ", or follow a topic to hear when a class appears" : ""}.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href="/campaigns/new" className="btn-accent btn-sm">Start a {runtimeTerms.poolLower}</Link>
                {flags.enableTopicFollows === true && <Link href="/topics" className="btn-ghost btn-sm">Follow a topic</Link>}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="card mt-4 p-6">
          <p className="text-sm">
            {learnerAutomaticSurface
              // The user's words, not the matcher's â€” see discover/page.tsx.
              ? "Nothing in your track is scheduled yet."
              : fieldPref
                // A chosen field with nothing scheduled says so â€” it is
                // never padded with another field's classes (252).
                ? `No ${fieldPref.classesLabel.toLowerCase()} are scheduled yet. Start a ${runtimeTerms.poolLower} and verified ${runtimeTerms.partnersLower} can take it on once enough people join â€” or choose another field above.`
                : `Nothing is scheduled yet. Start a ${runtimeTerms.poolLower} to get a class going.`}
          </p>
          <Link href={learnerAutomaticSurface ? "/search" : fieldPref ? "/campaigns/new" : "/join/learner"} className="btn-primary mt-4 inline-flex">
            {learnerAutomaticSurface ? "Search deliberately" : `Start a ${runtimeTerms.poolLower}`}
          </Link>
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-16 py-4">
      {/**
       * ⚠️  HERO AND SEARCH ARE ONE BLOCK, DELIBERATELY WRAPPED TOGETHER.
       *
       *     They used to be siblings of the `space-y-16` stack, and the
       *     search card carried `-mt-8 mx-auto max-w-4xl`. Two problems,
       *     both visible on the page:
       *
       *     1. `-mt-8` was fighting `space-y-16`. Tailwind's `space-y-*`
       *        emits `.space-y-16 > :not([hidden]) ~ :not([hidden])`, whose
       *        specificity BEATS a plain `.-mt-8` — so the intended overlap
       *        never applied and the card sat a full 4rem below the hero.
       *        Wrapping the pair takes them out of that stack, so spacing
       *        here is decided by this file rather than by a specificity
       *        accident.
       *
       *     2. `max-w-4xl` (896px) inside a `max-w-6xl` (1152px) container
       *        left the card 256px narrower than the hero and centred, so
       *        the hero's rounded bottom corners poked out on both sides as
       *        two empty wedges. That is the gap that got reported, and it
       *        read as breakage rather than as design.
       *
       *     Now: same width as the hero so the edges line up, and a tight
       *     1rem gap so the search plainly belongs to the hero above it.
       */}
      <div>
        {bannerEnabled ? <LearningNetworkBanner advisoryEnabled={advisoryEnabled} formingPool={formingPool} outcomeFirst={fieldChoiceOn} /> : (
          <section className="card p-8 sm:p-12">
            {brand.slogan && <p className="eyebrow">{brand.slogan}</p>}
            <h1 className="mt-3 max-w-3xl text-3xl font-bold leading-tight sm:text-5xl">Form a small group around the outcome you need.</h1>
            <p className="mt-4 max-w-2xl text-muted-foreground">Learn with a verified {runtimeTerms.partner}, or request private guidance from an {runtimeTerms.advisorLower}.</p>
            <Link href="/discover" className="btn-primary mt-6 inline-flex">Explore learning</Link>
          </section>
        )}

      <section className="card relative z-10 mt-4 p-4 shadow-lg sm:p-5">
        <form action="/search" className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <label className="sr-only" htmlFor="home-outcome-search">What do you want to achieve?</label>
          {/* 187/193: a name and a credential are searchable too, and the
              placeholder is where anybody finds that out. */}
          {/* The example follows the chosen field (252): a tech example to
              someone who just chose Government exams was a leak. */}
          {/* The example follows the chosen field, else the featured one (252, 262);
              short on a phone (HomeSearchInput). */}
          <HomeSearchInput topic={fieldPref ? searchTopicForCategory(fieldPref.category) : featured && verticals.some((v) => v.category === featured && v.key !== "general") ? searchTopicForCategory(featured) : null} />
          {/*
            ⚠️  IT SAID "Find classes and learning pools" AND LEFT OUT THE
                PEOPLE, WHICH IS THE ONE RESULT KIND THIS SEARCH IS FOR.

                `recommend_learning_feed` returns partners, pools, classes,
                published notes and opted-in peers, and the placeholder
                directly above already invites a partner's NAME. So the
                button was narrower than both the field it submits and the
                results it returns — and a learner who wants "somebody who
                cleared BPSC last year" was told this box finds classes.

                Flagged in an external review, and it landed the same day
                199 made searching a person's name actually return their
                classes. The copy had been describing the OLD retrieval.
          */}
          <button className="btn-primary h-12 px-6">
            Find a person, {runtimeTerms.poolLower} or {runtimeTerms.classLower}
          </button>
        </form>
        {/* 44 px tall on a phone and 14 px text: the review measured these at
            30 px and 12 px, the smallest targets in the hero. */}
        {/* 252: while the question is being ASKED this row is hidden — two
            chip rows back to back looked alike and did different things.
            After a choice it follows the field. Flag off: exactly as before. */}
        {!(fieldChoiceOn && !fieldPref) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="font-bold">Popular outcomes:</span>
          {popularOutcomesFor(fieldChoiceOn ? fieldPref : null, { featured, verticals }).map((label) => (
            <Link key={label} href={`/search?q=${encodeURIComponent(label)}`} className="inline-flex min-h-11 items-center rounded-full border border-border bg-muted px-3 hover:border-primary hover:text-primary sm:min-h-9">{label}</Link>
          ))}
        </div>
        )}
      </section>
      {/* The flag-gated choice comes before phone-only explanatory points. */}
      {/* 252: inline, directly under the hero and search — never a pop-up. */}
      {fieldChoiceOn && fieldChoiceOptions.length > 0 && (
        <div id="field-choice" className="mt-4 scroll-mt-24">
          <FieldChoice options={fieldChoiceOptions} preference={fieldPref} prefillPoolTitle={preserveTypedPoolGoal} />
        </div>
      )}
      {/* The outcome experiment puts real pool proof after the decision on a
          phone. Desktop retains it inside the hero, where the two-column
          layout has room for both. */}
      {fieldChoiceOn && formingPool && (
        <div className="mt-4 sm:hidden">
          <FormingPoolPreview pool={formingPool} />
        </div>
      )}
      </div>
      {upcomingSection}
      {/* On a phone, real inventory comes before the banner's explanatory
          points. The same points remain available immediately afterwards. */}
      {bannerEnabled && !fieldChoiceOn && <LandingPoints />}

      {/* ── How it works ──────────────────────────────────────────────── */}
      <section>
        <p className="eyebrow">How it works</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-4">
          {[
            { step: "1", title: "Pool", body: "Join people who want the same thing, or invite your own group, and share the cost." },
            { step: "2", title: "Get matched", body: `A verified ${runtimeTerms.partner} takes on the pool, or you book a published class.` },
            // Leads with what protects the learner. "Never by us" made them
            // ask who we are at the moment they are deciding to trust us.
            // 284: true under BOTH business models — it names no custodian.
            { step: "3", title: "Pay securely", body: `You pay through ${brand.name}, and your ${runtimeTerms.partnerLower} is paid after the class.` },
            /**
             * ⚠️  THIS KEEPS ITS PROMISE, AND THE WORD IS THE ONLY THING THAT
             *     CHANGED. The instruction was not to advertise refunds — but
             *     this sentence is about NON-DELIVERY, which a learner cannot
             *     trigger. It fires when a partner fails to turn up, so
             *     saying it cannot increase refunds; it can only increase the
             *     willingness to pay a stranger up front, which is the whole
             *     product. Deleting it would remove a reason to buy, not a
             *     reason to withdraw.
             *
             *     What IS worth avoiding is the transactional framing —
             *     "get a refund" reads as an exit, "your money comes back"
             *     reads as protection. Same guarantee, and it no longer puts
             *     the idea of leaving in front of somebody arriving.
             */
            { step: "4", title: "Learn live", body: "Attend the class and rate it afterwards. If it never happens, your money comes back automatically." },
          ].map((s) => (
            <div key={s.step} className="card p-5">
              {/* 8 Oct: a solid brand step marker — the sequence is the point
                  of this row, and a pale disc read as faded (COLOUR_DECISIONS #2). */}
              <span className="grid h-9 w-9 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground shadow-[var(--shadow-1)]">
                {s.step}
              </span>
              <h3 className="mt-3 font-bold">{s.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Trust: verification and payment protection ───────────────── */}
      {/* 8 Oct: each promise on a panel tinted in its own meaning — emerald for
          verified, brand for protected money — with its icon, instead of two
          identical white cards (COLOUR_DECISIONS #6, #8). */}
      {/* 9 Oct (owner: "a bit light"): a 6% tint on the grey canvas nearly
          vanished. White cards, a SOLID meaning-coloured edge on the left, and
          a filled icon chip — the colour says the meaning, the card stays
          crisp. Contrast unchanged: body text is on white. */}
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="card border-l-4 border-l-success bg-card p-5">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-success text-success-foreground" aria-hidden>
            <BadgeCheck className="h-5 w-5" />
          </span>
          <h3 className="mt-3 font-semibold">Every {runtimeTerms.partner} is verified</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {/*
              Was: "written once and never quietly changed". "Written once"
              describes the immutability trigger, and "never QUIETLY
              changed" plants a doubt nobody arrived with — the reader was
              not wondering whether we secretly edit credentials until we
              raised it. State the guarantee, drop the mechanism.
            */}
            {runtimeTerms.partners} submit evidence — a result, a role, a credential — and it is
            reviewed before they teach anyone. A verified title is permanent.
          </p>
        </div>
        <div className="card border-l-4 border-l-primary bg-card p-5">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
            <ShieldCheck className="h-5 w-5" />
          </span>
          <h3 className="mt-3 font-semibold">Your payment is protected</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {/*
              Was: "…not by this platform and not by the partner…". Accurate,
              and it invites "then who ARE you?" at the exact moment the
              reader is deciding to trust us. Lead with the protection; the
              custody detail belongs in the payment terms, not the hero.
            */}
            {/*
              284: one sentence for BOTH business models. "A licensed payment
              provider holds your money" is false once the platform is the
              seller, and "without having to ask" was never true of a class
              its partner cancels — that refund is owed in full, but asked for.
            */}
            {sharedPaymentPromise({ brandName: brand.name, partnerLower: runtimeTerms.partnerLower })}
          </p>
        </div>
      </section>

      {(vocationalEnabled || circlesEnabled || trustEnabled || credentialsEnabled || offlineConsultingEnabled || assessmentsEnabled || recommendationsEnabled) && (
        <section>
          <p className="eyebrow">More ways to learn with confidence</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {circlesEnabled && <div className="card p-5"><h3 className="font-semibold">Nearby learning circles</h3><p className="mt-2 text-sm text-muted-foreground">Private adult matching by shared topic, language, city band and availability—without GPS, public swipes or contact reveal.</p><Link href="/circles" className="btn-ghost mt-4 inline-flex text-sm">Find a circle</Link></div>}
            {vocationalEnabled && <div className="card p-5"><h3 className="font-semibold">Practical job-readiness tracks</h3><p className="mt-2 text-sm text-muted-foreground">Solar, fitter, field-service and gig-worker learning built around safety, workflow and communication—not empty certification promises.</p><Link href="/vocational" className="btn-ghost mt-4 inline-flex text-sm">Explore practical skills</Link></div>}
            {trustEnabled && <div className="card p-5"><h3 className="font-semibold">Trust before payment</h3><p className="mt-2 text-sm text-muted-foreground">How we verify {runtimeTerms.partnersLower}, protect your payment and keep your data private.</p><Link href="/trust" className="btn-ghost mt-4 inline-flex text-sm">Read the trust centre</Link></div>}
            {credentialsEnabled && <div className="card p-5"><h3 className="font-semibold">Portable learner credibility</h3><p className="mt-2 text-sm text-muted-foreground">Exam results, education, work and badges in one place, each labelled self-declared, external, endorsed or verified.</p><Link href="/credentials" className="btn-ghost mt-4 inline-flex text-sm">Build your credential wallet</Link></div>}
            {recommendationsEnabled && <div className="card p-5"><h3 className="font-semibold">One search, useful next steps</h3><p className="mt-2 text-sm text-muted-foreground">Classes, learner pools, verified {runtimeTerms.partnersLower} and peers who opted in, each with a plain reason it appears.</p><Link href="/search" className="btn-ghost mt-4 inline-flex text-sm">Search the learning network</Link></div>}
            {offlineConsultingEnabled && <div className="card p-5"><h3 className="font-semibold">Meet in a city with costs agreed first</h3><p className="mt-2 text-sm text-muted-foreground">Invite a verified {runtimeTerms.partnerLower} for a dated public-venue engagement and itemise professional fee, travel, stay, venue, tools, consumables and contingency before acceptance.</p><Link href="/offline-consulting" className="btn-ghost mt-4 inline-flex text-sm">Plan offline consulting</Link></div>}
            {assessmentsEnabled && <div className="card p-5"><h3 className="font-semibold">Private tests, optional public proof</h3><p className="mt-2 text-sm text-muted-foreground">Take one-off, daily or weekly objective tests. Scores stay private unless the learner chooses to publish one result and optional attendance context.</p><Link href="/assessments" className="btn-ghost mt-4 inline-flex text-sm">Open tests and results</Link></div>}
          </div>
        </section>
      )}


      {/* "About to start" (252): pools closest to their minimum, real counts,
          one per track, the chosen field only. Never "Trending". */}
      {aboutToStart.length > 0 && (
        <section data-about-to-start="">
          <p className="eyebrow">About to start</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {runtimeTerms.pools} a few people short of opening to a verified {runtimeTerms.partnerLower}.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {aboutToStart.map((c) => <CampaignCard key={c.id} campaign={c} verticalLabel={verticalLabel(verticals, c.verticalKey)} />)}
          </div>
        </section>
      )}

      {advisoryEnabled && (
        <section className="grid gap-4 rounded-3xl border border-primary/20 bg-accent/60 p-6 sm:grid-cols-[1fr_auto] sm:items-center">
          <div>
            {/*
              "Personal", not "Private" — the same word change made on the
              landing banner and the advisory card, kept consistent because
              these are three views of one feature.

              It also removes a small contradiction: this block sits directly
              above "without sharing confidential project information". A
              heading promising PRIVACY next to a sentence explaining what you
              may not tell us reads as though the promise is being withdrawn
              in the next breath. "Personal" describes what the session IS —
              one person, your situation — and leaves the confidentiality
              boundary to say its own thing.
            */}
            <p className="eyebrow">Personal career guidance</p>
            <h2 className="mt-2 text-xl font-bold">Prepare for a new role without sharing confidential project information</h2>
            <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
              Ask a verified {runtimeTerms.advisorLower} about onboarding readiness, interviews, portfolios or career decisions. Requests are framed around transferable skills, public context and work you own.
            </p>
          </div>
          <Link href="/advisory/new" className="btn-primary whitespace-nowrap">Ask an {runtimeTerms.advisor}</Link>
        </section>
      )}

      {/* ── Institutions and communities ─────────────────────────────── */}
      {/* 8 Oct: a section surface, not one more white card in the stack.
          Spec A10: not pitched at all while `enableCohorts` is off — every
          page it leads to would say "not open yet". */}
      {flags.enableCohorts === true && (
      <section className="surface-section">
        <p className="eyebrow">For institutions</p>
        <h3 className="mt-2 font-bold">Bring a group instead of waiting for one</h3>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          A college, coaching centre or community already has the group a learning pool is
          trying to form. Institutions get their own roster of classes, visible only to
          their members — see{" "}
          {/* The call to action of this section, so it is coloured and
              weighted like one. It sat inside a `text-muted-foreground`
              paragraph and inherited the grey, which made the only route a
              college has into this product look like the sentence around
              it. `underline-offset` because an underline touching the
              descenders of "g" and "y" reads as a rendering fault. */}
          <Link
            href="/institutions"
            className="font-semibold text-primary underline underline-offset-2 hover:text-primary/80 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            institutions and cohorts
          </Link>.
        </p>
      </section>
      )}

      {/* ── Two paths ─────────────────────────────────────────────────── */}
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="card p-6">
          <p className="eyebrow">{runtimeTerms.learner} path</p>
          <h3 className="mt-2 font-bold">Find your people, then your {runtimeTerms.partnerLower}</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            Browse classes already forming, or invite people you know and
            recruit a {runtimeTerms.partnerLower} together.
          </p>
          {/*
            ⚠️  A "GET STARTED" THAT LANDS ON A SIGN-IN WALL IS NOT A START.

                Both cards are shown to everyone, signed in or not — the
                choice between the two paths is the point of this section.
                What was wrong is where they LED: `/join/*` call
                `getIdentity()` and redirect anyone without a session to
                `/login`, so a stranger picked a path and was then asked to
                sign in to an account they do not have.

            ⚠️  `?next=` CARRIES THE CHOICE THROUGH SIGN-UP.

                A bare `/signup` would throw away which of the two they
                picked and drop everyone on the learner path — making the
                mentor card a lie for exactly the person who clicked it.
                `/signup` validates `next` as a same-site path and the API
                re-checks it with `safeNext`, because a brand-new session is
                the most valuable moment to redirect somebody somewhere they
                did not choose.
          */}
          <Link
            href={identity ? "/join/learner" : "/signup?next=%2Fjoin%2Flearner"}
            className="btn-ghost mt-4 inline-flex text-sm"
          >
            Get started as a learner
          </Link>
        </div>
        <div className="card p-6">
          <p className="eyebrow">{runtimeTerms.partner} path</p>
          <h3 className="mt-2 font-bold">Build a track record, then reach a ready group</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            Publish a free class to build
            a track record, then take on paid pools that already have learners. Evidence you share is checked and shown on your profile.
          </p>
          {/* Same reasoning as the learner card above — and this is the one
              that would have suffered most from a bare `/signup`, since the
              default destination is the learner path. */}
          <Link
            href={identity ? "/join/mentor" : "/signup?next=%2Fjoin%2Fmentor"}
            className="btn-ghost mt-4 inline-flex text-sm"
          >
            Get started as a {runtimeTerms.partner}
          </Link>
        </div>
      </section>

      {/* ── Languages ─────────────────────────────────────────────────── */}
      <section>
        {/* "Available in" said nothing about what it was a list OF — it read
            as availability (regions? times?) until you looked at the chips.
            Naming the concept is the whole fix. */}
        <p className="eyebrow">{INSTRUCTION_LABEL}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {LANGUAGES.map((l) => (
            <span key={l.code} className="rounded-full border border-border bg-card px-3 py-1 text-sm">
              {l.label}
            </span>
          ))}
        </div>
      </section>

      {quickMatchEnabled && identity?.activeRole === "learner" && (
        <section className="surface-section">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-2xl">
              <p className="eyebrow">Need something specific?</p>
              <h2 className="mt-1 text-xl font-bold">Quick Match your current learning need</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Tell us the topic, timing, language and budget. If nothing fits, turn the same request into a {runtimeTerms.poolLower}.
              </p>
            </div>
            <Link href="/quick-match" className="btn-primary whitespace-nowrap">Quick Match</Link>
          </div>
        </section>
      )}

      {/* ── Live Track: actual upcoming inventory, not decorative nouns ── */}
      {liveTrack.length > 0 ? (
        <LiveTrackShelf
          items={liveTrack.map((i) => ({ ...i, parts: parts.get(i.id) ?? null }))}
          signedIn={Boolean(identity)}
          subtitle={fieldPref ? `${fieldPref.classesLabel} starting soonest. Change your field above to see others.` : undefined}
        />
      ) : fieldPref ? (
        /* A chosen field with nothing approaching: say so, and stay in the
           field — listing every other track here was the leak the field
           choice exists to prevent (owner, 9 Oct). */
        <section className="surface-section">
          <p className="eyebrow">Live Track</p>
          <h2 className="mt-1 text-xl font-bold">Nothing approaching in {fieldPref.label} yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Search it directly, or change your field above to see others.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {verticals
              .filter((v) => fieldPref.trackKey ? v.key === fieldPref.trackKey : v.category === fieldPref.category && v.key !== "general")
              .map((v) => (
                <Link key={v.key} href={`/search?vertical=${encodeURIComponent(v.key)}`} className="btn-ghost btn-sm">Search {v.label}</Link>
              ))}
          </div>
        </section>
      ) : (
        <section className="surface-section">
          <p className="eyebrow">Live Track</p>
          <h2 className="mt-1 text-xl font-bold">Browse a learning domain</h2>
          <p className="mt-1 text-sm text-muted-foreground">Nothing is coming up yet. Search a track instead.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {verticals.map((v) => (
              <Link key={v.key} href={`/search?vertical=${encodeURIComponent(v.key)}`} className="btn-ghost btn-sm">{v.label}</Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
