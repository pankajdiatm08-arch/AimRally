import { terms } from "@/config/terminology";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, UserCheck } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import ChangeRequestLink from "@/components/support/ChangeRequestLink";
import EditableDetails from "@/components/common/EditableDetails";
import SessionTime from "@/components/common/SessionTime";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import Avatar from "@/components/media/Avatar";
import RefundLearner from "@/components/money/RefundLearner";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { avatarUrlsFor } from "@/lib/media/service";
import { quoteRefund } from "@/lib/payments/refundPolicy";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { listMilestones } from "@/lib/sessions/milestones";
import CancelForm, { type Owed } from "./CancelForm";
import DeliverableList from "./DeliverableList";
import CohortPanel from "./CohortPanel";
import CoMentorPanel from "./CoMentorPanel";
import JoinWindowPanel, { type EnrichedJoinRequest } from "./JoinWindowPanel";
import MilestonePanel from "./MilestonePanel";
import MaterialsPanel from "./MaterialsPanel";
import { deliveryAvailability } from "@/lib/sessions/deliveryAvailability";
import ReconfirmPanel from "./ReconfirmPanel";
import RecordingPanel from "./RecordingPanel";
import RescheduleForm from "./RescheduleForm";
import ExternalMeetingPanel from "./ExternalMeetingPanel";
import { recordingDownloadsEnabledFor } from "@/lib/recording-downloads/flags";

export const metadata = { title: "Manage class" };
export const dynamic = "force-dynamic";

/**
 * Phase F1 + F2 + F3 — the mentor's own controls for one session.
 *
 * One screen rather than three, because the decisions are related: a mentor
 * deciding whether to move a session is weighing it against cancelling, and
 * both depend on how many people have paid. Splitting them across pages
 * would mean gathering the same facts twice and reading them in isolation.
 */
