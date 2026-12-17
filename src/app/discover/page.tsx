import Link from "next/link";
import { credentialForTrack } from "@/lib/mentors/credentialForTrack";
import CampaignCard from "@/components/sessions/CampaignCard";
import SessionCard from "@/components/sessions/SessionCard";
import SeriesCard from "@/components/sessions/SeriesCard";
import BecomeMentorCard from "@/components/identity/BecomeMentorCard";
import FirstRunRoleChoice from "@/components/identity/FirstRunRoleChoice";
import EmptyDiscovery from "@/components/discovery/EmptyDiscovery";
import { freeTextQuery } from "@/lib/api/freeText";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { DB_CONFIGURED, store } from "@/lib/db";
import { groupBySeries, type DiscoveryCard } from "@/lib/discovery/groupSeries";
import { learningRecommendations } from "@/lib/recommendations/service";
import { resolvePersonalization } from "@/lib/recommendations/personalization";
import { fellBackToClassic } from "@/lib/recommendations/personalized";
import { SECTION_HEADING, SECTION_NOTE } from "@/lib/recommendations/sections";
import PersonalizationPrompt from "@/components/recommendations/PersonalizationPrompt";
import LiveTrackShelf from "@/components/discovery/LiveTrackShelf";
import { buildLiveTrack } from "@/lib/discovery/liveTrack";
import { cardPartsFor } from "@/lib/sessions/cardPartsFor";
import DiscoverFilter from "./DiscoverFilter";
import { cookies } from "next/headers";
import FieldShowingBar from "@/components/landing/FieldShowingBar";
import { FIELD_COOKIE, FIELD_SEEN_COOKIE, filterByField, resolveFieldPreference } from "@/lib/landing/fieldChoice";

import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
export const dynamic = "force-dynamic";

/**
 * Unified discovery (F17): mentor-created sessions and learner-created
 * demand campaigns in ONE feed, each labelled with its origin and state.
 *
 * Actionable first — a session you can join today outranks a pool still
 * gathering, because "which of these can I start now" is the question a
 * learner is actually asking.
 */
