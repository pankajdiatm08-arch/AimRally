import type { Metadata } from "next";
import { credentialForTrack } from "@/lib/mentors/credentialForTrack";
import Link from "next/link";
import { notFound } from "next/navigation";
import AdminVisibilityControl from "@/components/admin/AdminVisibilityControl";
import TermsEditor from "@/components/admin/TermsEditor";
import VisibilityControl from "@/components/sessions/VisibilityControl";
import BackLink from "@/components/common/BackLink";
import { backTarget } from "@/lib/nav/backTarget";
import SessionTime from "@/components/common/SessionTime";
import MilestoneProgress from "@/components/sessions/MilestoneProgress";
import { languageLabel } from "@/config/instruction";
import Questions from "@/components/sessions/Questions";
import PoolFaq from "@/components/faq/PoolFaq";
import { rupees } from "@/components/sessions/SessionCard";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { sellableState, unsellableNotice } from "@/lib/sessions/sellable";
import { classState, isRunningLive, CLASS_STATE_HINT, CLASS_STATE_LABEL } from "@/lib/sessions/classState";
import ChapterPicker from "./ChapterPicker";
import SessionActions from "./SessionActions";
import LateJoinPanel from "./LateJoinPanel";
import MentorControls from "./MentorControls";
import RecordingPlayer from "./RecordingPlayer";
import SectionPanel from "@/components/layout/SectionPanel";
import { PlayCircle } from "lucide-react";
import ReportSession from "./ReportSession";
import WaitlistButton from "./WaitlistButton";
import MaterialsPanel from "./manage/MaterialsPanel";
import { terms } from "@/config/terminology";
import { absoluteUrl, safeJsonLd } from "@/lib/seo/site";
import { brand } from "@/config/brand";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import InAppCallSection from "@/components/calls/InAppCallSection";
import Avatar from "@/components/media/Avatar";
import SeatFill from "@/components/sessions/SeatFill";
import { avatarUrlsFor } from "@/lib/media/service";
import RememberFieldSeen from "@/components/landing/RememberFieldSeen";
import { recordingDownloadsEnabledFor } from "@/lib/recording-downloads/flags";

export const dynamic = "force-dynamic";

/**
 * The states in which a class is still ahead of us and questions make
 * sense. `confirmed` means the learner floor was met — the class is going
 * ahead — so it belongs here beside `scheduled`, and omitting it is what
 * silently removed the question box. Named rather than inlined so the two
 * call sites below cannot drift apart again.
 */
const OPEN_FOR_QUESTIONS = ["scheduled", "confirmed"];

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const session = await store().sessions.summary(id);
  if (!session) return { title: "Class not found", robots: { index: false, follow: false } };
  const canonical = `/sessions/${id}`;
  return {
    title: session.title,
    description: session.description ?? `Join ${session.title} on ${brand.name}.`,
    alternates: { canonical },
    openGraph: {
      type: "website",
      url: canonical,
      title: session.title,
      description: session.description ?? undefined,
      /*
       * ⚠️  DECLARING `openGraph` WITHOUT `images` DROPS THE INHERITED ONE.
       *
       *     The root `opengraph-image.tsx` supplies a card for every page
       *     that does not override `openGraph`. This page overrode it to
       *     set a specific title — and by doing so silently removed the
       *     image, so every class link shared to WhatsApp, LinkedIn or
       *     Telegram previewed as a bare text row. Measured: `og:image`
       *     absent on `/sessions/<id>`, present on pages that set no
       *     openGraph at all.
       *
       *     A shared class link is the cheapest acquisition this product
       *     has — somebody vouching for a class to their own group — and
       *     an imageless preview is the version nobody taps.
       */
      images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: session.title }],
    },
  };
}

