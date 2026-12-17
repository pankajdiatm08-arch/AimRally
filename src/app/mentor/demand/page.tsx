import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { CircleAlert, Lightbulb, UserRoundSearch, Users, UsersRound } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import SessionTime from "@/components/common/SessionTime";
import { rupees } from "@/lib/format/money";
import { requireRole } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { inferDomainFamily } from "@/components/discovery/DomainArtwork";
import { store } from "@/lib/db";

export const metadata = { title: "What people want" };
export const dynamic = "force-dynamic";

/**
 * G7 — the mentor demand feed.
 *
 * ⚠️  THREE THINGS IN ONE PLACE, because a mentor deciding what to do next
 *     is choosing between them and reading them on three screens means
 *     choosing badly:
 *
 *       1. Pools waiting for a mentor — money already committed
 *       2. Topics with followers and no sessions — demand with a number
 *       3. Their own sessions at risk — work already promised
 *
 *     Ordered by what is most actionable, not by kind. A pool with the money
 *     already in it outranks a topic somebody followed, and a session of
 *     theirs about to fail outranks both — it is the one where inaction
 *     costs them.
 */
export default async function MentorDemandPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">{runtimeTerms.partner} access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/join/mentor" className="btn-primary mt-5 inline-flex">Apply as a {runtimeTerms.partner}</Link>
      </div>
    );
  }

  const data = store();
  const config = await getConfig();

  const [openPools, demand, mySessions, credentials, limit, opportunities] = await Promise.all([
    data.campaigns.listByStatus("open_to_mentors").catch(() => []),
    data.community.unmetDemand(30).catch(() => []),
    data.sessions.listForMentor(guard.identity.userId).catch(() => []),
    data.topics.credentialsOf(guard.identity.userId).catch(() => []),
    data.community.concurrentLimit(guard.identity.userId).catch(() => 0),
    /**
     * ⚠️  103 BUILT THIS AND NOTHING EVER RENDERED IT.
     *
     *     `mentor_opportunity_feed` is the partner's half of learner
     *     discovery, and `/api/mentor/invites` could already SEND an invite
     *     — to a `searchSignalId` a partner had no screen to obtain. Half a
     *     feature, reachable only by somebody constructing the request by
     *     hand.
     *
     *     Gated inside the function on `enablePartnerLearnerDiscovery`, and
     *     the learner's side defaults to OFF on all three preferences (103),
     *     so nobody appears here who has not asked to. That is the right
     *     default: a partner browsing strangers who never opted in is a
     *     harassment surface, not a feature.
     */
    data.v16.mentorOpportunities(12).catch(() => []),
  ]);

  // Only tracks this mentor is verified for. A pool they cannot accept is
  // not demand for them, it is noise on the one screen meant to be a
  // to-do list.
  const myDomains = new Set(credentials.map((c) => c.domain));
  const actionablePools = openPools.filter((c) => myDomains.has(c.verticalKey));
  const otherPools = openPools.filter((c) => !myDomains.has(c.verticalKey));

  const waiting = demand.filter((t) => t.upcomingSessions === 0 && t.followers > 0);

  const active = mySessions.filter(
    (s) => s.status === "scheduled" || s.status === "confirmed" || s.status === "live"
  );
  const atRisk = active.filter((s) => !s.meetsFloor);

  const headroom = Math.max(limit - active.length, 0);

  return (
    <div className="mx-auto max-w-3xl py-6">
      {/* 9 Oct: the marigold band — this page is groups forming and people
          waiting, the forming tone's whole meaning. */}
      <PageHeader
        tone="forming"
        icon={Users}
        eyebrow={runtimeTerms.partner}
        title="What people want"
        description={<>Groups waiting for a {runtimeTerms.partnerLower}, topics with people behind them, and anything of yours that needs attention.</>}
      >
        {/* Said up front, because everything below is an invitation to take
            on work and the cap is real. A white strip on the band so the line
            keeps full ink; at the limit it gains the urgent edge and the
            words, since the UI review found the clause easy to read past. */}
        <p
          className={headroom === 0
            ? "rounded-xl border-l-4 border-l-urgent bg-card px-3 py-2 text-sm text-foreground"
            : "inline-block rounded-xl bg-card px-3 py-2 text-sm text-foreground"}
          role={headroom === 0 ? "status" : undefined}
        >
          You have <strong>{active.length}</strong> class
          {active.length === 1 ? "" : "es"} in flight and can run{" "}
          <strong>{limit}</strong> at once
          {headroom === 0 ? (
            <> — <strong className="text-urgent">no room for more until one finishes</strong>.</>
          ) : (
            <>, with room for {headroom} more.</>
          )}
        </p>
      </PageHeader>

      {/*
        ── 0. Learners who asked to be found ─────────────────────────────

        ⚠️  ABOVE EVERYTHING ELSE WHEN IT HAS ANYTHING IN IT, because it is
            the only section naming individual people rather than aggregate
            demand — and the only one where somebody is waiting on a human
            decision rather than a listing.

        ⚠️  EVERY PERSON HERE OPTED IN. 103's preferences default to false on
            all three, and the feed is gated on
            `enablePartnerLearnerDiscovery`. Absent means nobody has opted in
            or the feature is off — never "we found nobody", because that
            phrasing invites somebody to ask for a wider net.
      */}
      {opportunities.length > 0 && (
        <SectionPanel
          tone="forming"
          icon={UserRoundSearch}
          title="People looking for what you teach"
          description="Everyone here asked to be found. Invite them to a class; they can say no, and invites expire."
        >
          {/* Demand that is gathering: white cards with a marigold edge ON the
              forming panel (a forming wash on a forming panel vanished). */}
          <ul className="space-y-3">
            {opportunities.map((o) => (
              <li key={`${o.kind}:${o.entityId}`} className="card border-l-4 border-l-forming-deep p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-bold">{o.title}</p>
                  {/* The score never stands alone — the reasons below say why,
                      the same rule search follows (F12). */}
                  {o.matchScore > 0 && (
                    <span className="chip-brand shrink-0">
                      {o.matchScore}% match
                    </span>
                  )}
                </div>
                {o.subtitle && (
                  <p className="mt-1 text-sm text-foreground">{o.subtitle}</p>
                )}
                {/* Spaced items, the gap is the separator (no "·" run). */}
                {o.rankReasons.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground">
                    {o.rankReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                )}
                <Link href={o.href} className="btn-ghost mt-3 inline-flex text-sm">
                  Review match
                </Link>
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      {/* ── 1. Their own work at risk ───────────────────────────────── */}
      {atRisk.length > 0 && (
        <SectionPanel
          tone="urgent"
          icon={CircleAlert}
          title="Your classes that need learners"
          description="These will not run as they stand. Share them, lower the minimum or move the date, or everyone is refunded."
        >
          <ul className="space-y-2">
            {atRisk.map((s) => (
              <li key={s.id} className="card border-l-4 border-l-urgent p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/sessions/${s.id}`} className="font-semibold hover:text-primary">
                    {s.title}
                  </Link>
                  <span className="text-sm text-urgent">
                    {/*
                    "0 of 2 needed" is ambiguous — it reads as though zero
                    of a required two are needed. Reported from the
                    screenshot set. Joined and the threshold are separate
                    facts, so they are separate clauses.
                  */}
                  {s.enrolledCount} joined, needs {Math.max(0, s.floorLearners - s.enrolledCount)} more
                  </span>
                </div>
                <div className="mt-1">
                  <SessionTime utc={s.scheduledAt} canonicalTz={s.timezone} />
                </div>
                <Link href={`/sessions/${s.id}/manage`} className="btn-ghost mt-3 inline-flex text-sm">
                  Change date or cancel
                </Link>
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      {/* ── 2. Pools with money already committed ───────────────────── */}
      <SectionPanel tone="forming" icon={UsersRound} title={<>Groups waiting for a {runtimeTerms.partnerLower}</>}>
        {/*
          ⚠️  THE CAPACITY LIMIT IS REPEATED HERE, NEXT TO THE CARDS.

              The header says "no room for more until one finishes" and the
              cards below then looked entirely actionable — a partner at
              their limit read a list they could not act on and had to
              scroll back up to find out why. Reported from the screenshot
              set.

              Stated where the decision is, and it says what they CAN do:
              a pool they open now is still a pool they can take the moment
              a slot frees, so reviewing it is not wasted.
        */}
        {headroom === 0 && actionablePools.length > 0 && (
          <p className="notice-info mb-3 text-sm" role="status">
            You are at your limit of <strong>{limit}</strong> at once. You can
            still open these; opening one does not commit you.
          </p>
        )}
        {actionablePools.length === 0 ? (
          <p className="card p-4 text-sm text-foreground">
            None in your tracks right now.
            {otherPools.length > 0 && (
              <>
                {" "}
                {otherPools.length} in other tracks — you would need to be
                verified in those first.
              </>
            )}
          </p>
        ) : (
          <ul className="space-y-2">
            {actionablePools.map((c) => (
              /*
                ⚠️  `card-interactive`, NOT A NEW TREATMENT. These rows are
                    links into a pool, and the rest of the product uses
                    `card-interactive` + `data-domain` for exactly that —
                    Discover has 19 of them, this page had zero. The lift,
                    the hover border and the domain-hued wash all come from
                    `globals.css` as they stand.

                    The hover affordance is correct HERE and would be wrong
                    on the class and pool hero bands, which are not
                    clickable — which is why those two got `DomainArtwork`
                    and this one gets the interactive card.
              */
              <li
                key={c.id}
                data-domain={inferDomainFamily({
                  key: c.verticalKey,
                  label: verticalLabel(config.verticals, c.verticalKey),
                  category: config.verticals.find((v) => v.key === c.verticalKey)?.category ?? null,
                })}
                /* A pool still gathering: the marigold edge CampaignCard gives
                   it, dashed while short of viable and solid once viable. The
                   domain wash and hover still come from `card-interactive`. */
                className={`card-interactive p-4 ${c.viable ? "!border-forming-deep/60" : "border-dashed !border-forming-deep/45"}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/campaigns/${c.id}`} className="font-semibold hover:text-primary">
                    {c.title}
                  </Link>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-bold">
                      {c.perLearnerPaise === 0
                        ? "Free"
                        : `${rupees(c.perLearnerPaise)} each`}
                    </span>
                    <Link
                      href={`/campaigns/${c.id}#offer-to-teach`}
                      className="btn-primary btn-sm"
                      aria-label={`Apply to teach ${c.title}`}
                    >
                      Apply
                    </Link>
                  </div>
                </div>
                {/* Spaced items, not a "·" run (9 Oct capture review). The
                    "N learners committed" and "₹X pooled" wording is read by
                    `probe:pool-counts` — keep it. */}
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span>{c.learnerCount} learner{c.learnerCount === 1 ? "" : "s"} committed</span>
                  <span>{verticalLabel(config.verticals, c.verticalKey)}</span>
                  {/* `pooledPaise` is computed once, in the repository. A
                      second multiplication here is a second place to get the
                      pot wrong, and this is the number a mentor decides on.

                      ⚠️  IT SAID "pot ₹X" AND THAT OVERSTATED THE PARTNER'S
                          EARNINGS. `pooledPaise` is what the learners pay in
                          total — it is GROSS, before the platform fee, which
                          is resolved inside Postgres at order time and is
                          deliberately not calculable here (browser and
                          application inputs are not an authority for a money
                          split).

                          "pot" reads as take-home. A partner sizing up
                          whether a Saturday is worth it would accept on this
                          figure and then be paid less, on the one screen the
                          comment above correctly identifies as the decision
                          point — and on the supply side of a product whose
                          entire pitch is that money is handled honestly.

                          So the label now says what the number IS, and names
                          the fee's existence so a smaller payout is expected
                          rather than discovered. Netting it properly needs a
                          commission-aware figure from the repository; until
                          that exists, a true gross number beats a
                          plausible-looking net one. */}
                  {c.perLearnerPaise > 0 && (
                    <span>{rupees(c.pooledPaise)} pooled, before platform fee</span>
                  )}
                  {c.viable && <span className="font-semibold text-success">Enough learners to run</span>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </SectionPanel>

      {/* ── 3. Demand with a number on it ───────────────────────────── */}
      <SectionPanel
        tone="brand"
        icon={Lightbulb}
        title="Topics people are waiting for"
        description="Followed, with nothing scheduled. Teach one and you start with an audience."
      >
        {waiting.length === 0 ? (
          <p className="card p-4 text-sm text-foreground">
            Nothing has followers and no classes right now.
          </p>
        ) : (
          <ul className="space-y-2">
            {waiting.map((t) => (
              // Demand gathering for a topic: a white card with the marigold
              // edge, the count in marigold's text tone (forming-deep, 5.8:1
              // on white).
              <li key={t.slug} className="card flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-forming-deep p-4">
                <div className="min-w-0">
                  <p className="font-semibold">{t.label}</p>
                  <p className="flex flex-wrap gap-x-3 text-sm text-foreground">
                    <span className="font-semibold text-forming-deep">{t.followers} waiting</span>
                    {t.learnersInterested > 0 && <span>{t.learnersInterested} list it as an interest</span>}
                  </p>
                </div>
                <Link href="/mentor/sessions/new" className="btn-ghost text-sm">
                  Teach this
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SectionPanel>

      <p className="mt-8 text-xs text-muted-foreground">
        You can take on only tracks you are verified in. Add one through{" "}
        <Link href="/mentor/verify" className="font-semibold text-primary underline underline-offset-4">your verification</Link>.
      </p>
    </div>
  );
}