export default async function Discover({
  searchParams,
}: {
  searchParams: Promise<{ origin?: string; q?: string }>;
}) {
  const runtimeTerms = await getRuntimeTerms();
  const { origin, q } = await searchParams;
  const config = await getConfig();
  const identity = DB_CONFIGURED ? await getIdentity() : null;
  const canRequestMentor = config.flags["enableMentorRoleSelfRequest"] === true;
  // The other answer to "nothing here for you": be told when it appears.
  const topicFollowsEnabled = config.flags["enableTopicFollows"] === true;

  const data = store();

  /**
   * ⚠️  IS THIS A BRAND-NEW ACCOUNT? ASKED CHEAPLY, AND ONLY WHEN IT COULD
   *     MATTER.
   *
   *     `FirstRunRoleChoice` is the "here to learn or here to teach?" prompt.
   *     It is pointless for somebody who is already an active
   *     {partner} — they have answered — and it should not cost an extra
   *     read for them either, so the condition short-circuits BEFORE the
   *     query.
   *
   *     `educationStage` is the signal because `/api/register/learner` sets
   *     it during onboarding, so null means nobody has completed the join
   *     form. `LearnerProfile` does not expose `onboarding_completed_at`,
   *     which would otherwise be the more direct answer — using what the
   *     type actually carries beats widening a domain type for a banner.
   *
   *     One primary-key read, and only for a signed-in non-partner.
   */
  const alreadyPartner = identity?.activeRoles.includes("mentor") === true;
  const learnerProfile = identity && !alreadyPartner
    ? await data.identity.getLearnerProfile(identity.userId).catch(() => null)
    : null;
  const looksBrandNew = Boolean(identity) && !alreadyPartner && !learnerProfile?.educationStage;
  /*
   * ⚠️  THE LANDING'S FIELD CHOICE CARRIES HERE (9 Oct review: "extend the
   *     filter to Discover"). Same flag, same audience (signed out only), same
   *     cookies, same pure functions — so the two pages cannot disagree about
   *     what a visitor chose. A typed filter (`?q=`) is an explicit request and
   *     wins, exactly as Search stays global. Flag off → `fieldPref` is null
   *     and every list below is the same array it always was.
   */
  const fieldChoiceOn = config.flags.enableLandingFieldChoice === true && !identity;
  const cookieJar = fieldChoiceOn && freeTextQuery(q).length === 0 ? await cookies() : null;
  const fieldPref = cookieJar
    ? resolveFieldPreference({
        chosen: cookieJar.get(FIELD_COOKIE)?.value,
        seen: cookieJar.get(FIELD_SEEN_COOKIE)?.value,
        verticals: config.verticals,
      })
    : null;
  const byField = <T,>(items: T[], keyOf: (item: T) => string) => filterByField(items, keyOf, fieldPref, config.verticals);

  const [allSessions, allGathering, allOpenToMentors] = await Promise.all([
    data.sessions.listUpcoming(),
    data.campaigns.listByStatus("gathering_learners"),
    data.campaigns.listByStatus("open_to_mentors"),
  ]);
  const sessions = byField(allSessions, (s) => s.verticalKey);
  const gathering = byField(allGathering, (c) => c.verticalKey);
  const openToMentors = byField(allOpenToMentors, (c) => c.verticalKey);
  const liveTrack = byField(
    await buildLiveTrack({
      userId: identity?.activeRole === "learner" ? identity.userId : null,
      verticals: config.verticals,
      sessions,
      limit: 14,
    }).catch(() => []),
    (item) => item.verticalKey,
  );
  // Who teaches each class, for the cards: the verified title is the main
  // reason to trust one. Same public projection Live Track ranks with (it
  // reuses get_public_mentor, so a suspended or unverified partner is simply
  // absent) — one batched read, and a failure costs the line, not the page.
  const partners = new Map(
    (await data.mentors.liveTrackSignals(sessions.map((s) => s.mentorId)).catch(() => []))
      // `userId` too, so the lettermark is hashed from the PERSON, not the
      // name: without it a card and the class page gave one partner two
      // colours (seen in the 8 Oct screenshots).
      .map((p) => [p.userId, { name: p.fullName, verifiedTitle: p.verifiedTitle, userId: p.userId }] as const),
  );
  // The credential for EACH CLASS'S track, sealed only when it matches — the
  // class page's rule (`credentialForTrack`), so a card can no longer show a
  // BPSC seal on a Bank PO class (outside review, cvt #2).
  const credsByPartner = await data.mentors.credentialsFor([...partners.keys()]).catch(() => new Map<string, { domain: string; verifiedTitle: string }[]>());
  const cardPartner = (s: { mentorId: string; verticalKey: string }) => {
    const base = partners.get(s.mentorId);
    if (!base) return undefined;
    const c = credentialForTrack({ verifiedTitle: base.verifiedTitle, credentials: credsByPartner.get(s.mentorId) ?? [] }, s.verticalKey);
    return { name: base.name, userId: base.userId, verifiedTitle: c.label, sealed: c.sealed };
  };
  // Where each multi-part class stands. One table read finds the classes that
  // have parts; only those cost a timetable read.
  const parts = await cardPartsFor(sessions.map((s) => s.id));

  // This page filters IN MEMORY and never sends `q` to Postgres, so this is
  // consistency with /search rather than a fix: the same typed string should
  // match the same things on both, and an invisible control character that
  // silently changes the result on one surface only is the kind of
  // difference nobody can debug from the outside.
  const needle = freeTextQuery(q).toLowerCase();
  const matches = (title: string, vertical: string) =>
    needle.length === 0 ||
    title.toLowerCase().includes(needle) ||
    vertical.toLowerCase().includes(needle);

  /*
   * ⚠️  `null` MEANS "DO NOT FILTER". AN EMPTY SET MEANS "SHOW NOTHING",
   *     AND THE TWO WERE BEING CONFLATED — SO SIGNING IN EMPTIED THE SHOP.
   *
   *     The old code set both to `new Set()` as soon as a learner browsed
   *     without a search term, and only populated them if all three
   *     recommendation flags were on. `enableHyperPersonalRecommendations`
   *     and `enableStrictDomainRecommendations` both default OFF, so the
   *     allow-lists stayed empty and every card was filtered out.
   *
   *     Measured on real Postgres: **signed out, 8 classes and 2 pools;
   *     the same page signed in as a learner, 0 and 0** — and adding any
   *     `?q=` brought them back, because a non-empty needle skipped the
   *     branch entirely. A stranger saw the whole shopfront and the
   *     signed-in learner saw an empty one.
   *
   *     Failing closed is right for flags, safety and payments (rule 7).
   *     A SHOPFRONT is not one of those: with the personalisation feature
   *     off, browsing must fall back to the plain browse, not to nothing.
   *     So the flag check now gates whether the allow-list is BUILT AT ALL
   *     rather than whether it gets filled after the fact.
   *
   *     Note the remaining case is deliberate: with all three flags ON and
   *     a learner whose focus domain resolves to nothing, `listStrict`
   *     legitimately returns no rows and the strict in-domain browse is
   *     genuinely empty. That is 098/099's decision, not this bug.
   */
  let allowedSessionIds: Set<string> | null = null;
  let allowedCampaignIds: Set<string> | null = null;
  // 249: other fields beyond the exploration cap — shown apart, labelled.
  const alsoSessionIds = new Set<string>();
  const alsoCampaignIds = new Set<string>();
  const strictBrowseAvailable =
    config.flags.enableSmartRecommendations === true &&
    config.flags.enableHyperPersonalRecommendations === true &&
    config.flags.enableStrictDomainRecommendations === true &&
    // 227: with the admin switch on, only a learner who opted in gets the
    // strict browse; everyone else gets the classic shopfront, not nothing.
    (await resolvePersonalization()).active;
  const strictLearnerBrowse =
    identity?.activeRole === "learner" && needle.length === 0 && strictBrowseAvailable;
  if (strictLearnerBrowse) {
    allowedSessionIds = new Set<string>();
    allowedCampaignIds = new Set<string>();
    const relevant = await learningRecommendations({ query: null, vertical: null, language: null, page: 1, limit: 30 });
    for (const item of relevant.items) {
      if (item.kind === "session") allowedSessionIds.add(item.entityId);
      if (item.kind === "campaign") allowedCampaignIds.add(item.entityId);
    }
    for (const item of relevant.sections?.alsoWorthALook ?? []) {
      if (item.kind === "session") alsoSessionIds.add(item.entityId);
      if (item.kind === "campaign") alsoCampaignIds.add(item.entityId);
    }
    // 227: a personalized call that failed served classic, and classic Discover is the plain browse.
    if (fellBackToClassic(relevant)) { allowedSessionIds = null; allowedCampaignIds = null; }
  }

  const visibleSessions = origin === "student_requested" ? [] : sessions.filter((s) =>
    matches(s.title, s.verticalKey) && (allowedSessionIds === null || allowedSessionIds.has(s.id))
  );
  const visibleCampaigns = origin === "mentor_created" ? [] : [...openToMentors, ...gathering].filter((c) =>
    matches(c.title, c.verticalKey) && (allowedCampaignIds === null || allowedCampaignIds.has(c.id))
  );
  const alsoSessions = allowedSessionIds === null || origin === "student_requested" ? [] :
    sessions.filter((s) => alsoSessionIds.has(s.id) && matches(s.title, s.verticalKey));
  const alsoCampaigns = allowedCampaignIds === null || origin === "mentor_created" ? [] :
    [...openToMentors, ...gathering].filter((c) => alsoCampaignIds.has(c.id) && matches(c.title, c.verticalKey));

  // I4, OFF by default: with the flag off every occurrence stays exactly
  // as it always was, one card each — collapsing only ever happens once
  // series creation itself is switched on.
  const seriesOn = config.flags["enableSeries"] === true;
  const cards: DiscoveryCard[] = seriesOn
    ? await groupBySeries(visibleSessions, (seriesId) => data.community.seriesSummary(seriesId))
    : visibleSessions.map((session) => ({ kind: "single", session }));

  /*
   * One query for the whole grid — see `myConfirmedSessionIds`. Signed-out
   * visitors skip it entirely rather than paying for a lookup that can
   * only come back empty.
   */
  const mySessionIds = identity
    ? await data.sessions.myConfirmedSessionIds(identity.userId)
    : new Set<string>();

  const total = visibleSessions.length + visibleCampaigns.length;
  // Read out by the filter when it changes. Occurrences, not cards: a
  // collapsed series is still that many classes.
  const resultSummary =
    `${visibleSessions.length} ${visibleSessions.length === 1 ? runtimeTerms.classLower : runtimeTerms.classesLower} and ` +
    `Showing ${visibleSessions.length} ${visibleSessions.length === 1 ? runtimeTerms.classLower : runtimeTerms.classesLower} and ` +
    `${visibleCampaigns.length} ${visibleCampaigns.length === 1 ? runtimeTerms.poolLower : runtimeTerms.poolsLower}`;

  // ⚠️  K1. "Nothing published at all" and "your filter excluded it" are
  //     different situations needing different copy. Telling a learner on a
  //     fresh deployment to try another search sends them hunting for
  //     something that does not exist.
  // Unfiltered by field: a field with nothing in it is not "nothing published".
  const anySupply = allSessions.length + allGathering.length + allOpenToMentors.length;
  const fieldEmpty = fieldPref !== null && total === 0 && anySupply > 0;
  const emptyReason = anySupply === 0 ? "no_supply" : "no_match";

  return (
    <div className="py-4">
      {/* Above the heading on purpose: a first-run question that appears
          below three shelves of content has not been asked. */}
      {looksBrandNew && <FirstRunRoleChoice />}

      <p className="eyebrow">Discover</p>
      <h1 className="page-title mt-2">{runtimeTerms.classes} and {runtimeTerms.poolsLower}</h1>
      {/*
        ⚠️  THE LINE BREAK ATE A SPACE AND SHIPPED "poolsstill".

            JSX strips the newline and indentation between `{expression}`
            and the text that follows it, so a wrap that looks harmless in
            the editor renders two words joined. Visible on every Discover
            screenshot and caught by none of 1404 tests, because no test
            reads this sentence. Keep the interpolations and the words they
            touch on ONE line, or put the space inside a `{" "}`.
      */}
      {/*
        Was three lines explaining that both kinds appear and that the label
        says which. The label already says which, so the sentence was
        narrating the screen rather than adding to it.
      */}
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {runtimeTerms.classes} to join, and {runtimeTerms.poolsLower} still gathering people.
      </p>

      {fieldPref && <FieldShowingBar preference={fieldPref} className="mb-5" />}

      {config.flags.enableHyperPersonalRecommendations === true && <PersonalizationPrompt className="mb-5" />}

      {/* Applies as you type — see DiscoverFilter. The server still reads
          only `?q=` and `?origin=`, exactly as the GET form sent them. */}
      {/*
        ⚠️  ONE PRIMARY CONTROL. The row used to hold three equal-weight
            things — a filter for this page, an origin filter, and a primary
            button to a different search — so the first question on a phone
            was which of three searches to use (7 Oct visual review). The
            filter is the primary control here, origin is its sub-filter, and
            the network search is a way OUT of this page, so it reads as one.
      */}
      <DiscoverFilter
        q={q ?? ""}
        origin={origin ?? ""}
        partnerCreatedLabel={`${runtimeTerms.partner} created`}
        learnerRequestedLabel={`${runtimeTerms.learner} requested`}
        resultSummary={resultSummary}
      />
      <p className="-mt-4 mb-6 text-sm text-muted-foreground">
        Not finding it here?{" "}
        <Link href="/search" className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline">
          Search the whole network
        </Link>
      </p>

      {liveTrack.length > 0 && (
        <div className="mb-7">
          {/* The page filter narrows the shelf too: one filter on this page. */}
          <LiveTrackShelf items={liveTrack.map((i) => ({ ...i, parts: parts.get(i.id) ?? null }))} signedIn={Boolean(identity)} compact filter={needle} />
        </div>
      )}

      {/*
        ⚠️  THIS SAT UNDER FOUR VISIBLE CLASS CARDS AND SAID "Nothing in
            your track yet."

            `total` counts the FILTERED CATALOGUE; `liveTrack` is the
            recommendation shelf above and is not in it. So a learner with
            recommendations but no filter matches was told three things at
            once — here are four classes, nothing is in your track, nothing
            matches those filters. Reported from the screenshot set, and
            two of the three were false.

            The notice now only appears when there is genuinely nothing on
            the page at all.
      */}
      {strictLearnerBrowse && total === 0 && liveTrack.length === 0 && (
        <div className="notice-info mb-6 text-sm">
          {/* ⚠️  SAY WHAT THE USER SEES, NOT HOW THE MATCHER WORKS. This used
              to explain "same-field, same-or-next-level" matching and that we
              "will not substitute unrelated inventory" — our vocabulary, our
              mechanism, and no use to anybody reading it. The behaviour is
              unchanged; only the narration is gone. */}
          Nothing in your track yet. <Link href="/search" className="font-bold underline">Search any topic</Link>.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/*
            The heading names WHICH list is empty. Without it, "Nothing
            matches" reads as a statement about the whole page — including
            the shelf of classes directly above it.
          */}
          {total === 0 && liveTrack.length > 0 && (
            <p className="eyebrow">Everything else on the platform</p>
          )}
          {fieldEmpty && fieldPref && (
            <div className="card p-5" data-field-empty="">
              <h2 className="section-title">Nothing in {fieldPref.label} yet</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                No {fieldPref.classesLabel.toLowerCase()} or {runtimeTerms.poolsLower} are open right now. Start a {runtimeTerms.poolLower} and eligible {runtimeTerms.partnersLower} can take it on once enough people join.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href="/campaigns/new" className="btn-primary">Start a learning pool</Link>
                <Link href="/search" className="btn-ghost">Search every field</Link>
              </div>
            </div>
          )}
          {total === 0 && !fieldEmpty && (
            <EmptyDiscovery
              reason={emptyReason}
              signedIn={Boolean(identity)}
              query={needle ? q : undefined}
              alongsideRecommendations={liveTrack.length > 0}
            />
          )}

          {cards.length > 0 && (
            <section>
              {/* ⚠️  `section-title`, NOT `eyebrow`. These were `<h2>`s painted
                      as 12px muted metadata, so the two things Discover is
                      FOR — classes you can join, and pools still gathering —
                      announced themselves more quietly than the cards
                      underneath them. The grid read as one undifferentiated
                      wall. Copy is unchanged; only the rung is. */}
              {/* A heading and a plain sentence, not "Join now · partner
                  created" (8 Oct review: the dotted label is a generated-UI
                  tell). Same two facts; the origin reads as a sentence. */}
              <h2 className="section-title">Join now</h2>
              <p className="mb-3 mt-1 text-sm text-muted-foreground">Classes verified {runtimeTerms.partnersLower} have published.</p>
              {/*
                ⚠️  `list-compact` — SEE globals.css. BELOW `sm` THIS GRID
                    BECOMES A LIST; ABOVE IT NOTHING CHANGES AT ALL.

                    Discover at 360px is one column of tall posters and was
                    reported as scrolling fatigue. The class tightens card
                    padding and inter-row rhythm, clamps the title to two
                    lines and drops the hover affordance — which a touch
                    screen cannot use anyway. The 6px track rule and the
                    seat-fill bar are explicitly untouched: those two carry
                    the meaning, everything reclaimed is padding.

                    On the GRID and not on the card, deliberately. These
                    three card types also render on the landing page, the
                    partner dashboard, /progress, /search and LearnerHome,
                    and a page showing three cards has no scrolling problem
                    to fix.
              */}
              <div className="list-compact grid gap-3 sm:grid-cols-2">
                {cards.map((c) =>
                  c.kind === "single"
                    ? <SessionCard key={c.session.id} session={c.session} verticalLabel={verticalLabel(config.verticals, c.session.verticalKey)} youAreIn={mySessionIds.has(c.session.id)} partner={cardPartner(c.session)} parts={parts.get(c.session.id)} />
                    : <SeriesCard key={c.series.seriesId} series={c.series} sample={c.sample} verticalLabel={verticalLabel(config.verticals, c.sample.verticalKey)} partner={cardPartner(c.sample)} />
                )}
              </div>
            </section>
          )}

          {visibleCampaigns.length > 0 && (
            <section>
              {/* `learnerLower` rather than the literal "learner": the label is
                  runtime-configurable and the default renders the identical
                  word, so this is a sourcing fix, not a copy change. Kept on
                  one line — see the whitespace trap note above. */}
              <h2 className="section-title">Gathering</h2>
              <p className="mb-3 mt-1 text-sm text-muted-foreground">Pools {runtimeTerms.learnersLower} started. Each opens to an eligible {runtimeTerms.partnerLower} once enough people join.</p>
              {/* Same list treatment below `sm` as the grid above — the two
                  sections are one column on a phone and must not differ. */}
              <div className="list-compact grid gap-3 sm:grid-cols-2">
                {visibleCampaigns.map((c) => <CampaignCard key={c.id} campaign={c} verticalLabel={verticalLabel(config.verticals, c.verticalKey)} />)}
              </div>
            </section>
          )}

          {/* 249: after both main sections, never mixed into them — other
              fields are at most a fifth of what is above, and the rest is
              here, said to be what it is. */}
          {alsoSessions.length + alsoCampaigns.length > 0 && (
            <section aria-labelledby="discover-also-worth-a-look">
              <h2 id="discover-also-worth-a-look" className="section-title mb-1">{SECTION_HEADING.also_worth_a_look}</h2>
              <p className="mb-3 text-sm text-muted-foreground">{SECTION_NOTE.also_worth_a_look}</p>
              <div className="list-compact grid gap-3 sm:grid-cols-2">
                {alsoSessions.map((s) => <SessionCard key={s.id} session={s} verticalLabel={verticalLabel(config.verticals, s.verticalKey)} youAreIn={mySessionIds.has(s.id)} partner={cardPartner(s)} parts={parts.get(s.id)} />)}
                {alsoCampaigns.map((c) => <CampaignCard key={c.id} campaign={c} verticalLabel={verticalLabel(config.verticals, c.verticalKey)} />)}
              </div>
            </section>
          )}
        </div>

        <div className="space-y-4">
          {identity && (
            <div className="card p-5">
              <p className="eyebrow mb-2">Nothing here for you?</p>
              {/* Same whitespace trap as the subheading above — this one
                  shipped "Alearning partner will accept". And "review", not
                  "will accept": that is not ours to promise (7 Oct review). */}
              <p className="text-sm text-muted-foreground">
                Start a {runtimeTerms.poolLower} for your topic and invite peers.{" "}
                {runtimeTerms.partners} can review it once enough{" "}
                {runtimeTerms.learnersLower} join.
              </p>
              <Link href="/campaigns/new" className="btn-primary mt-3 inline-flex">
                Start a learning pool
              </Link>
              {/*
                ⚠️  THE QUIETER ANSWER, OFFERED HERE TOO (8 Oct outside review:
                    "Follow a topic exists as a feature but is not in the
                    learner empty state, where it is needed most"). Not
                    everyone who finds nothing wants to organise a group;
                    following a topic tells them when a class appears. Shown
                    only while `enableTopicFollows` is on — /topics refuses
                    otherwise, and a link to a refusal is a dead end.
              */}
              {topicFollowsEnabled && (
                <p className="mt-3 text-sm">
                  Or{" "}
                  <Link href="/topics" className="font-semibold text-primary underline-offset-2 hover:underline">
                    follow a topic
                  </Link>{" "}
                  to hear when a class appears.
                </p>
              )}
            </div>
          )}
          {identity && <BecomeMentorCard enabled={canRequestMentor} />}

        </div>
      </div>
    </div>
  );
}
