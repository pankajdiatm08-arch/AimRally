import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { BookOpen, BookOpenCheck, CalendarClock, ChartColumn, Heart, LayoutGrid, ShieldAlert, Star, Users, type LucideIcon } from "lucide-react";
import ActivationChecklist from "@/components/mentors/ActivationChecklist";
import SessionCard from "@/components/sessions/SessionCard";
import SectionPanel from "@/components/layout/SectionPanel";
import Avatar from "@/components/media/Avatar";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { avatarUrlsFor } from "@/lib/media/service";
import { getConfig } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import PartnerOpportunityCard from "@/components/mentor/PartnerOpportunityCard";
import SeasonalCountdown from "@/components/v16/SeasonalCountdown";
import CoMentorInvites from "./CoMentorInvites";
import InstitutionInvites from "@/components/institutions/InstitutionInvites";
import PartnerAvailabilityControl from "@/components/v22/PartnerAvailabilityControl";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export default async function MentorDashboard() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : `${runtimeTerms.partner} access needed`}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href={guard.status === 401 ? "/login" : "/join/mentor"}
          className="btn-primary mt-5 inline-flex">
          {guard.status === 401 ? "Sign in" : `Apply as a ${runtimeTerms.partner}`}
        </Link>
      </div>
    );
  }

  const data = store();
  const [config, payoutOnboardingEnabled] = await Promise.all([
    getConfig(),
    // The dashboard is a mentor workflow even when a dual-role person's
    // active browser role remains learner. Match the payout page and RPC.
    data.config.flagForUser("enablePayoutOnboarding", guard.identity.userId, "mentor"),
  ]);
  const [mentor, submission, sessions, followerCount, profile, photos] = await Promise.all([
    data.identity.getMentorProfile(guard.identity.userId),
    data.verification.latestForUser(guard.identity.userId),
    data.sessions.listForMentor(guard.identity.userId),
    /*
     * Their OWN follower count — never a public figure, see the note above
     * the stats row. `.catch(() => 0)` because a dashboard must render
     * even when one optional number cannot be read: a missing count is
     * cosmetic, a blank dashboard is not (rule 7).
     */
    config.flags.enableMentorFollows === true
      ? data.learners.followerCount(guard.identity.userId).catch(() => 0)
      : Promise.resolve(0),
    /*
     * Their own name and face for the hero (9 Oct, owner). Their own profile
     * row is readable under `profiles_self_read`. Both are cosmetic, so a
     * failure is the lettermark under the partner word, never a blank page.
     */
    data.identity.getProfile(guard.identity.userId).catch(() => null),
    avatarUrlsFor([guard.identity.userId]).catch(() => new Map<string, string>()),
  ]);

  // `verified` is the badge (a checked title). `canTeach` is what this page
  // offers: 306 lets an active partner teach without one unless the joining
  // mode is 'documents' (the database enforces the same rule on publish).
  const verified = Boolean(mentor?.verifiedTitle);
  const canTeach = verified || (await data.partnerOnboarding.mode()) !== "documents";
  const upcoming = sessions.filter((s) => s.status === "scheduled" || s.status === "confirmed");
  const delivered = sessions.filter((s) => s.status === "completed");
  const [opportunities, seasonal] = await Promise.all([
    canTeach && config.flags.enablePersonalizedPartnerHome === true ? data.v16.mentorOpportunities(8, 0).catch(() => []) : Promise.resolve([]),
    canTeach && config.flags.enableSeasonalSpotlights === true ? data.v16.seasonalSpotlights("mentor", 3).catch(() => []) : Promise.resolve([]),
  ]);
  const availabilityInitial = canTeach && config.flags.enableInstantPartnerAvailability === true ? await data.learningFlow.myAvailability().catch(() => ({ available: false })) : null;
  const inviteSessions = upcoming.filter((s) => new Date(s.scheduledAt).getTime() > Date.now()).map((s) => ({ id: s.id, title: s.title }));

  // ── K2: what a newly verified mentor should do next ──
  // Every read is defended: a brand-new mentor has none of these, and this
  // is the exact person the dashboard used to show nothing to.
  const [links, payoutAccount, demand, coMentorInvites] = await Promise.all([
    data.mentors.myLinks(guard.identity.userId).catch(() => []),
    data.payments.payoutAccount(guard.identity.userId).catch(() => null),
    data.community.unmetDemand(20).catch(() => []),
    data.community.myCoMentorInvites().catch(() => []),
  ]);

  const tiers = await Promise.all(
    upcoming.map((s) => data.refundPolicies.forSession(s.id).catch(() => null))
  );

  // Only topics in a track this mentor is actually verified for — a
  // suggestion they cannot act on is noise on the one screen that is
  // supposed to tell them what to do.
  const myDomains = new Set(
    (await data.topics.credentialsOf(guard.identity.userId).catch(() => [])).map((c) => c.domain)
  );
  const suggestions = demand
    .filter((t) => t.upcomingSessions === 0 && t.followers > 0)
    .filter(() => myDomains.size > 0)
    .slice(0, 3);

  // Keep the command centre useful without making a phone scroll through
  // the full teaching archive. Current/upcoming work comes first; the rest
  // remains available behind one explicit disclosure.
  const sessionPriority = (status: string) =>
    status === "live" ? 0 : status === "confirmed" ? 1 : status === "scheduled" ? 2 : status === "completed" ? 3 : 4;
  const orderedSessions = [...sessions].sort((a, b) => {
    const byState = sessionPriority(a.status) - sessionPriority(b.status);
    if (byState !== 0) return byState;
    const at = new Date(a.scheduledAt).getTime();
    const bt = new Date(b.scheduledAt).getTime();
    return a.status === "completed" ? bt - at : at - bt;
  });
  const visibleSessions = orderedSessions.slice(0, 6);
  const additionalSessions = orderedSessions.slice(6);

  return (
    <div className="space-y-6 py-2 sm:py-4">
      {/*
        ⚠️  THE BRAND BAND, BUILT FROM PageHeader's OWN CLASSES (9 Oct).
            `<PageHeader>`'s icon slot takes only a lucide icon, and the owner
            asked for this partner's OWN face and seal beside the title. So the
            band is the same markup with the face in the icon's place; if
            PageHeader grows a node slot, this collapses back into it.

            The slogan that was here once — "Teach with clarity. Grow with real
            demand." — said nothing only this person could read. Their verified
            title is the most specific true thing we know about them, so it is
            the h1, word for word.

            The white ring keeps a lettermark visible on the band: one of the
            five lettermark tones IS the band's indigo.
      */}
      <header className="page-head page-head-brand" data-page-head="brand">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-4">
            <Avatar
              name={profile?.fullName ?? profile?.username ?? runtimeTerms.partner}
              userId={guard.identity.userId}
              size="lg"
              verified={verified}
              verifiedTitle={mentor?.verifiedTitle ?? null}
              imageUrl={photos.get(guard.identity.userId) ?? null}
              className="rounded-full ring-2 ring-white"
            />
            <div className="min-w-0">
              <p className="page-head-eyebrow">{runtimeTerms.partner} home</p>
              <h1 className="page-head-title">
                {verified
                  ? <>Verified as {mentor?.verifiedTitle}</>
                  : canTeach ? "Ready to teach" : "Finish verification to start teaching"}
              </h1>
              <div className="page-head-text">
                {canTeach
                  ? "Your classes, your earnings and what learners are asking for."
                  : "Get verified to publish classes, take on groups and get paid."}
              </div>
            </div>
          </div>
          {canTeach ? (
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/mentor/sessions/new" className="btn-inverse">Publish a class</Link>
              <Link href={`/mentors/${guard.identity.userId}`} className="btn-inverse-ghost">Public profile</Link>
              {!verified && (
                <Link href="/mentor/verify" className="btn-inverse-ghost">
                  {submission?.status === "pending" ? "Documents in review" : "Add documents for badges"}
                </Link>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/mentor/verify" className="btn-inverse">
                {submission?.status === "pending" ? "View verification" : "Start verification"}
              </Link>
            </div>
          )}
        </div>
      </header>

      {/* Time-sensitive invitations stay above routine dashboard furniture. */}
      <CoMentorInvites invites={coMentorInvites} />
      <InstitutionInvites />

      {!canTeach && (
        <SectionPanel
          tone="urgent"
          icon={ShieldAlert}
          title={submission?.status === "pending"
            ? "Verification under review"
            : submission?.status === "rejected"
              ? "Verification was not approved"
              : "Verification not started"}
          description={submission?.status === "pending"
            ? "A reviewer is checking your documents. You can prepare your profile meanwhile."
            : submission?.reviewerNote
              ? `Reviewer note: ${submission.reviewerNote}`
              : "Upload your result and a government ID to get verified."}
        >
          <Link href="/mentor/verify" className="btn-primary inline-flex">
            {submission?.status === "pending" ? "View submission" : "Get verified"}
          </Link>
        </SectionPanel>
      )}

      {canTeach && (
        <ActivationChecklist
          hasLink={links.length > 0}
          hasPublished={sessions.length > 0}
          hasRefundTier={tiers.some((t) => t !== null)}
          payoutReady={payoutAccount?.kycStatus === "verified"}
          /*
           * The flags these steps depend on. `enableRefundPolicies` is the
           * same one `selectableTiers()` reads, so the checklist and the
           * page it links to cannot disagree about whether refund terms
           * are a thing.
           */
          refundPoliciesEnabled={config.flags.enableRefundPolicies === true}
          payoutsEnabled={payoutOnboardingEnabled.enabled === true}
          suggestions={suggestions}
        />
      )}

      {canTeach && config.flags.enableInstantPartnerAvailability === true && availabilityInitial && (
        <PartnerAvailabilityControl initial={availabilityInitial} />
      )}

      {canTeach && (
        <SectionPanel tone="brand" icon={LayoutGrid} title="Manage your teaching">
        <nav aria-label="Partner tools">
          {/*
            ⚠️  THE UNDONE SETUP STEP COMES SECOND, NOT FIFTH.

                "Refund terms" sat in position five of a seven-item
                horizontal scroller. On a 320px phone that is off-screen —
                while the Getting Started checklist directly above is
                telling this partner "Choose your refund terms". The
                onboarding asked for an action and hid the route to it.

                Promoted only while it is genuinely outstanding, using the
                same `tiers` read the checklist uses, so the two cannot
                disagree. Once terms are set it returns to its usual place
                and a settled partner's navigation stops moving around.
          */}
          {/* Wraps at every width. As a phone scroller, even with its fade,
              it read as cut off — twice: the screenshot audit and the UI
              review (UIR-…d9ba). Seven chips at most fit in two or three rows.
              9 Oct: `bg-card` over the chip's own accent fill, because the
              accent IS the brand panel's tint — white pills read on it. */}
          <div className="flex flex-wrap gap-2">
            <Link href="/mentor/earnings" className="action-chip bg-card">Earnings</Link>
            {/* Unset refund terms come second — but only if refunds exist at all. */}
            {config.flags.enableRefundPolicies === true && !tiers.some((t) => t !== null) && (
              <Link href="/mentor/refund-policy" className="action-chip bg-card">Refund terms</Link>
            )}
            {payoutOnboardingEnabled.enabled === true && (
              <Link href="/mentor/payouts" className="action-chip bg-card">Getting paid</Link>
            )}
            <Link href="/mentor/demand" className="action-chip bg-card">What people want</Link>
            {/*
              ⚠️  EVERY CHIP WHOSE PAGE CALLS `notFound()` IS GATED HERE.

                  "Local demand" was a live 404: `/mentor/local-opportunities`
                  refuses when `enableNearbyPartnerDiscovery` is off, that flag
                  ships `rollout=none`, and this row linked to it
                  unconditionally. Verified over HTTP — the chip rendered and
                  the click returned 404.

                  The target page carries the comment "Nothing in the nav links
                  here when it is off, so a 404 is the honest answer to a typed
                  URL or a stale bookmark." That invariant was false, and a
                  false comment is worse than none: the next person reads it and
                  stops checking.

                  Profile links and endorsements are on today, so they are not
                  broken — they are the same shape, and would break silently the
                  first time someone turns a flag off for a staged rollout.
            */}
            {config.flags.enableNearbyPartnerDiscovery === true && (
              <Link href="/mentor/local-opportunities" className="action-chip bg-card">Local demand</Link>
            )}
            {config.flags.enableRefundPolicies === true && tiers.some((t) => t !== null) && (
              <Link href="/mentor/refund-policy" className="action-chip bg-card">Refund terms</Link>
            )}
            {config.flags.enableMentorProfileLinks === true && (
              <Link href="/mentor/links" className="action-chip bg-card">Profile links</Link>
            )}
            {config.flags.enableCredentialEndorsements === true && (
              <Link href="/mentor/endorsements" className="action-chip bg-card">Course endorsements</Link>
            )}
          </div>
        </nav>
        </SectionPanel>
      )}

      {canTeach && (
        <SectionPanel tone="brand" icon={ChartColumn} title="Your track record">
        <section
          aria-label="Partner performance"
          /*
           * ⚠️  SIDE BY SIDE ON A PHONE, NOT STACKED.
           *
           *     Three numbers took 370px — a tenth of the whole page —
           *     because each tile spanned the full width and carried a
           *     sentence of explanation underneath. Measured, not guessed.
           *
           *     Three short tiles fit a 320px row; four would not, so the
           *     follower variant goes 2x2 instead. The explanatory note is
           *     hidden below `sm` in globals.css — the label and the number
           *     are the content, the sentence is a desktop nicety.
           */
          className={`grid gap-2 sm:gap-3 ${followerCount > 0 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}
        >
          <div className="metric-card" data-tone="indigo">
            <MetricIcon icon={BookOpenCheck} tone="bg-primary text-primary-foreground" />
            <p className="metric-label mt-2">Classes delivered</p>
            <p className="metric-value">{mentor?.sessionsCompleted ?? 0}</p>
            
          </div>
          <div className="metric-card" data-tone="emerald">
            <MetricIcon icon={Users} tone="bg-success text-success-foreground" />
            <p className="metric-label mt-2">{runtimeTerms.learners} taught</p>
            <p className="metric-value">{mentor?.learnersTaught ?? 0}</p>
            
          </div>
          <div className="metric-card" data-tone="amber">
            <MetricIcon icon={Star} tone="border border-primary/25 bg-accent text-accent-foreground" />
            <p className="metric-label mt-2">Learner rating</p>
            <p className="metric-value text-xl">
              {mentor?.ratingCount ? mentor.ratingAvg : "New"}
            </p>
            <p className="metric-note">
              {mentor?.ratingCount
                ? `${mentor.ratingCount} verified review${mentor.ratingCount === 1 ? "" : "s"}`
                : `Build your first ${runtimeTerms.partnerLower} reviews`}
            </p>
          </div>
          {followerCount > 0 && (
            <div className="metric-card" data-tone="rose">
              <MetricIcon icon={Heart} tone="border border-primary/25 bg-accent text-accent-foreground" />
              <p className="metric-label mt-2">Following you</p>
              <p className="metric-value">{followerCount}</p>
              <p className="metric-note">hear when you publish</p>
            </div>
          )}
        </section>
        </SectionPanel>
      )}

      {canTeach && seasonal.length > 0 && (
        <SectionPanel tone="brand" icon={CalendarClock} title="Upcoming moments in your field">
          <div className="grid gap-3 sm:grid-cols-2">{seasonal.map((item) => (
            <article key={item.id} className="card-interactive p-5"><div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-semibold">{item.title}</h3>{item.officialSource && <span className="chip-success">Official source</span>}</div><p className="mt-2 text-sm text-muted-foreground">{item.summary}</p>{config.flags.enableSeasonalCountdowns === true && item.importantAt && <div className="mt-2"><SeasonalCountdown at={item.importantAt} /></div>}<div className="relative z-10 mt-3 flex flex-wrap items-center gap-3"><Link href={item.ctaHref} className="btn-ghost text-sm">{item.ctaLabel}</Link><a href={item.sourceUrl} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary underline-offset-4 hover:underline">{item.sourceLabel}</a></div></article>
          ))}</div>
        </SectionPanel>
      )}

      {/* People waiting for someone like them: the forming panel. */}
      {canTeach && opportunities.length > 0 && (
        <SectionPanel
          tone="forming"
          icon={Users}
          title="People and pools that fit what you can teach"
          description="Only your field, and only people who asked to be found. Contact details stay private."
        >
          <div className="grid gap-3 sm:grid-cols-2">{opportunities.map((o) => { const signal = typeof o.metadata.searchSignalId === "string" ? o.metadata.searchSignalId : null; const activity = typeof o.metadata.activityBand === "string" ? o.metadata.activityBand : null; const allow = config.flags.enablePartnerLearnerDiscovery === true && config.flags.enablePartnerSessionInvites === true && o.metadata.allowInvites === true && Boolean(signal); return <PartnerOpportunityCard key={`${o.kind}:${o.entityId}`} kind={o.kind} title={o.title} subtitle={o.subtitle} href={o.href} matchScore={o.matchScore} reasons={verified ? o.rankReasons : o.rankReasons.map((r) => r.replace("your verified field", "your field"))} activityBand={activity} allowInvites={allow} searchSignalId={signal} sessions={inviteSessions} showScore={config.flags.enableProfileMatchScores === true} />; })}</div>
          <p className="mt-3 text-xs text-foreground">A match percentage shows fit with what you teach. It is not a score of anyone.</p>
        </SectionPanel>
      )}

      {canTeach && (
        <SectionPanel
          tone="brand"
          icon={BookOpen}
          title="Your classes"
          /* Two counts as spaced items, not a "·" run (8 Oct, COLOUR_DECISIONS #50). */
          description={<span className="flex flex-wrap gap-x-3"><span>{upcoming.length} upcoming</span><span>{delivered.length} delivered</span></span>}
          actions={<Link href="/mentor/sessions/new" className="btn-ghost hidden bg-card sm:inline-flex">Publish another class</Link>}
        >
          {sessions.length === 0 ? (
            <div className="card p-5 text-sm">
              <p className="font-bold text-foreground">Publish your first class</p>
              <p className="mt-1 text-muted-foreground">A free class is the quickest way to your first reviews.</p>
              <Link href="/mentor/sessions/new" className="btn-primary mt-4 inline-flex">Create a class</Link>
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                {visibleSessions.map((session) => (
                  <SessionCard key={session.id} session={session} verticalLabel={verticalLabel(config.verticals, session.verticalKey)} />
                ))}
              </div>
              {additionalSessions.length > 0 && (
                <details className="reveal-panel mt-4">
                  <summary>Show {additionalSessions.length} more class{additionalSessions.length === 1 ? "" : "es"}</summary>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {additionalSessions.map((session) => (
                      <SessionCard key={session.id} session={session} verticalLabel={verticalLabel(config.verticals, session.verticalKey)} />
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </SectionPanel>
      )}
    </div>
  );
}

/**
 * A filled icon chip at the head of a stat tile, so the row reads as a
 * workspace rather than three grey numbers. Decorative (the label names the
 * figure), so hidden from assistive tech. Colour by meaning: indigo for the
 * work, green for people reached, the indigo tint for the rest.
 */
function MetricIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: string }) {
  return (
    <span aria-hidden className={`relative z-10 grid h-8 w-8 place-items-center rounded-xl sm:h-9 sm:w-9 ${tone}`}>
      <Icon className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2.2} />
    </span>
  );
}
