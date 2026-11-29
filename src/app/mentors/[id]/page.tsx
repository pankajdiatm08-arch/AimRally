import type { Metadata } from "next";
import Link from "next/link";
import { PARTNER_CHECK_LABEL } from "@/lib/mentors/partnerChecks";
import { Activity, CalendarDays, Compass, MessageSquareQuote, UserRound } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import { terms } from "@/config/terminology";
import { notFound } from "next/navigation";
import BackLink from "@/components/common/BackLink";
import { backTarget } from "@/lib/nav/backTarget";
import FollowButton from "@/components/mentors/FollowButton";
import ProfileLinks from "@/components/mentors/ProfileLinks";
import ReviewActions from "@/components/mentors/ReviewActions";
import Avatar from "@/components/media/Avatar";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import { avatarUrlFor } from "@/lib/media/service";
import SessionCard from "@/components/sessions/SessionCard";
import AvailabilityQueueButton from "@/components/v22/AvailabilityQueueButton";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { partnerTakesAdvisory } from "@/lib/advisory/applicability";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { followState } from "@/lib/mentors/follows";
import { publicProfile } from "@/lib/mentors/service";
import { absoluteUrl, safeJsonLd } from "@/lib/seo/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const mentor = await publicProfile(id);
  // No title for an unverified mentor — metadata is a disclosure surface too.
  if (!mentor) return { title: `${terms.partner} not found` };
  const canonical = `/mentors/${id}`;
  return {
    title: `${mentor.fullName ?? terms.partner} — ${mentor.verifiedTitle}`,
    description: mentor.bio ?? undefined,
    alternates: { canonical },
    openGraph: {
      type: "profile",
      url: canonical,
      title: `${mentor.fullName ?? terms.partner} — ${mentor.verifiedTitle}`,
      description: mentor.bio ?? undefined,
    },
  };
}

/**
 * The public mentor profile — the page a learner reads before deciding
 * whether to trust someone with their money.
 *
 * `notFound()` for anyone who is not an active verified mentor. Not a
 * partial profile, not a "pending" state: a claimed-but-unverified title
 * must not appear anywhere, because an unverified claim shown next to our
 * name reads as our endorsement of it.
 */