export default async function ManageSessionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const guard = await requireRole(["mentor"]);

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">{terms.partner} access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const session = await data.sessions.summary(id);
  if (!session) notFound();

  // Not 404: the session is publicly listed, so pretending it does not exist
  // would be a stranger lie than saying it is not theirs.
  if (session.mentorId !== guard.identity.userId) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">This is not your class</h1>
        <Link href={`/sessions/${id}`} className="btn-ghost mt-5 inline-flex">See the class</Link>
      </div>
    );
  }

  const [participants, history, milestones, materials, coMentors, coTeaching, lateJoinEnabled, recordingsEnabled, multilingualSubtitlesEnabled, externalMeetingHandoffEnabled, recordingDownloadsFlag] =
    await Promise.all([
      data.sessions.participants(id),
      data.scheduling.history(id).catch(() => []),
      data.disputes.milestones(id).catch(() => []),
      data.materials.forSession(id).catch(() => []),
      data.community.coMentorRoster(id).catch(() => []),
      isEnabled("enableCoTeaching"),
      isEnabled("enableLateJoinRequests"),
      isEnabled("enableRecordings"),
      isEnabled("enableMultilingualSubtitles"),
      isEnabled("enableExternalMeetingHandoff"),
      // A dual-role person may be looking at their mentor workspace while a
      // learner role is active elsewhere. This is a mentor-owned workflow,
      // so resolve the child flag for the mentor audience explicitly.
      recordingDownloadsEnabledFor(guard.identity.userId, "mentor"),
    ]);

  const changeRequestOn = await isEnabled("enableChangeRequestLink");

  // Read the same way playback does — a mentor's own view is one of the two
  // cases `recording_for_playback` allows through, so no separate query path
  // is needed just to show status here.
  const recording = await data.liveDelivery.recording(id).catch(() => null);
  // Each part's window, so a promise linked to a part is timed by THAT part (258).
  const partPlan = await data.liveDelivery.chapterPlan(id).catch(() => []);
  /*
   * When each "Mark delivered" may be pressed — the database's own rule
   * (`part_delivery_verdict`, 258) mirrored so the button is not offered
   * while it would be refused. Presence: the latest time a partner of this
   * class was in its live room. A co-teacher's rows may be invisible to the
   * lead under RLS, so with an accepted co-teacher and no visible presence the
   * screen does not block and the database decides.
   */
  const attendees = await data.liveDelivery.attendees(id).catch(() => []);
  const acceptedCoTeachers = coMentors.filter((c) => c.acceptedAt && !c.declinedAt).map((c) => c.mentorId);
  const partnerIds = new Set([session.mentorId, ...acceptedCoTeachers]);
  const partnerSeen = attendees
    .filter((a) => partnerIds.has(a.userId))
    .map((a) => a.lastSeenAt)
    .sort()
    .at(-1) ?? null;
  const nowMs = Date.now();
  const deliverAvailability = (chapterId: string | null) =>
    deliveryAvailability({
      status: session.status,
      startsAt: (chapterId ? partPlan.find((p) => p.id === chapterId)?.startsAt : undefined) ?? session.scheduledAt,
      partnerLastSeenAt: partnerSeen ?? (acceptedCoTeachers.length > 0 ? new Date(nowMs).toISOString() : null),
      now: nowMs,
    });

  const [joinWindow, joinRequestsRaw, milestonePlan, reconfirmEnabled, reconfirmRungs] =
    await Promise.all([
      data.joinWindows.forSession(id).catch(() => null),
      data.joinWindows.requestsForSession(id).catch(() => []),
      listMilestones(id).catch(() => ({
        enabled: false, milestones: [], totalPaise: 0, totalMinutes: 0,
        autoSplitEnabled: false, autoSplitMinParts: 2, autoSplitMaxParts: 20,
      })),
      isEnabled("enableMentorReconfirmation"),
      // Empty is the normal case — rungs only exist once the class is
      // inside the 24-hour window.
      data.scheduling.reconfirmations(id).catch(() => []),
    ]);
  /**
   * 167. Every name on this page, in one call.
   *
   * ⚠️  `profileOf` READ THE TABLE AND RETURNS NOTHING ON POSTGRES.
   *     `profiles_self_read` is `id = auth.uid() or is_admin()`, so a
   *     partner asking for a learner's name got null — every row on this
   *     screen would render "A learner" in production while looking correct
   *     offline. Found by the RLS simulation in the mock driver, which is the
   *     only reason it was found before a user did.
   *
   *     Also one query instead of one per roster row: the old shape was N
   *     lookups and N chances to silently return null.
   *
   * ⚠️  DECLARED BEFORE THE JOIN REQUESTS ARE MAPPED (found 9 Oct 2026). It
   *     sat ~70 lines below the `joinRequestsRaw.map(... nameOf(...))` that
   *     uses it, so any class with a join request hit the temporal dead zone
   *     — "Cannot access 'nameOf' before initialization" — and the manage
   *     page threw for exactly the partner who had someone asking to join.
   */
  const names = await data.sessions.displayNames(id).catch(() => new Map<string, string | null>());
  const nameOf = (userId: string) => names.get(userId) ?? null;

  const joinRequests: EnrichedJoinRequest[] = await Promise.all(
    joinRequestsRaw.map(async (r) => ({
      ...r,
      learnerName: nameOf(r.learnerId),
    }))
  );

  // Only ACCEPTED shares reduce what the lead keeps. A pending share is
  // undecided and a declined one is nobody's, so counting either would
  // understate their own earnings on their own screen.
  const leadShareBps = 10000 - coMentors
    .filter((c) => c.acceptedAt != null)
    .reduce((sum, c) => sum + c.shareBps, 0);

  // Cohorts this class is shown to, and the ones this mentor could show it
  // to: their own cohorts in the SAME track, since the database refuses a
  // cross-track attach.
  const cohortsEnabled = await isEnabled("enableCohorts");
  const [attachedCohorts, myCohorts] = cohortsEnabled
    ? await Promise.all([
        data.cohorts.forSession(id).catch(() => []),
        data.cohorts.myCohorts().catch(() => []),
      ])
    : [[], []];

  const availableCohorts = myCohorts
    .filter((c) => c.memberStatus === "active" || c.isAdmin)
    .filter((c) => c.verticalKey === session.verticalKey)
    .map((c) => ({
      cohortId: c.cohortId,
      name: c.name,
      institutionName: c.institutionName,
    }));

  const active = participants.filter(
    (p) => p.seatStatus !== "released" && p.response !== "withdrawn"
  );

  // ⚠️  INCLUDES WITHDRAWN, UNLIKE `active` ABOVE. F1's own acceptance
  //     criteria asks for "each participant's accept-or-withdraw state" —
  //     a participant who withdrew used to simply disappear from this
  //     list instead of being shown as withdrawn.
  const roster = participants.filter((p) => p.seatStatus !== "released");

  /**
   * 157. Which learners on this roster still have money that could come
   * back, keyed by learner so the list below is a lookup rather than a
   * per-row query.
   *
   * Only `paid_held` and `partially_refunded` — the two states
   * `mentor_request_refund` accepts. A released or already-refunded order
   * would render a button whose only outcome is `CONFLICT`, and a control
   * that can only fail is worse than no control.
   *
   * Empty when the partner cannot initiate refunds at all: the capability is
   * resolved once here, so a partner staff have restricted sees no buttons
   * rather than a row of refusals.
   */
  /*
   * Faces for every person this page names, in one call. A photograph only
   * when one is approved AND `enableProfilePhotos` is on; the lettermark
   * otherwise, which is the normal case. Cosmetic, so a failure is no photo
   * rather than no page (rule 7). A plain object, because it crosses into
   * client components.
   */
  const photos = Object.fromEntries(
    await avatarUrlsFor([...new Set([
      ...roster.map((p) => p.userId),
      ...joinRequestsRaw.map((r) => r.learnerId),
      ...coMentors.map((c) => c.mentorId),
    ])]).catch(() => new Map<string, string>())
  ) as Record<string, string>;
  // The track as the thin rule on the header card, as on the class page.
  const config = await getConfig();
  const trackLabel = verticalLabel(config.verticals, session.verticalKey);

  const refundableByLearner = new Map<string, { id: string; amountPaise: number; refundedPaise: number }>();
  // No ownership check needed: the page already returns above for anybody
  // who is not this class's partner (`session.mentorId !== identity.userId`).
  if (await isEnabled("enablePartnerInitiatedRefunds")) {
    const capability = await data.payments
      .refundCapability("mentor", session.mentorId)
      .catch(() => ({ canInitiate: false }));
    if (capability.canInitiate) {
      for (const p of roster) {
        const order = await data.payments.orderForSession(id, p.userId).catch(() => null);
        if (order && ["paid_held", "partially_refunded"].includes(order.status)) {
          refundableByLearner.set(p.userId, {
            id: order.id,
            amountPaise: order.amountPaise,
            refundedPaise: order.refundedPaise,
          });
        }
      }
    }
  }

  /**
   * ⚠️  What each learner is owed, quoted from THEIR frozen policy — not a
   *     flat assumption. Two learners on one session can legitimately be
   *     owed different amounts, and showing an average would misstate both.
   */
  const owed: Owed[] = [];
  for (const p of active) {
    const order = await data.payments.orderForSession(id, p.userId);
    if (!order || order.status !== "paid_held") continue;

    const [quote, policy] = await Promise.all([
      quoteRefund(order.id, "mentor_cancelled").catch(() => null),
      data.refundPolicies.forOrder(order.id).catch(() => null),
    ]);

    owed.push({
      learnerName: nameOf(p.userId) ?? "A learner",
      paidPaise: order.amountPaise,
      // Falls back to the full amount rather than zero: understating what a
      // learner is owed is the error that costs somebody money.
      owedPaise: quote?.refundPaise ?? order.amountPaise,
      tier: policy?.tier ?? null,
    });
  }

  const delivered = milestones.filter((m) => m.completedAt !== null).length;
  const outstanding = data.materials.outstanding(milestones, materials);
  // ⚠️  RESCHEDULES ONLY. `session_schedule_changes` records cancellations
  //     too, so `history.length` would count a cancellation against the
  //     move cap — telling a mentor they had used a move they had not.
  const rescheduleCount = history.filter((h) => h.kind === "reschedule").length;

  const manageable = session.status === "scheduled" || session.status === "confirmed";
  // Metadata only — the repository has no page-level method that can return
  // the actual provider URL. A transient failure hides this optional panel
  // rather than breaking the mentor's existing management controls.
  const externalDelivery = externalMeetingHandoffEnabled && manageable && session.pricePaise === 0
    ? await data.externalDelivery.status(id).catch(() => null)
    : null;

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/*
        One header card, the class page's own pattern (8 Oct): the track as
        the thin rule, the title, when, and the two facts this screen is
        about. The partner is the viewer, so no face here.
      */}
      <header className="card overflow-hidden p-0">
        <DomainArtwork
          verticalKey={session.verticalKey}
          verticalLabel={trackLabel}
          category={config.verticals.find((v) => v.key === session.verticalKey)?.category ?? null}
          rule
        />
        <div className="p-5 sm:p-6">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="eyebrow">Manage</span>
            <span className="text-xs font-semibold text-muted-foreground">{trackLabel}</span>
          </p>
          <h1 className="mt-2 text-2xl font-bold leading-tight">{session.title}</h1>
          <div className="mt-2 text-sm">
            <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />
          </div>
          <p className="mt-3 flex flex-wrap gap-2">
            <span className="chip-brand">
              {active.length} learner{active.length === 1 ? "" : "s"}
            </span>
            {/* Only when there are stages to count: "0 of 0 delivered" said
                nothing (outside review, 9 Oct). */}
            {milestones.length > 0 && (
              <span className={delivered === milestones.length ? "chip-success" : "chip"}>
                {delivered} of {milestones.length} payment stage{milestones.length === 1 ? "" : "s"} delivered
              </span>
            )}
          </p>
          {/* Parts and payment stages are different things, and a partner
              looking at "12 parts" with no stages asked which pays when. */}
          {milestones.length === 0 && partPlan.length > 0 && (
            <p className="mt-3 max-w-2xl text-sm text-muted-foreground" data-parts-no-stages>
              This class has {partPlan.length} parts and no payment stages, so your share is released in one payment after the class.
              Parts are what a learner can buy separately; payment stages are what releases money as you deliver.
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-3">
            <Link href={`/sessions/${id}`} className="btn-ghost text-sm">Public view</Link>
            <Link href={`/sessions/${id}/live`} className="btn-ghost text-sm">Live room</Link>
          </div>
        </div>
      </header>

      {/*
        The deliverables, with the only control that can mark one delivered.
        The count above ("{delivered} of {n} delivered") was rendered from
        this same data while nothing in the product could change it — see the
        note in `DeliverableList`.
      */}
      <DeliverableList
        sessionId={id}
        timezone={session.timezone}
        initial={milestones.map((m) => ({
          id: m.id,
          label: m.label,
          completedAt: m.completedAt,
          availability: m.completedAt ? undefined : deliverAvailability(m.chapterId),
          chapterId: m.chapterId,
        }))}
        // 266: authoring only while enablePaymentStageAuthoring is on — null
        // otherwise, and then nothing new renders. Locks are the database's.
        authoring={(await isEnabled("enablePaymentStageAuthoring"))
          ? await data.disputes.paymentStageAuthoring(id)
              .then((s) => ({
                locks: s.authoring,
                parts: partPlan.map((p) => ({ id: p.id, title: p.title, startsAt: p.startsAt })),
                classStartsAt: session.scheduledAt,
              }))
              .catch(() => null)
          : null}
      />

      {/* ── Who has agreed to the current time ────────────────────────── */}
      {roster.length > 0 && (
        <SectionPanel
          tone="brand"
          icon={UserCheck}
          title="Who has confirmed"
          description="This resets every time you move the class, so everyone confirms the new time."
          className="mt-6"
        >
          <ul className="card space-y-1 p-4 text-sm">
            {await Promise.all(
              roster.map(async (p) => {
                const fullName = nameOf(p.userId);
                const label =
                  p.response === "withdrawn" ? "withdrawn"
                  : p.response === "accepted" ? "confirmed"
                  : "not yet confirmed";
                /**
                 * 157. The partner's own refund control, beside the learner
                 * it applies to.
                 *
                 * ⚠️  ONLY WHERE THERE IS MONEY TO RETURN. Rendered from the
                 *     order, so a free class shows nothing — a refund button
                 *     on a class nobody paid for is a support ticket waiting
                 *     to happen. Also kept off the shopfront entirely: this
                 *     is the partner's own management page, reached
                 *     deliberately, which is where a control like this
                 *     belongs rather than anywhere a learner browses.
                 */
                const order = refundableByLearner.get(p.userId) ?? null;
                return (
                  <li key={p.userId} className="border-b border-border pb-2 last:border-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Avatar
                          name={fullName ?? "Learner"}
                          userId={p.userId}
                          size="sm"
                          imageUrl={photos[p.userId] ?? null}
                        />
                        <span className={p.response === "withdrawn" ? "text-muted-foreground line-through" : "font-medium"}>
                          {nameOf(p.userId) ?? "A learner"}
                        </span>
                      </span>
                      {/* The state as a chip by meaning, and always as a word.
                          9 Oct: solid — confirmed is done (leaf), waiting is
                          marigold, withdrawn keeps the red tint beside the
                          struck-through name. */}
                      <span
                        className={
                          p.response === "accepted" ? "chip-success"
                          : p.response === "withdrawn" ? "chip border-destructive/30 bg-destructive/10 text-destructive"
                          : "chip-forming"
                        }
                      >
                        {label.charAt(0).toUpperCase() + label.slice(1)}
                      </span>
                    </div>
                    {order && (
                      <RefundLearner
                        as="mentor"
                        orderId={order.id}
                        learnerName={fullName}
                        amountPaise={order.amountPaise}
                        refundedPaise={order.refundedPaise}
                      />
                    )}
                  </li>
                );
              })
            )}
          </ul>
        </SectionPanel>
      )}

      {/*
        Migration 144. Placed FIRST among the controls: fixing a typo is the
        most common reason a partner opens this page, and it is the only
        control here that cannot go wrong — no money moves, nobody is
        notified, and it stays available even after seats are sold.

        9 Oct: `EditableDetails` is a shared white card, so it sits on a
        brand panel here rather than straight on the canvas.
      */}
      {manageable && (
        <SectionPanel tone="brand" className="mt-6">
          <EditableDetails
            endpoint={`/api/sessions/${id}`}
            title={session.title}
            description={session.description}
            label="class"
            helpHref="/support"
          />
        </SectionPanel>
      )}

      {externalDelivery && (
        <SectionPanel tone="brand" className="mt-6">
          <ExternalMeetingPanel
            sessionId={id}
            initial={externalDelivery}
            sessionDurationMinutes={session.durationMinutes}
          />
        </SectionPanel>
      )}

      {/* ── F1 ───────────────────────────────────────────────────────── */}
      {manageable && (
        <div className="mt-6">
          <RescheduleForm
            sessionId={id}
            used={rescheduleCount}
            currentStartsAt={session.scheduledAt}
            timezone={session.timezone}
            learnerCount={active.length}
          />
        </div>
      )}

      {history.length > 0 && (
        <SectionPanel tone="brand" icon={CalendarClock} title="Already moved" className="mt-4">
          {/* Instants through `<SessionTime>` in the class's own zone (it
              printed bare "12 Oct" dates in the server's), and words rather
              than an arrow between them. */}
          <ul className="card space-y-2 p-4 text-sm">
            {history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <span className="text-muted-foreground">From</span>
                <SessionTime utc={h.oldStartsAt} canonicalTz={session.timezone} />
                {/* Null on a cancellation row: `session_schedule_changes`
                    records both kinds, and only a reschedule has a new
                    time. */}
                {h.newStartsAt ? (
                  <>
                    <span className="text-muted-foreground">to</span>
                    <SessionTime utc={h.newStartsAt} canonicalTz={session.timezone} />
                  </>
                ) : (
                  <span className="font-semibold text-destructive">cancelled</span>
                )}
                {h.reason && <span className="text-muted-foreground">— {h.reason}</span>}
                {h.late && <span className="chip-urgent">Short notice</span>}
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      {/* ── F3 ───────────────────────────────────────────────────────────
          Wrapped, not edited: MaterialsPanel's states belong to the class
          page too, so its own card and heading stay as they are and the
          brand panel only gives it a coloured ground. */}
      <SectionPanel tone="brand" className="mt-6">
        <MaterialsPanel
          sessionId={id}
          milestones={milestones}
          materials={materials}
          outstandingIds={outstanding.map((m) => m.id)}
          isMentor
          // The class's end the way `sellable` derives it — the start plus
          // the greater of its duration and its parts — so the partner sees
          // the same "only late is late" states as the learner.
          startsAt={session.scheduledAt}
          endsAt={new Date(Date.parse(session.scheduledAt) + Math.max(session.durationMinutes, milestonePlan.totalMinutes) * 60_000).toISOString()}
          timezone={session.timezone}
          nowIso={new Date().toISOString()}
          parts={partPlan.map((p) => ({ id: p.id, startsAt: p.startsAt, endsAt: p.endsAt }))}
        />
      </SectionPanel>

      {/* 259: the way out for a change this page cannot make — support,
          pre-filled with this class. Only this class's partner reaches here.
          A shared white card, so it sits on a brand panel (9 Oct). */}
      {changeRequestOn && (
        <SectionPanel tone="brand" className="mt-6">
          <ChangeRequestLink kind="class" id={id} />
        </SectionPanel>
      )}

      {/* ── J3 recordings ────────────────────────────────────────────── */}
      <div className="mt-6">
        <RecordingPanel
          sessionId={id}
          recording={recording}
          enabled={recordingsEnabled}
          multilingualEnabled={multilingualSubtitlesEnabled}
          recordingDownloadsEnabled={recordingDownloadsFlag}
          timezone={session.timezone}
        />
      </div>

      {/* ── F45 co-teaching ──────────────────────────────────────────── */}
      <div className="mt-6">
        <CoMentorPanel
          sessionId={id}
          coMentors={coMentors}
          leadShareBps={leadShareBps}
          enabled={coTeaching}
          photos={photos}
        />
      </div>

      {/* ── Milestones (029 priced them, 119 made them buyable) ──────── */}
      <div className="mt-6">
        <MilestonePanel
          sessionId={id}
          initial={milestonePlan.milestones}
          enabled={milestonePlan.enabled}
          autoSplitEnabled={milestonePlan.autoSplitEnabled}
          autoSplitMinParts={milestonePlan.autoSplitMinParts}
          autoSplitMaxParts={milestonePlan.autoSplitMaxParts}
          sessionPricePaise={session.pricePaise}
          sessionDurationMinutes={session.durationMinutes}
        />
      </div>

      {/* ── Reconfirmation (128) — first, because it is time-critical.
             Everything else on this page can wait; an unanswered rung
             cannot. ─────────────────────────────────────────────────── */}
      {reconfirmEnabled && (
        <div className="mt-6">
          <ReconfirmPanel sessionId={id} rungs={reconfirmRungs} />
        </div>
      )}

      {/* ── Late join (043) ──────────────────────────────────────────── */}
      <div className="mt-6">
        <JoinWindowPanel
          sessionId={id}
          scheduledAt={session.scheduledAt}
          timezone={session.timezone}
          window={joinWindow}
          requests={joinRequests}
          enabled={lateJoinEnabled}
          photos={photos}
        />
      </div>

      {/* ── Cohorts (037) ────────────────────────────────────────────── */}
      {cohortsEnabled && (
        <div className="mt-6">
          <CohortPanel
            sessionId={id}
            attached={attachedCohorts}
            available={availableCohorts}
          />
        </div>
      )}

      {/* ── F2 ───────────────────────────────────────────────────────── */}
      {manageable && (
        <div className="mt-8">
          <CancelForm
            sessionId={id}
            owed={owed}
            canWithdraw={delivered === 0}
            fromPool={session.campaignId !== null}
          />
        </div>
      )}
    </div>
  );
}
