import Link from "next/link";
import { credentialForTrack } from "@/lib/mentors/credentialForTrack";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import SessionTime from "@/components/common/SessionTime";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store, type Milestone, type PublicMentorProfile } from "@/lib/db";
import Avatar from "@/components/media/Avatar";
import { avatarUrlsFor } from "@/lib/media/service";
import { mintLiveJoin } from "@/lib/live/access";
import DeviceCheck from "./DeviceCheck";
import LiveRoom from "./LiveRoom";
import RecordingControl from "./RecordingControl";
import OpenRoomButton from "./OpenRoomButton";
import FinishStaleClassButton from "./FinishStaleClassButton";
import WaitingForRoom from "./WaitingForRoom";
import LowBandwidthControl from "./LowBandwidthControl";
import OpenExternalMeetingButton from "./OpenExternalMeetingButton";
import ClassTimeGuard from "./ClassTimeGuard";
import ExternalJoinControls from "./ExternalJoinControls";
import { terms } from "@/config/terminology";
import { classState, isRunningLive, liveRoomExpiresAt } from "@/lib/sessions/classState";
import { materialState } from "@/lib/sessions/materialState";

export const metadata = { title: "Live class" };
export const dynamic = "force-dynamic";

/**
 * The room, server-rendered with its first payload already in it.
 *
 * The client polls afterwards, but the first paint is complete — arriving
 * at a live session and seeing an empty chat that fills in a moment later
 * reads as a broken room, and a learner who is already unsure whether they
 * are in the right place will leave.
 */
