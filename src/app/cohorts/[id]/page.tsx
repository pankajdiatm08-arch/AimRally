import { notFound } from "next/navigation";
import Link from "next/link";
import { CalendarDays, MailOpen, MessagesSquare, ShieldCheck, Undo2, UserPlus, Users } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import SessionTime from "@/components/common/SessionTime";
import Avatar from "@/components/media/Avatar";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import { rupees } from "@/lib/format/money";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { avatarUrlsFor } from "@/lib/media/service";
import { store } from "@/lib/db";
import type { CohortRefundableOrder } from "@/lib/db/types";
import RefundLearner from "@/components/money/RefundLearner";
import ClassTerms from "./ClassTerms";
import CohortAdmins from "./CohortAdmins";
import EditCohort from "./EditCohort";
import JoinPolicies from "./JoinPolicies";
import InviteMember from "./InviteMember";
import MemberActions from "./MemberActions";
import RespondToInvite from "./RespondToInvite";

import { terms } from "@/config/terminology";
export const metadata = { title: "Cohort" };
export const dynamic = "force-dynamic";

const KIND_COPY: Record<string, string> = {
  college: "College",
  coaching_centre: "Coaching centre",
  school: "School",
  other: "Institution",
};

/* A member's role in words, not the stored value ("mentor" is a column
   value; the reader's word is the runtime partner term). */
const ROLE_COPY: Record<string, string> = {
  learner: "learner",
  mentor: terms.partnerLower,
};

/**
 * One cohort — roster and the classes put in front of it.
 *
 * ⚠️  THE PAGE STATES THAT A COHORT CANNOT CHARGE ANYBODY. A roster with
 *     classes attached looks exactly like a place where a batch gets signed
 *     up, so the boundary is written where somebody would otherwise assume
 *     the opposite. Each learner buys their own seat.
 */