export default async function MentorProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const mentor = await publicProfile(id);
  if (!mentor) notFound();

  const data = store();
  const [reviews, mentorSessions, config] = await Promise.all([
    data.sessions.reviewsForMentor(id, 10),
    // A public profile, readable by anyone including search engines — so
    // only the partner's public classes. Their unlisted and roster-only
    // batches belong on their own dashboard, not in a stranger's view or in
    // the Person JSON-LD emitted below.
    data.sessions.listForMentor(id, { publicOnly: true }),
    getConfig(),
  ]);
  const upcoming = mentorSessions.filter((s) => s.status === "scheduled");

  const personJsonLd = {
    "@context": "https://schema.org",
    "@type": "Person",
    "@id": `${absoluteUrl(`/mentors/${id}`)}#person`,
    name: mentor.fullName ?? terms.partner,
    jobTitle: mentor.verifiedTitle,
    description: mentor.bio ?? undefined,
    url: absoluteUrl(`/mentors/${id}`),
  };

  const isNew = !mentor.ratingVisible;

  // Signed-out visitors see no follow control at all rather than one that
  // bounces them to sign-in. The follower COUNT is never rendered here —
  // a low number reads as a verdict on somebody who has just joined.
  const viewer = await getIdentity();
  /*
   * ⚠️  BOTH FIELDS, NOT JUST `following`.
   *
   *     `followState` has always returned `enabled` too, and this page
   *     dropped it — so the Follow button rendered with the feature
   *     switched off, flipped optimistically to "Following", and recorded
   *     nothing. The learner was told they had subscribed to somebody and
   *     would then never hear from them.
   */
  const followInfo =
    viewer && viewer.userId !== id ? await followState(viewer.userId, id) : null;
  const following = followInfo?.following ?? null;
  const followsEnabled = followInfo?.enabled ?? false;

  // F32: report/reply controls. Off does not hide an EXISTING reply — only
  // the ability to post a new one or file a new report goes away, the same
  // "off never looks like data vanished" rule JoinWindowPanel already
  // follows.
  const reviewModerationOn = await isEnabled("enableReviewModeration");
  const advisoryOn = await isEnabled("enableCareerAdvisory");
  const availabilityOn = await isEnabled("enableInstantPartnerAvailability");
  const availabilityQueueOn = await isEnabled("enableAvailabilityQueue");
  const isOwnProfile = viewer?.userId === id;
  /**
   * Advisory is a workplace product — onboarding, portfolios, employer mock
   * interviews, with a confidential-information boundary. Offering it on an
   * exam qualifier's profile invited requests she has no standing to answer
   * and the server would have accepted. Checks every verified domain, not
   * just the primary. See `@/lib/advisory/applicability`.
   */
  const takesAdvisory = partnerTakesAdvisory(
    [mentor.domain, ...mentor.credentials.map((c) => c.domain)],
    config.verticals
  );
  const isLearnerViewer = viewer?.activeRole === "learner" && !isOwnProfile;
  const liveAvailability = isLearnerViewer && availabilityOn
    ? await data.learningFlow.availabilityFor(id).catch(() => null)
    : null;

  const back = await backTarget({ href: "/discover", label: "Back to Discover" });

  return (
    <div className="mx-auto max-w-2xl py-6">
      <BackLink href={back.href} label={back.label} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(personJsonLd) }}
      />
      {/*
        8 Oct design-system pass: ONE header card, the same object the class
        page opens with — the partner's track as the thin rule, then the face
        with the seal, the name, the credential in full and every verified
        track. Before, this was loose text on the canvas, so the most
        important person on the page sat in less structure than a class card.
      */}
      <header className="card overflow-hidden p-0">
        {mentor.domain && (
          <DomainArtwork
            verticalKey={mentor.domain}
            verticalLabel={verticalLabel(config.verticals, mentor.domain)}
            category={config.verticals.find((v) => v.key === mentor.domain)?.category ?? null}
            rule
          />
        )}
        <div className="p-5 sm:p-6">
        {/*
          ⚠️  THE ONE SCREEN WHERE A LEARNER DECIDES WHETHER TO TRUST A HUMAN,
              AND IT HAD NO REPRESENTATION OF THAT HUMAN AT ALL.

              Not a decorative addition. An external review put it exactly
              right — the product has "no instructor media presentation
              comparable to established consumer-learning products" — and this
              page is where that costs the most: a name, a title and a wall of
              text, with nothing to fix a person in mind.

              A photograph appears here only if this partner uploaded one and
              a reviewer approved it (184) — which most will not have, so the
              lettermark is the normal case rather than the fallback. It is
              deterministic per user id, so the same partner looks the same
              here, in the roster and in discovery. `xl` because at 96px it
              reads as a portrait slot rather than a bullet, and the space is
              reserved either way, so nothing on this page moves.

              ⚠️  THE RING AND THE PHOTOGRAPH ARE INDEPENDENT. `verified` is
                  true because this route 404s for anyone who is not an active
                  verified partner — it has nothing to do with whether there
                  is an image. A photograph must never be what makes somebody
                  look trustworthy, or a photograph is all an impersonator
                  needs.
        */}
        <div className="flex flex-wrap items-start gap-4">
          <Avatar
            name={mentor.fullName ?? terms.partner}
            userId={id}
            size="xl"
            // The seal comes only from the document review, never from a
            // photograph. This route 404s for anyone without one, so it is
            // always drawn here — but it is drawn BECAUSE of the title.
            verified={Boolean(mentor.verifiedTitle)}
            verifiedTitle={mentor.verifiedTitle}
            imageUrl={await avatarUrlFor(id)}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-3xl font-bold leading-tight">
                {mentor.fullName ?? terms.partner}
              </h1>
              {/* Solid leaf (9 Oct): the one status on this page that matters
                  most. 306: only when a result/title was actually checked —
                  a partner nobody checked teaches without it. */}
              {mentor.verifiedTitle && (
                <span className="chip-success">
                  <span aria-hidden>✓</span> Verified
                </span>
              )}
            </div>

            {/* The immutable, evidenced title — never an editable display name. */}
            {mentor.verifiedTitle && (
              <p className="mt-2 text-lg font-bold text-primary">{mentor.verifiedTitle}</p>
            )}

            {/* 306: exactly what a reviewer checked. Nothing checked, nothing shown. */}
            {mentor.checks.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2" aria-label="What our team has checked" data-partner-checks>
                {mentor.checks.map((kind) => (
                  <li key={kind} className="chip-success">
                    <span aria-hidden>✓</span> {PARTNER_CHECK_LABEL[kind]}
                  </li>
                ))}
              </ul>
            )}

            {/* In the name column, not floating under the portrait: who this
                is and what you can do about it read as one group (7 Oct). */}
            {following !== null && (
              <div className="mt-3">
                {/* `enabled` — without it the button offered a follow the
                    service would silently refuse. See FollowButton. */}
                <FollowButton mentorId={id} initiallyFollowing={following} enabled={followsEnabled} />
              </div>
            )}
          </div>
        </div>

        {/* EVERY credential, not just the primary. Someone qualified in two
            things showed as qualified in one before migration 026, which
            understated them on their own page. A pending application is
            absent: only approved credentials are a public claim. */}
        {mentor.credentials.length > 0 ? (
          <ul className="mt-4 flex flex-wrap gap-2">
            {mentor.credentials.map((c) => (
              <li
                key={c.domain}
                className="flex flex-wrap items-baseline gap-x-2 rounded-full border border-primary/30 bg-accent px-3 py-1 text-sm text-accent-foreground"
              >
                {/* The track's label, not its key ("cuet" in CSS capitals).
                    Spaced from the title, not joined by "·" (9 Oct). */}
                <span className="font-semibold">{verticalLabel(config.verticals, c.domain)}</span>
                <span>{c.verifiedTitle}</span>
              </li>
            ))}
          </ul>
        ) : (
          mentor.domain && (
            <p className="mt-4 text-sm text-muted-foreground">
              {/* 306: "Verified in" only when a title was actually checked;
                  otherwise this is simply the track they chose to teach. */}
              {mentor.verifiedTitle ? "Verified in" : "Teaches"}{" "}
              <span className="font-semibold text-foreground">{verticalLabel(config.verticals, mentor.domain)}</span>
            </p>
          )
        )}
        </div>
      </header>

      {/*
        9 Oct colour pass: the header card above stays (an entity page keeps
        its identity card — track rule, face and seal); everything below it
        now sits on tinted panels by meaning, white cards inside. The track
        rule and the class cards keep this page's `domain-rule` and
        `data-domain`, which `probe:visual-liveness` requires here.
      */}
      <div className="mt-5 space-y-5">
      {(mentor.bio || mentor.links.length > 0) && (
        <SectionPanel tone="brand" icon={UserRound} title="About">
          {mentor.bio && <p className="text-content leading-relaxed text-foreground">{mentor.bio}</p>}
          {/* ProfileLinks brings its own top margin; without a bio above it
              that margin would sit under the panel heading. */}
          {mentor.links.length > 0 && (
            <div className={mentor.bio ? "" : "[&>section]:mt-0"}>
              <ProfileLinks links={mentor.links} />
            </div>
          )}
        </SectionPanel>
      )}

      {isLearnerViewer && availabilityOn && (
        // Green only while they ARE taking requests. A green box saying "not
        // taking requests" put the good-news colour on the opposite news, so
        // that state is information instead: the indigo tint. 9 Oct: a solid
        // edge in the same colour, so the state reads at a glance.
        <div className={`card border-l-4 p-4 ${liveAvailability ? "border-success/30 border-l-success bg-success/10" : "border-primary/20 border-l-primary bg-accent"}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className={`inline-block h-2.5 w-2.5 rounded-full ${liveAvailability ? "bg-success" : "bg-primary"}`} aria-hidden />
                <p className="font-bold">{liveAvailability ? "Taking requests now" : "Not taking quick requests right now"}</p>
              </div>
              {liveAvailability?.note && <p className="mt-1 text-sm text-muted-foreground">{liveAvailability.note}</p>}
              {liveAvailability && <p className="mt-1 text-xs text-muted-foreground">Typical quick request: about {liveAvailability.quickCallMinutes} minutes. Normal booking and payment rules still apply.</p>}
            </div>
            {((Boolean(liveAvailability) && advisoryOn) || availabilityQueueOn) && (
              <AvailabilityQueueButton mentorId={id} availableNow={Boolean(liveAvailability)} advisoryEnabled={advisoryOn} takesAdvisory={takesAdvisory} quickCallMinutes={liveAvailability?.quickCallMinutes} />
            )}
          </div>
        </div>
      )}

      {advisoryOn && viewer && !isOwnProfile && takesAdvisory && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-l-4 border-primary/30 border-l-primary bg-accent p-4">
          {/* The advisory page's own icon, as a filled chip (8 Oct). */}
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
            <Compass className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-bold">Need private, practical guidance?</p>
            <p className="mt-1 text-sm text-foreground">Ask about career readiness, interviews or your own work. Never share confidential employer or client details.</p>
          </div>
          <Link href={`/advisory/new?partner=${mentor.userId}`} className="btn-primary whitespace-nowrap">Ask this {terms.advisor}</Link>
        </div>
      )}

      <SectionPanel tone="brand" icon={Activity} title="Track record">
      {/* Three across at every width — see the class page's stat row. */}
      <dl className="grid grid-cols-3 gap-2 sm:gap-3">
        <Stat label="Classes completed" value={String(mentor.sessionsCompleted)} />
        <Stat label="Learners taught" value={String(mentor.learnersTaught)} />
        <Stat
          label="Rating"
          value={mentor.ratingAvg !== null ? mentor.ratingAvg.toFixed(1) : "—"}
          note={
            mentor.ratingVisible
              ? `${mentor.ratingCount} ratings`
              // Short, so the card lines up with its neighbours on a phone; the
              // full reason is in the line under the row.
              : `${mentor.ratingCount} so far, shown at ${mentor.minRatings}`
          }
        />
      </dl>

      {isNew && (
        // Indigo tint, not urgent orange: orange is reserved for things that
        // EXPIRE (globals.css), and being new is information, not a warning
        // (3 Oct 2026 review).
        <p className="chip-brand mt-3">
          New {terms.partnerLower}
        </p>
      )}

      {isNew && (
        <p className="mt-2 text-sm text-foreground">
          Ratings show once there are {mentor.minRatings}.
        </p>
      )}

      {/*
        Abandonment is shown, not hidden, and not dressed up as neutral.
        A learner deciding whether to commit money is entitled to know that
        this {terms.partnerLower} has walked away from a session before.
      */}
      {mentor.abandonmentFlags > 0 && (
        <div className="card mt-4 border border-l-4 border-destructive/30 border-l-destructive bg-destructive/10 p-4">
          <p className="text-sm font-bold text-destructive">
            {mentor.abandonmentFlags} abandoned{" "}
            {mentor.abandonmentFlags === 1 ? "class" : "classes"}
          </p>
          <p className="mt-1 text-sm text-destructive">
            This {terms.partnerLower} has left {mentor.abandonmentFlags === 1 ? "a class" : "classes"} before
            delivery was complete. Worth weighing before you commit.
          </p>

          {/*
            ⚠️  THE DENOMINATOR, INSIDE THE SAME BOX AS THE NUMERATOR.
                This card used to end above, which meant "2 abandoned
                classes" read identically for somebody who has taught 3
                and somebody who has taught 200. Unfair to the second and
                useless to the reader.

                Put here rather than in its own section on purpose: a
                proportion shown somewhere else on the page does not
                correct an alarming number shown here.
          */}
          {mentor.reliability?.visible && (
            <p className="mt-3 border-t border-destructive/20 pt-3 text-sm text-destructive">
              <strong>
                {mentor.reliability.delivered} of {mentor.reliability.committed} classes delivered
              </strong>{" "}
              ({Math.round(mentor.reliability.reliabilityBps! / 100)}%).
            </p>
          )}
        </div>
      )}

      {/*
        A clean record is worth saying out loud, not just implying by the
        absence of a warning box — an empty space is not evidence.
      */}
      {mentor.abandonmentFlags === 0 && mentor.reliability?.visible && (
        <div className="card mt-4 border border-l-4 border-success/30 border-l-success bg-success/10 p-4">
          <p className="text-sm font-bold text-success">
            {mentor.reliability.delivered} of {mentor.reliability.committed} classes delivered
          </p>
          <p className="mt-1 text-sm text-success">
            No class abandoned after learners had committed.
          </p>
        </div>
      )}
      </SectionPanel>

      {upcoming.length > 0 && (
        // Marigold: seats still open, a group gathering for each class.
        <SectionPanel tone="forming" icon={CalendarDays} title="Upcoming classes">
          <div className="grid gap-3 sm:grid-cols-2">
            {upcoming.map((s) => <SessionCard key={s.id} session={s} verticalLabel={verticalLabel(config.verticals, s.verticalKey)} />)}
          </div>
        </SectionPanel>
      )}

      {reviews.length > 0 && (
        <SectionPanel
          tone="brand"
          icon={MessageSquareQuote}
          title="Reviews from attendees"
          description="Only learners who attended a completed class can review. Reviewers are not named."
        >
          <ul className="space-y-3">
            {reviews.map((r) => (
              <li key={r.id} className="card p-4">
                <p className="text-sm font-bold">
                  {"★".repeat(r.stars)}
                  <span className="text-muted-foreground">{"★".repeat(5 - r.stars)}</span>
                  {r.sessionTitle && (
                    <span className="ml-2 font-normal text-muted-foreground">{r.sessionTitle}</span>
                  )}
                </p>
                {r.review && <p className="mt-1 text-sm leading-relaxed">{r.review}</p>}
                {r.mentorReply && (
                  <div className="mt-3 rounded-lg border border-l-4 border-primary/20 border-l-primary bg-accent p-3">
                    <p className="text-xs font-semibold text-accent-foreground">{terms.partner}&rsquo;s reply</p>
                    <p className="mt-1 text-sm leading-relaxed text-foreground">{r.mentorReply}</p>
                  </div>
                )}
                {reviewModerationOn && (
                  <ReviewActions
                    ratingId={r.id}
                    showReplyForm={isOwnProfile && !r.mentorReply}
                    showReport={Boolean(viewer)}
                  />
                )}
              </li>
            ))}
          </ul>
          {/* Reviewers are not named (said in the description above). The
              rating is evidence about the mentor, not a public record of who
              attended what. */}
        </SectionPanel>
      )}
      </div>
    </div>
  );
}

/*
 * 7 Oct visual review: the evidence on this page is these three numbers, and
 * they read small and uneven. The number now leads at a size that carries,
 * the label sits under it, and the card is a column so the three line up
 * whatever wraps (`h-full` inside a stretched grid row).
 */
function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card flex h-full min-w-0 flex-col p-3 sm:p-4">
      <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1.5 text-2xl font-bold leading-none sm:text-3xl">{value}</dd>
      {note && <p className="mt-1.5 break-words text-xs leading-snug text-muted-foreground sm:text-sm">{note}</p>}
    </div>
  );
}