export default async function SessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ justFinished?: string }>;
}) {
  const { id } = await params;
  const { justFinished } = await searchParams;
  const data = store();

  const session = await data.sessions.summary(id);
  if (!session) notFound();
  const config = await getConfig();
  const eventJsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    "@id": `${absoluteUrl(`/sessions/${id}`)}#event`,
    name: session.title,
    description: session.description ?? undefined,
    startDate: session.scheduledAt,
    endDate: new Date(new Date(session.scheduledAt).getTime() + session.durationMinutes * 60_000).toISOString(),
    /**
     * ⚠️  ALWAYS ONLINE, BECAUSE A CLASS CANNOT BE ANYTHING ELSE.
     *
     *     This tested `session.mode === "in_person"`, but `SessionMode` is
     *     "video" | "audio" | "text" — every member online, and no
     *     in-person concept exists on `sessions` at all (nothing in the
     *     type, no column in any migration). In-person work is the separate
     *     offline-consulting feature with its own tables.
     *
     *     So the comparison was statically always false: the emitted value
     *     never changed, and removing the branch changes no output. What it
     *     removes is a conditional that reads as if in-person sessions are
     *     handled here. If they ever are, this is the line to revisit —
     *     deliberately, rather than by resurrecting a branch that never ran.
     */
    eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode",
    eventStatus: session.status === "cancelled"
      ? "https://schema.org/EventCancelled"
      : "https://schema.org/EventScheduled",
    url: absoluteUrl(`/sessions/${id}`),
  };

  const identity = await getIdentity();
  const isMentor = identity?.userId === session.mentorId;
  const viewerIsAdmin = Boolean(identity?.activeRoles.includes("admin"));
  /**
   * Mirrors the terminal-state refusal in migration 144. The server decides;
   * this only avoids rendering a form that could not possibly succeed.
   */
  const termsEditable = !["completed", "cancelled", "not_held", "mentor_no_show"]
    .includes(session.status);
  /**
   * 148. Same terminal-state rule as the terms: a finished class is the
   * record of what happened, and hiding it afterwards would rewrite what a
   * learner's own history says they attended. The flag governs whether the
   * choice exists at all.
   */
  const visibilityEditable = termsEditable && config.flags.enableSessionVisibility === true;
  const enrolled = identity ? await data.sessions.isParticipant(id, identity.userId) : false;
  const mentor = await data.mentors.publicProfile(session.mentorId);
  // A photograph only when one is approved AND `enableProfilePhotos` is on;
  // otherwise the lettermark, which is the normal case (CLAUDE.md).
  const mentorPhoto = mentor ? (await avatarUrlsFor([mentor.userId])).get(mentor.userId) ?? null : null;
  /*
   * ⚠️  THE CREDENTIAL FOR THIS CLASS'S TRACK, NOT THE HEADLINE ONE (9 Oct
   *     outside review). `verifiedTitle` is the partner's primary credential,
   *     so someone verified in BPSC and SSC showed "BPSC 2024 Mains
   *     Qualifier" on their SSC class. Publishing already requires a live
   *     credential in the class's own track (`assert_can_publish_in`, 129 /
   *     145), so the matching one exists for every real class; the headline
   *     is the fallback only for the open `general` track (and for seed rows
   *     inserted past that rule).
   */
  // The shared rule (`credentialForTrack`) — checkout, the receipt and the
  // live room use the same one, so no surface can say less than this page.
  const credential = credentialForTrack(mentor, session.verticalKey);
  const teachingCredential = credential.title;
  /*
   * ⚠️  THE SEAL ONLY FOR A CREDENTIAL THAT MATCHES THE CLASS (9 Oct spec).
   *     A BPSC seal on an SSC class claims a verification nobody made. The
   *     open `general` track takes any verified partner, so their headline
   *     credential stands there; elsewhere no match means no seal, and the
   *     line names the track they ARE verified in rather than implying this
   *     one. 260 refuses such a class going forward; the seed predates it.
   */
  const sealed = credential.sealed;
  const myRating = identity ? await data.sessions.myRating(id, identity.userId) : null;

  const participants = isMentor ? await data.sessions.participants(id) : [];
  const roster = await Promise.all(
    participants.map(async (p) => ({
      userId: p.userId,
      name: (await data.sessions.profileOf(p.userId))?.fullName ?? "Learner",
      attended: p.attended,
    }))
  );

  // The viewer's OWN seat, read directly. The roster above is loaded only for
  // the mentor, so deriving this from it marked every learner as absent and
  // hid the review form from people who had attended (final review F-02).
  const iAttended = enrolled && identity ? await data.sessions.attendedBy(id, identity.userId) : false;

  // F38. Fails quiet rather than closed: with the flag off the section is
  // simply absent, and a session page must not 500 because a cosmetic
  // feature is switched off (rule 7 — fail open on cosmetics).
  const questionsOn = await isEnabled("enableSessionQuestions");
  const questions = questionsOn ? await data.discovery.questions(id) : [];
  const preJoinOn = questionsOn && (await isEnabled("enablePreJoinQuestions"));
  /*
   * 201. Defaults ON, so this reads true unless an admin has switched it
   * off to require that every asker is named. The database enforces it —
   * this only decides whether the control is offered.
   */
  const anonymityAllowed = await isEnabled("enableAnonymousQuestions");
  const questionSettings = questionsOn
    ? await data.discovery.questionSettings(id)
    : { preJoinEnabled: false, maxOpenPerLearner: 2 };

  /*
   * 214 — the creator's outward FAQ. Server-rendered so a signed-out
   * visitor and a crawler both see it; absent, not broken, if the read
   * fails, because a class page that will not load is worse than a class
   * page with no FAQ.
   */
  const faq = config.flags.enablePoolFaq === true
    ? await data.faq.forParent({ sessionId: id }).catch(() => null)
    : null;

  // F31 waitlist — offered only when there is genuinely no seat. Showing
  // "join the waitlist" beside an available seat is just a worse button.
  const full = session.seatsLeft <= 0;
  const onWaitlist =
    identity && full ? (await data.waitlist.mine(id, identity.userId)) !== null : false;

  // ── Live delivery (029) ──
  const liveOn = await isEnabled("enableLiveSessions");
  const room = liveOn ? await data.liveDelivery.room(id) : null;
  const roomOpen = !!room?.openedAt && !room.closedAt;

  const chaptersOn = await isEnabled("enableChapterPurchase");
  const chapters = await data.liveDelivery.chapters(id);
  const myChapterRequest =
    identity && chapters.length > 0
      ? await data.liveDelivery.myChapterRequest(id, identity.userId)
      : null;

  const [recordingsOn, offlineLearningOn, recordingDownloadsEnabled] = await Promise.all([
    isEnabled("enableRecordings"),
    isEnabled("enableOfflineLearning"),
    // This section is a learner entitlement even when the same person also
    // has a mentor profile. Resolve the child flag for that workflow rather
    // than whichever role happens to be active in another tab.
    identity ? recordingDownloadsEnabledFor(identity.userId, "learner") : Promise.resolve(false),
  ]);
  const [materials, materialMilestones] = identity && (enrolled || isMentor)
    ? await Promise.all([
        data.materials.forSession(id).catch(() => []),
        data.disputes.milestones(id).catch(() => []),
      ])
    : [[], []];
  const sharedScratchpad = identity && (enrolled || isMentor)
    ? await data.learningFlow.scratchpad(id).catch(() => null)
    : null;

  // ── Late join (043) ── only relevant once the ordinary window has
  // passed, for a signed-in non-mentor who is not already in.
  const startsInFuture = new Date(session.scheduledAt).getTime() > Date.now();
  const lateJoinEnabled = await isEnabled("enableLateJoinRequests");
  /**
   * ⚠️  `scheduled && !startsInFuture` IS EXACTLY THE BROKEN STATE.
   *
   *     That pair means "under way" for a healthy class and "finished but
   *     never marked" for the one this whole fix is about — so late join,
   *     which is a PURCHASE path, was on offer for classes that had already
   *     ended. The end check is added below, once the parts are known.
   */
  const lateJoinCandidate =
    lateJoinEnabled && !isMentor && !!identity && !enrolled &&
    session.status === "scheduled" && !startsInFuture;
  const myJoinRequest =
    lateJoinCandidate && identity ? await data.joinWindows.mine(id, identity.userId).catch(() => null) : null;

  // ── Milestones (029 priced them, 119 made them buyable) ──
  // The window is fetched whenever this class HAS parts, not only in the
  // late-join case: the bar states whether joining is open either way, and
  // "started, and the door is shut" is exactly what a learner needs told.
  const milestones = await data.liveDelivery.chapterPlan(id).catch(() => []);
  // `lateJoinCandidate`, not `showLateJoin`: the window is needed to decide
  // what the milestone bar says, and that is true whether or not the class
  // turns out to still be sellable.
  const joinWindow = (lateJoinCandidate || milestones.length > 0)
    ? await data.joinWindows.forSession(id).catch(() => null)
    : null;
  const joinWindowOpen = Boolean(
    joinWindow &&
    Date.parse(joinWindow.opensAt) <= Date.now() &&
    Date.parse(joinWindow.closesAt) >= Date.now()
  );
  // Before it starts, choosing your parts needs nobody's permission — the
  // window only governs joining a class already under way (119).
  const milestonesJoinable = startsInFuture || joinWindowOpen;

  /**
   * ⚠️  IS THERE ANYTHING LEFT TO BUY? ASK BEFORE RENDERING ANY PRICE.
   *
   *     A class whose every part has finished was still showing "Seats left",
   *     "will run" and its full sticker price, because `MilestoneProgress`
   *     knew the parts were done and this page never asked. Both were
   *     internally consistent; the contradiction lived between them, which is
   *     why every test of either passed.
   *
   *     Computed AFTER `milestones` is loaded, because the parts are what
   *     make a class outlast its own `duration_minutes`. Migration 186 is the
   *     authority — it refuses the order — and this is the page agreeing with
   *     it rather than offering a purchase the server will reject.
   */
  const sellable = sellableState({
    scheduledAt: session.scheduledAt,
    durationMinutes: session.durationMinutes,
    status: session.status,
    // 191/classState: seats are part of "can this be bought". Without it the
    // page offers a purchase on a full class and the server answers
    // SESSION_FULL — a button that errors, which the learner discovers.
    seatsLeft: session.seatsLeft,
    milestones,
  });
  const notice = sellable.reason ? unsellableNotice(sellable.reason) : null;

  // Late join is a purchase, so it follows the same rule as every other one.
  const showLateJoin = lateJoinCandidate && sellable.sellable;

  /**
   * The state a learner reads, from one shared function — the same one the
   * cards and the search facets use. Two surfaces deriving this separately
   * is precisely how "11 seats left · will run" appeared on a class that had
   * already run.
   */
  const stateInput = {
    scheduledAt: session.scheduledAt,
    durationMinutes: session.durationMinutes,
    status: session.status,
    seatsLeft: session.seatsLeft,
    milestones,
  };
  const state = classState(stateInput);
  /**
   * ⚠️  "JOIN, IT IS LIVE" COMES FROM THE SAME RULE AS THE STATE ABOVE.
   *
   *     The room record alone was the test, and completing a class does not
   *     close its room, so a finished class showed "This class has finished"
   *     and "Join — the class is live now" together (final review F-03, a QA
   *     capture). `isRunningLive` and `classState` share one overrun
   *     allowance, so the page cannot say both.
   */
  const roomLive = isRunningLive({ ...stateInput, roomOpen });
  const partsRemaining = milestones.filter(
    (m) => Date.parse(m.endsAt) > Date.now()
  ).length;

  // ── I4 series (032) ── OFF by default: with the flag off this occurrence
  // is indistinguishable from an ordinary class, which is the point of
  // shipping the feature gated rather than merely hidden.
  const seriesOn = await isEnabled("enableSeries");
  /*
   * ⚠️  THE SAME SWITCH THE CHECKOUT OBEYS, READ HERE TOO (8 Oct, owner's
   *     screenshots). With payments off, "See price and pay", "Buy seats"
   *     and "See what is left to pay" all led to "This class cannot be paid
   *     for right now" — three doors to one refusal. Fails closed like every
   *     flag read: unreadable means not open.
   */
  const paymentsOpen = await isEnabled("enablePayments");
  // 252: a signed-out visitor on a shared class link has told us their track.
  const rememberField = !identity && (await isEnabled("enableLandingFieldChoice"));
  const series =
    seriesOn && session.seriesId ? await data.community.seriesSummary(session.seriesId) : null;
  // Buying "the rest of the series" only means something distinct from the
  // ordinary single-class path when it actually covers more than this one
  // class, and only when there is something to pay.
  const canBuyRemainingSeries =
    series !== null && series.remaining > 1 && series.pricePaise > 0 && !isMentor && Boolean(identity);

  const back = await backTarget({ href: "/discover", label: "Back to Discover" });

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/*
        Returns to wherever the visitor actually came from, and to Discover
        when they arrived directly. A class is reachable from Discover,
        Search, For You, the landing page, a campaign, a notification and the
        learner's own progress, and it used to say "Back to browsing" to all
        of them — naming an activity that appears nowhere in the interface.
        See `backTarget` for what it refuses to trust.
      */}
      <BackLink href={back.href} label={back.label} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(eventJsonLd) }}
      />
      {/*
        ⚠️  THE CLASS PAGE WAS THE FLATTEST SURFACE IN THE PRODUCT, AND
            NOTHING NEW WAS NEEDED TO FIX IT.

            Measured across the seven surfaces an external review named:
            Landing, Search, Discover and the partner profile already carry
            `domain-art` and `data-domain` (24-60 occurrences each). Pool,
            Demand Feed and this page carried **zero** — plain `.card` and
            nothing else. So the "increase visual richness" note was really
            "three surfaces never adopted the system the other four use".

            This is the same band Discover's cards use, at the same height,
            from the same `inferDomainFamily` + per-vertical hue. **No new
            token, no palette change, no new component** — which is the
            whole point: the brief was explicitly "do not redesign the
            palette", and inventing a treatment here would have made a
            fifth visual language rather than removing the gap.

            Finance, admin and trust stay plain on purpose and are asserted
            to stay plain — see `probe:visual-liveness`.
      */}
      {/*
        ⚠️  8 Oct: THE PERSON, NOT A PASTEL BAND WITH CIRCLES.

            The design-system brief and its outside review both named the
            gradient band as exactly the decoration the system removes, and
            the page where people decide whether to pay showed no face and
            no seats — the partner was a text link. So the header is one
            card: the track as the same thin rule the cards carry (clipped by
            the card's corners, which is what made a bare strip look broken
            before), the title and price, then the partner's face with the
            seal and their credential in full, then the seats.
      */}
      {rememberField && <RememberFieldSeen trackKey={session.verticalKey} from="class" />}
      <header className="card overflow-hidden p-0">
        <DomainArtwork
          verticalKey={session.verticalKey}
          verticalLabel={verticalLabel(config.verticals, session.verticalKey)}
          category={config.verticals.find((v) => v.key === session.verticalKey)?.category ?? null}
          rule
        />
        <div className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">{verticalLabel(config.verticals, session.verticalKey)}</p>
          <h1 className="mt-2 text-3xl font-bold leading-tight">{session.title}</h1>
        </div>
        {/*
          ⚠️  NO PRICE ON SOMETHING THAT IS NOT FOR SALE.

              A sticker price beside "this class has finished" is an
              invitation to try to pay, and the trigger in 186 will refuse it.
              The historical price is struck from the header rather than
              struck THROUGH: a line-through price reads as a discount.
        */}
        {!sellable.sellable ? (
          <span className="rounded-full border border-border bg-muted px-3 py-1 text-sm font-semibold text-muted-foreground">
            Not for sale
          </span>
        ) : session.free ? (
          // Plain, like the price it replaces and like the cards (SessionCard):
          // green means a state that changed, and "free" is not one.
          <span className="amount text-xl">Free</span>
        ) : (
          <span className="text-xl font-bold">{rupees(session.pricePaise)}</span>
        )}
      </div>

      {mentor && (
        /* One link to the profile: face (sealed — a public partner is a
           verified one by definition, `get_public_mentor` 404s otherwise),
           name, and the credential on its own line, never truncated. */
        <Link
          href={`/mentors/${mentor.userId}`}
          className="group mt-4 flex items-center gap-3 rounded-xl border border-border bg-accent/40 p-3 transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <Avatar
            name={mentor.fullName ?? terms.partner}
            userId={mentor.userId}
            size="lg"
            verified={sealed}
            verifiedTitle={sealed ? teachingCredential ?? mentor.verifiedTitle : null}
            imageUrl={mentorPhoto}
          />
          <span className="min-w-0">
            <span className="block text-xs text-muted-foreground">Taught by</span>
            <span className="block font-bold group-hover:text-primary group-hover:underline">
              {mentor.fullName ?? terms.partner}
            </span>
            {teachingCredential && (
              <span className="block text-sm text-muted-foreground">
                {sealed ? teachingCredential : `Verified elsewhere: ${teachingCredential}`}
              </span>
            )}
          </span>
        </Link>
      )}

      {/* The seats, while there are seats to sell — the same row as the
          cards, so the class and its card describe one count one way. */}
      {sellable.sellable && (session.capacity ?? 0) > 0 && (
        <SeatFill
          className="mt-4"
          enrolled={session.enrolledCount}
          capacity={session.capacity ?? 0}
          floor={session.floorLearners}
          meetsFloor={session.meetsFloor}
        />
      )}
        </div>
      </header>

      {/*
        ⚠️  THE CONFIRMATION COMES BEFORE THE INVENTORY, NOT AFTER IT.

            This banner used to render inside `SessionActions`, near the
            bottom. So the page a learner lands on straight after paying
            ₹1,299 read, in order: four stat cards of equal weight (When /
            Joined / Seats left / Status), a "Paying for someone else?"
            control, a button offering **"Buy the remaining 2 classes for
            ₹2,598"** — and only then, in small text, "You're booked."

            Two things wrong with that, and neither is about colour:

            · The single fact they came for — the money worked, the seat is
              theirs — was the seventh element down and set smaller than
              "SEATS LEFT 11".
            · The loudest actionable element on a just-paid screen was
              ANOTHER PURCHASE. At best that is tactless; at worst it reads
              as "the payment did not go through, pay again", which is the
              exact fear a confirmation exists to kill.

            "STATUS: Open · seats available" compounds it: after booking,
            the status a person wants is THEIRS, not the class's remaining
            inventory.

            Measured as the quietest money screen in the set — 5.9-6.9%
            vivid against 30% on checkout — but the metric was a symptom.
            The defect was hierarchy, and moving four lines fixes it.
      */}
      {/*
        ⚠️  NO `role="status"` ON THIS BANNER. I added one and it broke the
            `prejoin-question` journey within the hour: that journey collects
            every `[role="alert"], [role="status"], .text-destructive` on the
            page after posting and asserts the set is EMPTY, so this banner
            read as "the app refused the question".

            The journey was right and the attribute was wrong. `status` is an
            ARIA LIVE REGION — for something that CHANGES after load, like a
            save result or a count ticking up. This is static server-rendered
            content: a screen reader meets it in document order like any other
            paragraph, and marking it live invites announcements at unrelated
            moments.
      */}
      {/* ⚠️  GREEN ONLY ONCE IT WILL RUN (outside review, 9 Oct): a green
          "You're booked" on a class still short of its minimum read as
          confirmed. Below the minimum it is the forming colour and says what
          is still needed, and what happens if it never gets there. */}
      {identity && enrolled && (state === "open" || state === "full") && (
        session.meetsFloor ? (
          <p className="notice-success mt-4 p-4 text-base font-bold">
            You&rsquo;re booked. You will be reminded before it starts.
            {session.free && <span className="font-normal"> Free, nothing to pay.</span>}
          </p>
        ) : (
          <p className="mt-4 rounded-xl border border-l-4 border-forming-deep/40 border-l-forming-deep bg-forming-tint p-4 text-base text-foreground" data-booked-forming>
            <strong>You&rsquo;re booked.</strong> This class needs{" "}
            {Math.max(1, session.floorLearners - session.enrolledCount)} more{" "}
            {Math.max(1, session.floorLearners - session.enrolledCount) === 1 ? "learner" : "learners"} to run.
            {session.free ? " If it does not run, nothing changes for you." : " If it does not run, your money comes back in full."}
          </p>
        )
      )}

      {/* `whitespace-pre-line`: a class made from a pool carries "Plan agreed
          with the group: …" on its own lines (265), and a plain paragraph
          ran the plan into one block. Text only — never rendered as HTML. */}
      {session.description && (
        <p className="mt-4 whitespace-pre-line text-content leading-relaxed">{session.description}</p>
      )}

      {/*
        Migration 144, staff half. Deliberately NOT on /manage: that page is
        owner-only — it rejects anybody who is not this class's partner — so
        an admin could never reach a control placed there. The owner's own
        title/description editor lives on /manage; the terms live here,
        where staff can actually see the class.
      */}
      {/* Staff can restrict a class the partner no longer can — the case the
          partner's own control refuses once seats are sold. Not gated by
          `enableSessionVisibility`: that flag governs whether PARTNERS get
          the choice, and a complaint does not wait on a rollout. */}
      {viewerIsAdmin && termsEditable && (
        <div className="mt-6">
          <AdminVisibilityControl
            entityType="session"
            entityId={id}
            current={session.visibility}
            seatsSold={Math.max(0, (session.capacity ?? 0) - session.seatsLeft)}
          />
        </div>
      )}

      {viewerIsAdmin && termsEditable && (
        <div className="mt-6">
          <TermsEditor
            kind="session"
            id={id}
            currentVertical={session.verticalKey}
            currentPaise={session.pricePaise}
            verticals={config.verticals.map((v) => ({ key: v.key, label: v.label }))}
            seatsHeld={Math.max(0, (session.capacity ?? 0) - session.seatsLeft)}
          />
        </div>
      )}

      {/* The partner's own control, next to the class it governs rather than
          buried in /manage — "who can see this" is a question people ask
          while looking at the thing, and a private batch that is one click
          from the class page is a batch somebody will actually make private.
          Flag-gated: with the control off, every class stays as it is. */}
      {isMentor && visibilityEditable && (
        <VisibilityControl
          sessionId={id}
          current={session.visibility}
          seatsSold={Math.max(0, (session.capacity ?? 0) - session.seatsLeft)}
        />
      )}

      <div className="card mt-6 p-5">
        <p className="eyebrow">When</p>
        {/* The only component that renders an instant — shows the session's
            canonical zone AND the viewer's, always. */}
        <div className="mt-1 text-sm">
          <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />
        </div>
        {/* `mode` here is the delivery format (video/audio/text) and the
            language is the medium of instruction — two different things,
            which is exactly why the language is not called a "mode".
            Spaced items, not a "·" run, and the mode as a word (8 Oct). */}
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
          <span>{session.durationMinutes} minutes</span>
          <span>{{ video: "Video", audio: "Audio", text: "Text" }[session.mode] ?? session.mode}</span>
          <span>{languageLabel(session.language)}</span>
        </p>
      </div>

      {/* ── The milestone bar, directly under the class itself: what this is
          made of, where it has got to, and what joining from here costs.
          Width carries duration, colour carries state, and the action lives
          on the bar rather than behind a page (029 + 119). ── */}
      {milestones.length > 0 && (
        <MilestoneProgress
          sessionId={id}
          milestones={milestones}
          canonicalTz={session.timezone}
          wholePricePaise={session.pricePaise}
          joinable={!isMentor && !!identity && session.status !== "completed" && session.status !== "cancelled"}
          alreadyIn={enrolled}
          windowOpen={milestonesJoinable}
          windowClosesAt={joinWindow?.closesAt ?? null}
          // The server's clock, so the bar's first client render matches this
          // HTML exactly. See the note beside `now` in MilestoneProgress.
          nowIso={new Date().toISOString()}
        />
      )}

      {/*
        ⚠️  SEATS AND "WILL RUN" ARE STATEMENTS ABOUT A FUTURE CLASS.
            Shown on a finished one they are not merely useless, they are
            false — "11 seats left · will run" about something that ran last
            week. The stats are replaced rather than dimmed, because a
            greyed-out seat count still reads as a seat count.
      */}
      {notice ? (
        <div role="status" className="card mt-4 border-border p-4">
          <p className="font-bold">{notice.heading}</p>
          <p className="mt-1 text-sm text-muted-foreground">{notice.detail}</p>
          <p className="mt-2 text-xs text-muted-foreground">
            Finished <SessionTime utc={sellable.endsAt.toISOString()} canonicalTz={session.timezone} />
          </p>
        </div>
      ) : (
        // Three across at every width (3 Oct 2026 design pass). Stacked on a
        // phone, three short numbers took a full screen of height between
        // the price and the booking controls; side by side they read as one
        // glance, and the notes wrap inside their own column.
        /*
          ⚠️  "2 OF 12" ONCE (9 Oct outside review). The header's seat row
              already says "2 of 12 joined", so while it is drawn the
              "Joined" stat repeated it in the same breath; it now appears
              only when there is no seat row. "Seats left 10 / will run" read
              as one odd phrase, so the note is a sentence.
        */
        <dl className={`mt-4 grid gap-2 sm:gap-3 ${sellable.sellable && (session.capacity ?? 0) > 0 ? "grid-cols-2" : "grid-cols-3"}`}>
          {!(sellable.sellable && (session.capacity ?? 0) > 0) && (
            <Stat label="Joined" value={String(session.enrolledCount)} note={`of ${session.capacity}`} />
          )}
          {/*
            ⚠️  A SEAT COUNT ON A PART-FINISHED PROGRAMME NEEDS QUALIFYING.

                "10 seats left" on a five-part course that is three parts in
                is true and misleading in the same breath: what is on sale is
                the REMAINDER, at the remaining price. Saying which is the
                difference between a learner thinking they missed nothing and
                knowing exactly what they are buying.
          */}
          {/*
            ⚠️  AND CAPACITY IS NOT VIABILITY. "SEATS LEFT 11 · needs 2"
                put two different quantities in one statistic and invited
                the reading "11 left, of which 2 are needed". Reported from
                the screenshot set.

                Seats left is how many more can buy. The floor is how many
                must buy for it to run at all. The second only matters
                while it is unmet, so it is stated as a shortfall and only
                then.
          */}
          <Stat
            label="Seats left"
            value={String(session.seatsLeft)}
            note={
              partsRemaining > 0 && partsRemaining < milestones.length
                ? `for the remaining ${partsRemaining} of ${milestones.length} parts`
                : session.meetsFloor
                  ? `of ${session.capacity}. Enough have joined, so it will run.`
                  : `of ${session.capacity}. ${Math.max(0, session.floorLearners - session.enrolledCount)} more needed to run.`
            }
          />
          {/*
            The DERIVED state, not the database column. `status` is what the
            mentor and the sweeps last wrote and is routinely `scheduled` for
            a class that has already run — which is the defect 186 exists for.
          */}
          <Stat
            label="Status"
            value={CLASS_STATE_LABEL[state]}
            note={CLASS_STATE_HINT[state]}
          />
        </dl>
      )}

      {/* ⚠️  ABOVE the join controls, because if the room is open right now
          then joining it is the only thing anybody on this page wants. */}
      {roomLive && (isMentor || enrolled) && (
        <Link
          href={`/sessions/${id}/live`}
          className="btn-primary mt-6 flex w-full items-center justify-center gap-2"
        >
          <span className="inline-block h-2 w-2 rounded-full bg-card" aria-hidden />
          {isMentor ? "Back into your live room" : "Join — the class is live now"}
        </Link>
      )}

      {isMentor && (
        <div className="mt-6 flex flex-wrap gap-3">
          {liveOn && !roomLive && session.status !== "completed" && session.status !== "cancelled" && (
            <Link href={`/sessions/${id}/live`} className="btn-ghost">Open the live room</Link>
          )}
          {/* F1/F2/F3 all live behind one link, because a mentor weighing
              "move it or cancel it" needs both in front of them. */}
          <Link href={`/sessions/${id}/manage`} className="btn-ghost">
            Manage — move, cancel, files
          </Link>
        </div>
      )}

      {/* F4. Only where it applies: a paid session with seats left, offered
          to somebody who is not the mentor — and only while there is still
          something to buy (186). */}
      {!isMentor && identity && !session.free && session.seatsLeft > 0 &&
        sellable.sellable && session.status === "scheduled" && paymentsOpen && (
          <Link href={`/sessions/${id}/seats`} className="btn-ghost mt-4 inline-flex text-sm">
            Paying for someone else? Buy seats
          </Link>
        )}

      {/* I4. Purely informational once the series has nothing left worth
          buying as a block (the last class, or a free one) — the badge still
          shows, but no separate purchase path is offered for it. */}
      {series && (
        <div className="card mt-4 p-4 text-sm">
          {/* "Class", never "Part": a class can have PARTS of its own (the
              numbered path above), and "Part 1 of 5 · weekly series" beside
              "5 parts" said two different things with one word (9 Oct). */}
          <p className="font-semibold">
            Class {session.seriesIndex ?? "?"} of {series.occurrences} in a {series.cadence} series
          </p>
          {canBuyRemainingSeries ? (
            <>
              {/*
                ⚠️  THIS NO LONGER QUOTES A TOTAL, BECAUSE IT CANNOT KNOW ONE.
​
                    `series.remaining` comes from the `series_summary` RPC,
                    which counts classes in the SERIES that have not been
                    held. It has no viewer context, so it cannot subtract
                    the ones this learner already owns.
​
                    The old CTA multiplied it by the unit price and rendered
                    **"Buy the remaining 2 classes for ₹2,598"** — on part 2
                    of 2, to somebody already booked on part 1, under a
                    green "You're booked" banner. A learner reads that as
                    being charged twice for a class they have paid for, on
                    the screen that just told them the payment worked.
​
                    The checkout DOES know, and already says it correctly:
                    "1 of these 2 classes is already paid for. You are
                    charged only for the 1 class still owed — nothing is
                    charged twice." So the fix is to stop asserting the
                    number here and let the screen that can compute it do
                    the arithmetic. Under-charging rather than over-charging
                    made this a trust and conversion defect rather than a
                    financial one, which is why no money probe caught it —
                    they all assert the CHARGE, and the charge was right.
              */}
              <p className="mt-1 text-muted-foreground">
                This series has {series.remaining} class
                {series.remaining === 1 ? "" : "es"} still to run, at{" "}
                {rupees(series.pricePaise)} each. You are only charged for the
                ones you have not already bought.
              </p>
              {paymentsOpen && (
                <Link
                  href={`/series/${session.seriesId}/checkout`}
                  className="btn-ghost mt-3 inline-flex"
                >
                  See what is left to pay
                </Link>
              )}
            </>
          ) : (
            <p className="mt-1 text-muted-foreground">
              Cancelling or joining one class in this series never affects the others.
            </p>
          )}
        </div>
      )}

      <SessionActions
        sessionId={session.id}
        status={session.status}
        /*
         * ⚠️  THE DERIVED STATE, NOT THE RAW COLUMN.
         *
         *     "Your seat is booked" was gated on `status === "scheduled"`.
         *     The seeded free class is `confirmed` — a real and ordinary
         *     status — so an enrolled learner was shown "Joined 2 of 10 ·
         *     Seats left 8" and never told THEY were in. Reported from the
         *     screenshot set, and it is the same mistake as the card's:
         *     reading `status` where `classState` is the answer.
         */
        classState={state}
        free={session.free}
        paymentsOpen={paymentsOpen}
        enrolled={enrolled}
        isMentor={isMentor}
        signedIn={Boolean(identity)}
        full={session.seatsLeft <= 0}
        canRate={session.status === "completed" && iAttended && !myRating}
        alreadyRated={Boolean(myRating)}
        startsInFuture={startsInFuture}
        justFinished={justFinished === "1"}
      />
      <InAppCallSection sessionId={session.id} />

      {showLateJoin && (
        <LateJoinPanel
          sessionId={session.id}
          window={joinWindow}
          myRequest={myJoinRequest}
          paymentRequired={!session.free}
          timezone={session.timezone}
          nowIso={new Date().toISOString()}
        />
      )}

      {isMentor && (
        <MentorControls
          sessionId={session.id}
          status={session.status}
          startsInFuture={new Date(session.scheduledAt).getTime() > Date.now()}
          roster={roster}
        />
      )}

      {/* F31. Only when full, and only for someone not already holding a
          seat — offering a waitlist to a person who is enrolled reads as
          though their seat is in doubt. */}
      {identity && !isMentor && !enrolled && full && session.status === "scheduled" && (
        <WaitlistButton sessionId={session.id} alreadyOn={onWaitlist} />
      )}

      {/* F33. Available to participants only: a report from somebody with
          no connection to the session is noise the safety queue pays for. */}
      {identity && !isMentor && enrolled && (
        <ReportSession sessionId={session.id} mentorId={session.mentorId} />
      )}

      {/* Chapters. Shown to everyone as a syllabus even with purchase off —
          "what is in this session" is useful regardless, and hiding the
          list would remove information rather than a control. */}
      {chapters.length > 0 && (
        chaptersOn && identity && !isMentor && !enrolled ? (
          <ChapterPicker
            sessionId={session.id}
            chapters={chapters}
            wholePricePaise={session.pricePaise}
            disclosePartsTotal={milestones.length === 0}
            initialSelection={myChapterRequest?.chapterIds ?? []}
            quotedAmountPaise={
              myChapterRequest?.status === "quoted" ? myChapterRequest.amountPaise : null
            }
          />
        ) : (
          /*
           * ⚠️  THE SAME SYLLABUS TWICE ON ONE PAGE.
           *
           *     `MilestoneProgress` above already renders every part with
           *     its state, its duration and its price — that is the whole
           *     reason it exists. This section then listed the titles and
           *     durations again, a few hundred pixels lower. Reported from
           *     the screenshot set, and it is not merely redundant: two
           *     renderings of one list are two things to keep true, which
           *     is the divergence `classState` and `poolStage` were both
           *     introduced to end.
           *
           *     Kept as a `<details>` rather than deleted, because when
           *     there are NO milestones this is the only place the
           *     chapter breakdown appears, and because a learner deciding
           *     on a long course does want the flat list somewhere.
           *     Collapsed when the timeline is already showing it.
           */
          /*
           * ⚠️  9 Oct: the timeline is now a numbered path that names every
           *     part with its time, length and price, so with milestones this
           *     third listing ("All parts as a list") is gone. Without them it
           *     is still the only syllabus on the page, and stays.
           */
          milestones.length > 0 ? null :
          <details className="card mt-6 p-5" open={milestones.length === 0}>
            <summary className="cursor-pointer font-bold">
              {/* Not the timeline's own heading again: two sections titled
                  "What this class covers" on one page read as a duplicate. */}
              {milestones.length > 0 ? "All parts as a list" : "What this class covers"}
              {milestones.length > 0 && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {chapters.length} part{chapters.length === 1 ? "" : "s"} · the timeline above shows their state
                </span>
              )}
            </summary>
            <ol className="mt-3 space-y-2 text-sm">
              {chapters.map((c) => (
                <li key={c.id} className="flex justify-between gap-3">
                  <span>{c.title}</span>
                  <span className="whitespace-nowrap text-muted-foreground">
                    {c.durationMinutes} min
                  </span>
                </li>
              ))}
            </ol>
            {!chaptersOn && (
              <p className="mt-3 text-xs text-muted-foreground">
                You join the whole class, not single chapters.
              </p>
            )}
          </details>
        )
      )}

      {identity && enrolled && (materials.length > 0 || materialMilestones.length > 0) && (
        <div className="mt-8">
          <MaterialsPanel
            sessionId={id}
            milestones={materialMilestones}
            materials={materials}
            outstandingIds={data.materials.outstanding(materialMilestones, materials).map((item) => item.id)}
            isMentor={false}
            offlineEnabled={offlineLearningOn}
            offlineOwnerId={identity.userId}
            startsAt={session.scheduledAt}
            endsAt={sellable.endsAt.toISOString()}
            timezone={session.timezone}
            nowIso={new Date().toISOString()}
            parts={milestones.map((p) => ({ id: p.id, startsAt: p.startsAt, endsAt: p.endsAt }))}
          />
        </div>
      )}

      {sharedScratchpad?.body.trim() && (
        <section className="card mt-8 p-5">
          <p className="eyebrow">Shared session notes</p>
          <h2 className="mt-1 text-lg font-bold">Scratchpad from this class</h2>
          <pre className="mt-3 whitespace-pre-wrap break-words rounded-xl border border-border bg-muted/30 p-4 font-sans text-sm leading-relaxed">{sharedScratchpad.body}</pre>
          <p className="mt-2 text-xs text-muted-foreground">Version {sharedScratchpad.version}. These notes stay readable after editing closes.</p>
        </section>
      )}

      {/* Recording. Offered to attendees; the component itself is what
          discovers whether there is one they may see. */}
      {recordingsOn && session.status === "completed" && enrolled && identity && (
        <SectionPanel tone="brand" icon={PlayCircle} title="Recording" className="mt-8">
          <RecordingPlayer
            sessionId={session.id}
            viewerId={identity.userId}
            recordingDownloadsEnabled={recordingDownloadsEnabled}
          />
        </SectionPanel>
      )}

      {/**
        * ⚠️  `confirmed` COUNTS, AND LEAVING IT OUT SWITCHED QUESTIONS OFF
        *     THE MOMENT A CLASS SUCCEEDED.
        *
        *     Both conditions tested `status === "scheduled"` only.
        *     `confirmed` is the state a session reaches when its learner
        *     FLOOR IS MET — still in the future, usually with seats free,
        *     and the point at which the class is definitely going ahead. So
        *     the composer disappeared exactly when learners have most
        *     reason to ask something, and exactly when a prospective joiner
        *     most wants to ask before committing.
        *
        *     Found by opening the page as an enrolled learner and noticing
        *     there was no textarea at all. Invisible to the whole suite:
        *     the flags were on, the component was mounted, the API worked,
        *     and every unit test passed.
        *
        *     This is the SECOND time this exact pair has been wrong here.
        *     `enrol()` accepted only `scheduled` too — see
        *     `src/lib/sessions/enrol.test.ts`, "A class must not stop taking
        *     learners the moment it succeeds". Same oversight, different
        *     file. Everything else in the codebase treats
        *     (scheduled, confirmed) as one pair.
        */}
      {/*
        214. ABOVE the inward-facing questions panel, deliberately. This
        one is the creator answering a stranger in advance; the one below
        is learners asking. A visitor deciding whether to join should meet
        the answers before the questions.
      */}
      {faq && <PoolFaq endpoint={`/api/sessions/${session.id}/faq`} initial={faq} />}

      {questionsOn && (
        <Questions
          sessionId={session.id}
          questions={questions}
          canAsk={enrolled && OPEN_FOR_QUESTIONS.includes(session.status)}
          canAskPreJoin={
            preJoinOn && questionSettings.preJoinEnabled &&
            !!identity && !enrolled && !isMentor &&
            OPEN_FOR_QUESTIONS.includes(session.status)
          }
          signedIn={!!identity}
          isPartner={isMentor}
          preJoinEnabled={questionSettings.preJoinEnabled}
          maxOpenPerLearner={questionSettings.maxOpenPerLearner}
          anonymityAllowed={anonymityAllowed}
        />
      )}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card min-w-0 p-3 sm:p-4">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-lg font-bold capitalize">{value}</dd>
      <p className="break-words mt-0.5 text-sm leading-snug text-muted-foreground">{note}</p>
    </div>
  );
}