export default async function CohortPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">A cohort is private to its members.</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  if (!(await isEnabled("enableCohorts"))) notFound();

  const data = store();
  const cohorts = await data.cohorts.myCohorts().catch(() => []);
  const cohort = cohorts.find((c) => c.cohortId === id);

  // 404 rather than 403: confirming it exists tells a stranger something
  // about an institution's programme.
  if (!cohort) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">No such cohort</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          It may have been archived, or you may no longer be on it.
        </p>
        <Link href="/cohorts" className="btn-primary mt-5 inline-flex">Your cohorts</Link>
      </div>
    );
  }

  const cohortSpacesEnabled = await isEnabled("enableCohortSpaces");

  const [roster, sessions] = await Promise.all([
    data.cohorts.roster(id).catch(() => []),
    data.cohorts.sessions(id).catch(() => []),
  ]);

  /**
   * 157/162. What this cohort's staff may return, if they may return anything.
   *
   * ⚠️  ADMINISTRATORS ONLY, AND NOT BECAUSE OF TIDINESS. Every member of the
   *     batch loads this page. A learner must never see a control that
   *     returns somebody else's money, nor learn what a classmate paid.
   *
   * ⚠️  THREE GATES, ALL OF WHICH MUST BE ON: the family switch, this
   *     initiator's rung, and the per-institution grant from 158. The grant
   *     is the one an operator uses to take the capability away from one
   *     college without touching anybody else, so it is resolved here rather
   *     than assumed from the flag.
   *
   *     Both endpoints now re-check the flags themselves — this block decides
   *     what to RENDER, never what is allowed.
   */
  const institutionRefunds: CohortRefundableOrder[] = await (async () => {
    if (!cohort.isAdmin) return [];
    if (!(await isEnabled("enableInstitutionInitiatedRefunds"))) return [];

    const capability = await data.payments
      .refundCapability("institution", cohort.institutionId)
      .catch(() => ({ canInitiate: false }));
    if (!capability.canInitiate) return [];

    return data.cohorts.refundableOrders(id).catch(() => []);
  })();

  // Grouped by class, because that is how staff think about it — "the
  // Thursday mock test" rather than a flat list of names and amounts.
  const refundsByClass = new Map<string, CohortRefundableOrder[]>();
  for (const order of institutionRefunds) {
    const bucket = refundsByClass.get(order.sessionId);
    if (bucket) bucket.push(order);
    else refundsByClass.set(order.sessionId, [order]);
  }

  const pendingInvite = cohort.memberStatus === "invited";
  const active = roster.filter((m) => m.status === "active");
  const awaiting = roster.filter((m) => m.status === "invited");
  const learners = active.filter((m) => m.memberRole === "learner");
  const mentors = active.filter((m) => m.memberRole === "mentor");

  /*
   * Faces. All cosmetic, so all fail open to the lettermark: the seal comes
   * only from the public verified-partner projection, a photograph only
   * through `avatarUrlsFor` (empty when photos are off).
   */
  const config = await getConfig();
  const track = cohort.verticalKey
    ? {
        key: cohort.verticalKey,
        label: verticalLabel(config.verticals, cohort.verticalKey),
        category: config.verticals.find((v) => v.key === cohort.verticalKey)?.category ?? null,
      }
    : null;
  const partnerIds = [
    ...new Set([
      ...mentors.map((m) => m.userId),
      ...sessions.map((s) => s.mentorId).filter((id): id is string => Boolean(id)),
    ]),
  ];
  const [signals, photos] = await Promise.all([
    data.mentors.liveTrackSignals(partnerIds).catch(() => []),
    avatarUrlsFor([...new Set([...roster.map((m) => m.userId), ...partnerIds])]).catch(() => new Map<string, string>()),
  ]);
  const verifiedTitleOf = new Map(signals.map((s) => [s.userId, s.verifiedTitle]));

  return (
    <div className="mx-auto max-w-3xl py-6">
      {/* ONE header card: the track as the thin rule, the institution, the
          name, then the facts as spaced items rather than a "·" run. */}
      <header className="card overflow-hidden p-0">
        {track && (
          <DomainArtwork verticalKey={track.key} verticalLabel={track.label} category={track.category} rule />
        )}
        <div className="p-5 sm:p-6">
          <p className="eyebrow flex flex-wrap gap-x-3">
            <span>{KIND_COPY[cohort.institutionKind ?? "other"]}</span>
            <span>{cohort.institutionName}</span>
          </p>
          <h1 className="mt-2 break-words text-3xl font-bold leading-tight">{cohort.name}</h1>
          {cohort.description && (
            <p className="mt-2 text-content text-muted-foreground">{cohort.description}</p>
          )}
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
            {track && <span className="chip-brand">{track.label}</span>}
            <span>
              {learners.length}{" "}
              {learners.length === 1 ? "learner" : "learners"}
            </span>
            <span>
              {mentors.length}{" "}
              {mentors.length === 1 ? terms.partnerLower : terms.partnersLower}
            </span>
            {cohort.startsOn && <span>from {cohort.startsOn}</span>}
          </p>
        </div>
      </header>

      {/* 9 Oct: the cohort's own header card stays (an entity page). Every
          section below sits on a tinted panel by meaning — roster and
          classes indigo, invitations and ways in marigold. */}
      <div className="mt-6 space-y-6">
      {/* Administrators only — a member of the batch must not be able to
          rename it. The server enforces the same rule; this only avoids
          rendering a control that could not succeed. */}
      {cohort.isAdmin && (
        <CohortAdmins cohortId={id} isOwner={cohort.isOwner} />
      )}

      {/* How the batch is admitted, next to who runs it. */}
      {cohort.isAdmin && <JoinPolicies cohortId={id} />}

      {cohort.isAdmin && (
        <EditCohort
          cohortId={id}
          current={{
            name: cohort.name ?? "",
            description: cohort.description,
            startsOn: cohort.startsOn,
            endsOn: cohort.endsOn,
            status: cohort.status ?? "active",
            verticalKey: cohort.verticalKey,
          }}
          verticalLabel={track?.label ?? null}
        />
      )}

      {/* An invitation is a group forming: the marigold panel, with the
          answer it needs in a solid chip. */}
      {pendingInvite && (
        <SectionPanel
          tone="forming"
          icon={MailOpen}
          title="You have been invited to this cohort"
          actions={<span className="chip-urgent">Waiting for your answer</span>}
        >
          <div className="card p-5">
            <p className="text-sm text-foreground">
              Joining shows you its classes and puts your name on the roster.
              It never signs you up for a class or charges you anything.
            </p>
            <RespondToInvite cohortId={id} />
          </div>
        </SectionPanel>
      )}

      {/* Where somebody would otherwise assume a batch can be enrolled. */}
      <div className="notice-info flex gap-3 p-4">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <p>
          A cohort holds no money and cannot enrol anybody into a paid class.
          Every learner buys their own seat, with their own refund terms.
        </p>
      </div>

      {cohortSpacesEnabled && !pendingInvite && (
        <SectionPanel
          tone="brand"
          icon={MessagesSquare}
          title="Private cohort space"
          description="Discussion, shared resources and notes for members."
          actions={<Link href={`/cohorts/${id}/space`} className="btn-primary">Open space</Link>}
          className="[&>div]:mb-0"
        />
      )}

      <SectionPanel tone="brand" icon={CalendarDays} title="Classes for this cohort">
        {sessions.length === 0 ? (
          <div className="card p-6">
            <p className="text-content text-foreground">
              No classes attached yet.
              {cohort.isAdmin
                ? ` A ${terms.partnerLower} on this cohort can attach one of theirs, or you can once they have joined.`
                : ""}
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {sessions.map((s) => (
              <li key={s.sessionId}>
                {/* ⚠️  OUTSIDE THE <Link>. A form control inside an anchor is
                    both invalid HTML and unusable with a keyboard — every
                    click navigates instead of acting. Kept as a sibling so the
                    card stays a link and the terms panel stays interactive. */}
                <Link
                  href={`/sessions/${s.sessionId}`}
                  className="card-interactive group p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {/* The partner first, as on every class card: face,
                          name, and the seal only when a document review
                          verified them. */}
                      {s.mentorName && (
                        <div className="flex items-center gap-2.5 text-sm">
                          <span aria-hidden="true" className="shrink-0">
                            <Avatar
                              name={s.mentorName}
                              userId={s.mentorId ?? s.mentorName}
                              size="sm"
                              verified={Boolean(s.mentorId && verifiedTitleOf.get(s.mentorId))}
                              verifiedTitle={s.mentorId ? verifiedTitleOf.get(s.mentorId) ?? null : null}
                              imageUrl={s.mentorId ? photos.get(s.mentorId) ?? null : null}
                            />
                          </span>
                          <span className="min-w-0">
                            <span className="block break-words font-semibold text-foreground">with {s.mentorName}</span>
                            {s.mentorId && verifiedTitleOf.get(s.mentorId) && (
                              <span className="block break-words text-muted-foreground">{verifiedTitleOf.get(s.mentorId)}</span>
                            )}
                          </span>
                        </div>
                      )}
                      <p className="card-title mt-2 break-words group-hover:text-primary">{s.title}</p>
                      {/* Only when there is an instant to render. A session
                          with no scheduled time is legitimate (a draft), and
                          `SessionTime` is the one component allowed to
                          format one — so the guard belongs here, not there. */}
                      {s.scheduledAt && (
                        <div className="mt-1">
                          <SessionTime
                            utc={s.scheduledAt}
                            canonicalTz={s.sessionTimezone ?? undefined}
                          />
                        </div>
                      )}
                    </div>
                    <span className="price shrink-0 text-foreground">
                      {s.pricePaise === 0 ? "Free" : rupees(s.pricePaise)}
                    </span>
                  </div>
                </Link>

                {/* Free classes have no refund terms to negotiate, and the
                    panel itself renders nothing unless BOTH sides own the
                    terms — which is only the independent-partner case. */}
                {s.pricePaise > 0 && (
                  <ClassTerms
                    cohortId={id}
                    sessionId={s.sessionId}
                    sessionTitle={s.title}
                    canAct={cohort.isAdmin || s.mentorId === identity.userId}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </SectionPanel>

      {/* ── Returning a student's payment ──────────────────────────────────
          Staff only, and rendered only when there is something to return —
          an empty section here would advertise a door nobody needs. Kept
          below the class list, because it is aftercare rather than a thing
          somebody came to this page to do. Money stays calm: the indigo
          panel, amounts in plain ink. */}
      {refundsByClass.size > 0 && (
        <SectionPanel
          tone="brand"
          icon={Undo2}
          title="Payments you can return"
          description="Only this cohort's administrators see this. Each amount goes back to the student who paid it, never to anyone else."
        >
          <div className="space-y-4">
            {[...refundsByClass.entries()].map(([sessionId, orders]) => (
              <div key={sessionId} className="card p-5">
                <h3 className="font-semibold">{orders[0]?.sessionTitle ?? "A class"}</h3>
                <ul className="mt-3 space-y-3">
                  {orders.map((order) => (
                    <li key={order.orderId} className="border-b border-border pb-3 last:border-0 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-sm font-bold">{order.learnerName ?? "A student"}</span>
                        <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                          <span>{rupees(order.amountPaise)} held</span>
                          {order.refundedPaise > 0 && <span>{rupees(order.refundedPaise)} already returned</span>}
                        </span>
                      </div>
                      <RefundLearner
                        as="institution"
                        cohortId={id}
                        orderId={order.orderId}
                        learnerName={order.learnerName}
                        amountPaise={order.amountPaise}
                        refundedPaise={order.refundedPaise}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* The reputational floor, stated to the people who could breach
              it. An institution's own terms sit ON TOP of this, never under
              it — enforced by the non-delivery branch of compute_refund. */}
          <p className="mt-3 text-sm text-foreground">
            If a class does not happen, the full amount goes back regardless of
            your own terms. Nothing on this screen can change that.
          </p>
        </SectionPanel>
      )}

      <SectionPanel tone="brand" icon={Users} title="Roster">
        {active.length === 0 ? (
          <div className="card p-5 text-sm text-foreground">Nobody has joined yet.</div>
        ) : (
          <ul className="card divide-y divide-border overflow-hidden p-0">
            {active.map((m) => {
              const title = m.memberRole === "mentor" ? verifiedTitleOf.get(m.userId) ?? null : null;
              const name = m.fullName ?? "Member";
              return (
                <li key={m.userId} className="flex items-center justify-between gap-3 p-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className="shrink-0">
                      <Avatar
                        name={name}
                        userId={m.userId}
                        size="sm"
                        verified={Boolean(title)}
                        verifiedTitle={title}
                        imageUrl={photos.get(m.userId) ?? null}
                      />
                    </span>
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-bold">{m.fullName}</span>
                      {title && <span className="block break-words text-xs text-muted-foreground">{title}</span>}
                    </span>
                  </span>
                  <span className={m.memberRole === "mentor" ? "chip-brand shrink-0" : "chip shrink-0"}>{ROLE_COPY[m.memberRole] ?? m.memberRole}</span>
                </li>
              );
            })}
          </ul>
        )}

        {/* Leaving and removing. Built because the endpoint had no caller —
            a route with no control is not shipped. */}
        {!pendingInvite && (
          <MemberActions
            cohortId={id}
            isAdmin={cohort.isAdmin}
            members={active.map((m) => ({
              userId: m.userId,
              fullName: m.fullName,
              memberRole: m.memberRole,
            }))}
            selfUserId={identity.userId}
          />
        )}
      </SectionPanel>

      {/* Invitations out, and the people not yet in: a group forming, so
          the marigold panel. */}
      {cohort.isAdmin && (
        <SectionPanel tone="forming" icon={UserPlus} title="Invitations">
          <div className="space-y-4">
          {/* ⚠️  Administrators only. "We asked them and they have not replied"
              is the institution's business, not the other students'. Enforced
              in `cohort_roster`, so this is a presentation choice on top of a
              projection that already withholds it. */}
          {awaiting.length > 0 && (
            <div>
              <h3 className="text-sm font-bold">
                {awaiting.length} invited, waiting for an answer
              </h3>
              <p className="mt-1 text-xs text-foreground">
                Only you can see this. They join the roster once they accept.
              </p>
              {/* Not yet in, so the dashed edge a forming pool carries. */}
              <ul className="mt-2 divide-y divide-border rounded-xl border border-dashed border-forming-deep/45 bg-card">
                {awaiting.map((m) => (
                  <li key={m.userId} className="flex items-center justify-between gap-3 p-3">
                    <span className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true" className="shrink-0">
                        <Avatar name={m.fullName ?? "Member"} userId={m.userId} size="sm" imageUrl={photos.get(m.userId) ?? null} />
                      </span>
                      <span className="break-words text-sm">{m.fullName}</span>
                    </span>
                    <span className="chip-forming shrink-0">{ROLE_COPY[m.memberRole] ?? m.memberRole}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <InviteMember cohortId={id} />
          </div>
        </SectionPanel>
      )}

      <p>
        <Link href="/cohorts" className="btn-ghost text-sm">All your cohorts</Link>
      </p>
      </div>
    </div>
  );
}