export default async function LiveSessionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in to join</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          A live room is only open to the people on the class.
        </p>
        <Link href={`/login?next=/sessions/${id}/live`} className="btn-primary mt-5 inline-flex">
          Sign in
        </Link>
      </div>
    );
  }

  const data = store();
  const session = await data.sessions.summary(id);
  if (!session) notFound();

  const isMentor = session.mentorId === identity.userId;
  const enrolled = await data.sessions.isParticipant(id, identity.userId);

  if (!isMentor && !enrolled) {
    // Not a 404: the session is publicly listed, so pretending it does not
    // exist would be a worse lie than saying they are not on it.
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">You are not on this class</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Take a seat and you can join the room when it opens.
        </p>
        <Link href={`/sessions/${id}`} className="btn-primary mt-5 inline-flex">
          See the class
        </Link>
      </div>
    );
  }

  const [liveSessionsEnabled, externalHandoffEnabled, classTimeGuardEnabled, room] = await Promise.all([
    isEnabled("enableLiveSessions"),
    isEnabled("enableExternalMeetingHandoff"),
    isEnabled("enableClassTimeGuard"),
    data.liveDelivery.room(id),
  ]);
  const activeExternalRoom = Boolean(room?.provider === "external" && room.openedAt && !room.closedAt);

  if (!liveSessionsEnabled && !externalHandoffEnabled && !activeExternalRoom) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">This class has no room here</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          It still runs — your {terms.partnerLower} will say how to join.
        </p>
        <Link href={`/sessions/${id}`} className="btn-primary mt-5 inline-flex">
          Back to the class
        </Link>
      </div>
    );
  }

  // This returns only provider/host/version/open/time-limit metadata. The
  // actual meeting URL has no server-component read path. A mentor may read
  // this safe state while a rollout is paused so they cannot accidentally
  // open a second, native room for a configured class.
  const externalDelivery = await (
    externalHandoffEnabled || isMentor || activeExternalRoom
      ? data.externalDelivery.status(id).catch(() => null)
      : Promise.resolve(null)
  );
  const externalConfigured = externalDelivery?.configured === true;
  // Face and seal in the header. Never fatal — the room is the point, the
  // face is context — and a photograph only through `avatarUrlsFor`, which is
  // empty while `enableProfilePhotos` is off (the lettermark is normal).
  const mentor = await data.mentors.publicProfile(session.mentorId).catch(() => null);
  const mentorPhoto = mentor
    ? (await avatarUrlsFor([mentor.userId]).catch(() => new Map<string, string>())).get(mentor.userId) ?? null
    : null;
  const mentorName = mentor?.fullName ?? `Your ${terms.partnerLower}`;
  /*
   * The class page's rule, not the room record alone (F-03): completing a
   * class does not close its room, so a deep link here must not say "Live
   * now" for a class the class page calls finished.
   */
  const parts = await data.liveDelivery.chapterPlan(id).catch(() => []);
  const isOpen = isRunningLive({
    scheduledAt: session.scheduledAt,
    durationMinutes: session.durationMinutes,
    status: session.status,
    seatsLeft: session.seatsLeft,
    milestones: parts,
    roomOpen: !!room?.openedAt && !room.closedAt,
  });
  const state = classState({ ...session, milestones: parts });
  const finished = state === "completed" || state === "cancelled" || state === "did_not_run";
  // For the milestone chips: each part's window, and the class's end the
  // way the class page derives it (the start plus the longer of its
  // duration and its parts).
  const partWindow = new Map(parts.map((p) => [p.id, p]));
  const nowMs = Date.now();
  const classEndsAt = new Date(
    Date.parse(session.scheduledAt)
      + Math.max(session.durationMinutes, parts.reduce((sum, p) => sum + p.durationMinutes, 0)) * 60_000,
  ).toISOString();

  if (!isOpen && finished) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">This class is over</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Its room is closed. Anything shared in the class is on the class page.
        </p>
        <Link href={`/sessions/${id}`} className="btn-primary mt-5 inline-flex">
          Back to the class
        </Link>
      </div>
    );
  }

  // ── Not open yet ───────────────────────────────────────────────────
  if (!isOpen || !room) {
    /*
     * F38. The only substance a learner can usefully read before the room
     * opens, and it needs no new data — `list_questions` already narrows to
     * what this viewer may see, and is not gated on the room being open.
     *
     * Fails quiet, exactly as the class page does: cosmetic (rule 7), and
     * nobody should be kept out of a class they paid for because a
     * questions read fell over. Learner-only — the mentor branch below has
     * a room to open and does not use it.
     */
    const questionCount =
      !isMentor && (await isEnabled("enableSessionQuestions"))
        ? await data.discovery
            .questions(id)
            .then((q) => q.length)
            .catch(() => 0)
        : 0;

    return (
      <div className="mx-auto max-w-lg py-8 text-center">
        <LiveHeader
          verticalKey={session.verticalKey}
          status={<span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">Not open yet</span>}
          title={session.title}
          who={isMentor ? "You open the room" : `${mentorName} will open the room`}
          mentor={mentor}
          mentorName={mentorName}
          mentorPhoto={mentorPhoto}
          centred
        >
          <div className="mt-4 inline-flex rounded-lg bg-card px-3 py-2 text-sm text-foreground">
            <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />
          </div>
        </LiveHeader>

        {isMentor ? (
          <div className="card mt-6 p-5 text-left">
            <p className="font-bold">The room is closed</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Opening it marks the class live and records that you were here —
              which is the difference between delivery and a no-show.
            </p>
            {externalConfigured && externalHandoffEnabled ? (
              <OpenExternalMeetingButton sessionId={id} />
            ) : externalConfigured ? (
              <p className="mt-4 rounded-xl border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
                This class already has a private external video setup. New openings are currently paused, so it will not be switched to a different room. Contact a platform admin if the class needs to run.
              </p>
            ) : (
              <>
                <p className="mt-2 text-xs text-muted-foreground">
                  Live classroom
                </p>
              {room?.closedAt && session.status === "live" ? (
                <div className="mt-4 space-y-3">
                  <p className="text-sm text-muted-foreground">
                    This room was closed before the class was marked delivered.
                    Finish it, or reopen it with the currently configured video provider.
                  </p>
                  <FinishStaleClassButton sessionId={id} />
                  <OpenRoomButton sessionId={id} />
                </div>
              ) : <OpenRoomButton sessionId={id} />}
              </>
            )}
            <DeviceCheck />
          </div>
        ) : (
          <WaitingForRoom
            sessionId={id}
            scheduledAt={session.scheduledAt}
            timezone={session.timezone}
            questionCount={questionCount}
          />
        )}

        <Link href={`/sessions/${id}`} className="btn-ghost mt-5 inline-flex">
          Back to the class
        </Link>
      </div>
    );
  }

  // ── Open ───────────────────────────────────────────────────────────
  const externalRoom = room.provider === "external";
  const profile = externalRoom ? null : await data.sessions.profileOf(identity.userId);
  const requestHeaders = externalRoom ? null : await headers();
  // One policy path for first paint and reconnect/API refresh: media flags,
  // RealtimeKit budget, low-bandwidth preference and webinar receive-only
  // rules cannot diverge between the server page and the ticket endpoint.
  const access = externalRoom ? null : await mintLiveJoin({
    sessionId: id,
    room,
    userId: identity.userId,
    displayName: profile?.fullName ?? "Participant",
    isMentor,
    experienceType: session.experienceType,
    scheduledEndAt: liveRoomExpiresAt(session.scheduledAt, session.durationMinutes),
    cookieHeader: requestHeaders?.get("cookie"),
  });

  const chatEnabled = await isEnabled("enableSessionChat");
  const pulseEnabled = await isEnabled("enableLivePulse");
  const reconnectEnabled = await isEnabled("enableLiveReconnect");
  const scratchpadEnabled = await isEnabled("enableSharedSessionScratchpad");
  const actionPlansEnabled = await isEnabled("enableSessionActionPlans");
  const recordingControlOn = await isEnabled("enableLiveRecordingControl");
  // A call link the partner set, shown only as https and only by hostname —
  // never a javascript: or http: URL from a stored field.
  const externalProviderLabel = externalDelivery?.provider === "google_meet"
    ? "Google Meet"
    : externalDelivery?.provider === "zoom"
      ? "Zoom"
      : "your class video provider";
  // 302: when the meeting that is live now began — part N starts
  // (N − 1) × (limit − 5) minutes after the room opened.
  const externalSecurity = {
    identityBound: false,
    providerEnforcedExpiry: false,
    expiresInSeconds: null,
    bearerLink: true,
  } as const;

  const [chat, settings, pulse, deliverables] = await Promise.all([
    chatEnabled ? data.liveDelivery.chat(id) : Promise.resolve([]),
    chatEnabled ? data.liveDelivery.chatSettings(id) : Promise.resolve(null),
    pulseEnabled
      ? data.liveDelivery.pulse(id)
      : Promise.resolve({ total: 0, signals: [] }),
    // Never fatal: a live room must not fail to render because the
    // milestone read did. The chips are context, the room is the point.
    data.disputes.milestones(id).catch((): Milestone[] => []),
  ]);
  // A pool creator may be a learner rather than the mentor. If they are in
  // this live workspace, give them the same five-minute planning cue without
  // granting them any provider or end-class control.
  const isPoolCreator = !isMentor && session.campaignId
    ? (await data.campaigns.get(session.campaignId).catch(() => null))?.originatorId === identity.userId
    : false;

  return (
    <div className="mx-auto max-w-5xl py-6">
      <LiveHeader
        verticalKey={session.verticalKey}
        status={
          <span className="inline-flex items-center gap-2 rounded-full bg-destructive px-3 py-1 text-xs font-bold text-destructive-foreground">
            <span className="h-2 w-2 rounded-full bg-white motion-safe:animate-pulse" aria-hidden />
            Live now
          </span>
        }
        title={session.title}
        who={isMentor ? "You are teaching" : `${mentorName} is teaching`}
        mentor={mentor}
        mentorName={mentorName}
        mentorPhoto={mentorPhoto}
        action={
          <Link
            href={`/sessions/${id}`}
            className="btn-sm inline-flex items-center rounded-lg border border-white/40 px-3 font-semibold text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Class details
          </Link>
        }
      />

      {/* Every milestone stays visible — what makes a dispute answerable
          afterwards — but only a LATE one warns (outside review, 9 Oct). It
          said "Outstanding" in orange on every part not yet taught, during
          the class that was about to teach them. A part linked to a chapter
          is timed by that chapter (258); the part on now says so. */}
      {deliverables.length > 0 && (
        <ol className="mt-4 flex flex-wrap gap-2 text-xs">
          {deliverables.map((d) => {
            const part = d.chapterId ? partWindow.get(d.chapterId) : undefined;
            const st = materialState({
              hasFiles: false,
              delivered: Boolean(d.completedAt),
              startsAt: part?.startsAt ?? session.scheduledAt,
              endsAt: part?.endsAt ?? classEndsAt,
              now: nowMs,
            });
            const onNow = !d.completedAt && part !== undefined
              && Date.parse(part.startsAt) <= nowMs && nowMs < Date.parse(part.endsAt);
            return (
              <li
                key={d.id}
                data-material-state={st}
                className={`rounded-full border px-3 py-1 ${
                  d.completedAt
                    ? "border-success/30 bg-success/10 text-success"
                    : st === "overdue"
                      ? "border-urgent/30 bg-card text-foreground"
                      : onNow
                        ? "border-primary/30 bg-accent text-accent-foreground"
                        : "border-border bg-card text-foreground"
                }`}
              >
                {d.completedAt ? "✓ " : ""}{d.label}
                {st === "overdue" && <span className="ml-1.5 font-semibold text-urgent">Overdue</span>}
                {onNow && <span className="ml-1.5 font-semibold">On now</span>}
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-6">
        {externalRoom && classTimeGuardEnabled && (
          <ClassTimeGuard
            openedAt={room.openedAt!}
            scheduledEndAt={liveRoomExpiresAt(session.scheduledAt, session.durationMinutes)}
            timeLimitMinutes={externalDelivery?.timeLimitMinutes ?? session.durationMinutes}
            visibleToThisViewer={isMentor || isPoolCreator}
            currentPart={externalDelivery?.currentPart ?? 1}
            nextPart={externalDelivery?.nextPart ?? null}
            nextPartAt={externalDelivery?.nextPartAt ?? null}
          />
        )}
        {/* Audio-first only where there is video to step down from. */}
        {!externalRoom && !isMentor && access?.lowBandwidthAvailable && !access.ticket.inProduct && (
          <LowBandwidthControl selected={access.lowBandwidthSelected} />
        )}
        {/* The partner's own call link, when the room has no video of its
            own and they set one — said with its hostname, opened outside. */}
        {externalRoom && (
          <section className="card mb-4 flex flex-wrap items-center justify-between gap-3 p-4" data-external-call>
            <div className="min-w-0">
              <p className="font-semibold">Class video</p>
            </div>
            <ExternalJoinControls
              sessionId={id}
              partCount={externalDelivery?.partCount ?? 1}
              currentPart={externalDelivery?.currentPart ?? 1}
              nextPart={externalDelivery?.nextPart ?? null}
              nextPartAt={externalDelivery?.nextPartAt ?? null}
            />
          </section>
        )}
        {/*
          202. Above the room, not inside it: the "recording is on" notice
          has to be visible to somebody whose eyes are on the video, and
          everybody in the class sees it — the control itself renders only
          for people the server says may start (`canStart`).
          Mounted only when the flag is on (9 Oct capture): the component
          used to mount regardless, ask for its state, receive a 403
          FEATURE_DISABLED and then render nothing — a console error on
          every visit to every live room while recording control is off.
        */}
        {recordingControlOn && <RecordingControl sessionId={id} />}
        <LiveRoom
          sessionId={id}
          isMentor={isMentor}
          joinUrl={externalRoom || access?.ticket.inProduct ? null : access?.ticket.url ?? null}
          // `ticket.inProduct` reflects the STORED provider, same as the URL
          // beside it — a second, separately-resolved check here could
          // disagree with the ticket it is describing.
          inProduct={externalRoom || access?.ticket.inProduct === true}
          linkSecurity={externalRoom ? externalSecurity : access!.ticket.security}
          initialChat={chat}
          initialSettings={settings}
          initialPulse={pulse}
          chatEnabled={chatEnabled}
          pulseEnabled={pulseEnabled}
          reconnectEnabled={reconnectEnabled}
          screenShareAvailable={externalRoom ? false : access!.screenShareAvailable}
          scratchpadEnabled={scratchpadEnabled}
          actionPlansEnabled={actionPlansEnabled}
          externalVideoProvider={externalRoom ? externalProviderLabel : null}
        />
      </div>
    </div>
  );
}

/**
 * The room's header, waiting or open: dark ink, the status as its own chip
 * (never inside the title), and the person running it — face, seal, name —
 * because "who am I waiting for" is the question a learner arrives with.
 * The seal follows `verifiedTitle`, exactly as on the class page; a
 * photograph never implies it (CLAUDE.md).
 */
function LiveHeader({
  status, title, who, mentor, mentorName, mentorPhoto, action, centred = false, children, verticalKey,
}: {
  /** The class's track, for the shared credential rule (`credentialForTrack`). */
  verticalKey: string;
  status: React.ReactNode;
  title: string;
  who: string;
  mentor: PublicMentorProfile | null;
  mentorName: string;
  mentorPhoto: string | null;
  action?: React.ReactNode;
  centred?: boolean;
  children?: React.ReactNode;
}) {
  // The class page's rule: the seal only for a credential in this track.
  const credential = credentialForTrack(mentor, verticalKey);
  return (
    <header
      data-live-header
      className={`rounded-2xl bg-primary p-5 text-primary-foreground shadow-[var(--shadow-2)] sm:p-6 ${centred ? "text-center" : ""}`}
    >
      <div className={`flex flex-wrap items-center gap-3 ${centred ? "justify-center" : "justify-between"}`}>
        {status}
        {action}
      </div>
      <h1 className="mt-3 text-2xl font-bold leading-tight text-white">{title}</h1>
      <div className={`mt-4 flex items-center gap-3 ${centred ? "justify-center" : ""}`}>
        {mentor && (
          <Avatar
            name={mentorName}
            userId={mentor.userId}
            size="lg"
            verified={credential.sealed}
            verifiedTitle={credential.sealed ? credential.title : null}
            imageUrl={mentorPhoto}
          />
        )}
        <span className="min-w-0 text-left">
          <span className="block font-semibold text-white">{who}</span>
          {credential.label && (
            <span className="block text-sm text-white/80">{credential.label}</span>
          )}
        </span>
      </div>
      {children}
    </header>
  );
}
