import type { Metadata } from "next";
import { terms } from "@/config/terminology";
import Link from "next/link";
import AdminVisibilityControl from "@/components/admin/AdminVisibilityControl";
import TermsEditor from "@/components/admin/TermsEditor";
import BackLink from "@/components/common/BackLink";
import { backTarget } from "@/lib/nav/backTarget";
import EditableDetails from "@/components/common/EditableDetails";
import { notFound } from "next/navigation";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { selectableTiers } from "@/lib/payments/refundPolicy";
import { rupees } from "@/components/sessions/SessionCard";
import CampaignActions from "./CampaignActions";
import CampaignMentorActions from "./CampaignMentorActions";
import PoolPartnerChoicePanel from "./PoolPartnerChoicePanel";
import { avatarUrlsFor } from "@/lib/media/service";
import CampaignWaitingRoom from "./CampaignWaitingRoom";
import CampaignShareKit from "./CampaignShareKit";
import MentorOutline from "@/components/campaigns/MentorOutline";
import PoolFaq from "@/components/faq/PoolFaq";
import PoolStagePanel from "@/components/sessions/PoolStagePanel";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import RememberFieldSeen from "@/components/landing/RememberFieldSeen";
import PromoteSlot from "@/components/promote/PromoteSlot";
import DemandSignalsSlot from "@/components/demandSignals/DemandSignalsSlot";
import SessionTime from "@/components/common/SessionTime";
import ChangeRequestLink from "@/components/support/ChangeRequestLink";
import { changeRequestHref } from "@/lib/support/changeRequest";
import CampaignCreatorReachCard from "@/components/campaigns/CampaignCreatorReachCard";
import CampaignViewBeacon from "@/components/campaigns/CampaignViewBeacon";
import { campaignCreatorInsightsOn } from "@/lib/campaigns/creatorInsights";
import CampaignControlPanel from "./CampaignControlPanel";

export const dynamic = "force-dynamic";

/**
 * ⚠️  A SHARED POOL LINK PREVIEWED AS THE HOMEPAGE.
 *
 *     This page had no `generateMetadata` at all, so every pool shared to
 *     WhatsApp, LinkedIn or Telegram carried the site-wide card:
 *     "LearnRelay — Demand-led live learning with trusted experts". Two
 *     different pools, and the homepage, all previewed identically.
 *
 *     That is worse here than anywhere else in the product. A pool only
 *     runs if enough people join, so sharing it is not marketing — it is
 *     the mechanism. The preview has to say WHICH pool and how close it
 *     is, or the share does no work.
 *
 *     `robots: noindex` deliberately: a pool is meant to be passed between
 *     people who know each other, not indexed. A social crawler reads the
 *     tags regardless.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const campaign = await store().campaigns.summary(id);
  if (!campaign) return { title: "Pool not found", robots: { index: false, follow: false } };

  const canonical = `/campaigns/${id}`;
  const shortfall = Math.max(0, campaign.floorLearners - campaign.learnerCount);
  /*
   * The state, in the preview. "3 more people and this opens to partners"
   * is the reason somebody taps; "a learning pool" is not.
   */
  const stateLine = shortfall > 0
    ? `${campaign.learnerCount} of ${campaign.floorLearners} joined — ${shortfall} more and a partner can take it on.`
    : `${campaign.learnerCount} learners ready — waiting for a partner.`;

  return {
    title: campaign.title,
    description: campaign.description ?? stateLine,
    alternates: { canonical },
    robots: { index: false, follow: true },
    openGraph: {
      type: "website",
      url: canonical,
      title: campaign.title,
      description: stateLine,
      images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: campaign.title }],
    },
  };
}

/**
 * The campaign a learner originated. Shows the aggregate and the pooled
 * value, never the member list — Feature 16's privacy rule.
 */
export default async function CampaignPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = store();

  const campaign = await data.campaigns.summary(id);
  if (!campaign) notFound();
  const config = await getConfig();
  const campaignVerticalLabel = verticalLabel(config.verticals, campaign.verticalKey);

  const identity = await getIdentity();
  // Control identities are fetched only for an authenticated viewer. The
  // public summary intentionally never exposes them.
  const controlRow = identity ? await data.campaigns.get(id).catch(() => null) : null;
  const campaignOwnerId = controlRow?.campaignOwnerId ?? campaign.originatorId;
  const teachingLeadId = controlRow?.teachingLeadId ?? campaign.mentorId;
  const joined = identity ? await data.campaigns.isMember(id, identity.userId) : false;
  const isOriginator = identity?.userId === campaignOwnerId;
  // This is a marketplace-wide privacy feature, not a role-targeted surface.
  // The helper reads the root flag globally so a dual-role person cannot make
  // their own campaign's Insights card appear or disappear by switching role.
  const campaignInsightsEnabled = await campaignCreatorInsightsOn();
  const changeRequestOn = Boolean(identity) && config.flags.enableChangeRequestLink === true;
  const viewerIsAdmin = Boolean(identity?.activeRoles.includes("admin"));
  /**
   * Mirrors `CAMPAIGN_CLOSED` in migration 144. Duplicated deliberately:
   * the server is the authority and will refuse regardless, but rendering a
   * form that can only fail is worse than not rendering it. If these ever
   * disagree the server wins and the user sees a refusal, not a wrong write.
   */
  const editableNow = !["mentor_accepted", "expired", "cancelled"].includes(campaign.status);
  const mentor = campaign.mentorId ? await data.mentors.publicProfile(campaign.mentorId) : null;

  // Once confirmed there is a real session to send people to.
  // The pool page is public. Only this campaign's own session is wanted, and
  // a partner's private batches are nobody else's business — see the note on
  // `listForMentor`.
  const sessions = campaign.mentorId
    ? await data.sessions.listForMentor(campaign.mentorId, { publicOnly: true })
    : [];
  const session = sessions.find((s) => s.campaignId === campaign.id) ?? null;
  const pendingControlOffer = identity
    ? (await data.campaigns.controlOffers(campaign.id).catch(() => [])).map((offer) => ({
      id: String(offer.id), transferKind: String(offer.transfer_kind ?? "owner"), expiresAt: String(offer.expires_at ?? ""),
    }))[0] ?? null
    : null;

  const free = campaign.perLearnerPaise === 0;
  const shareRemaining = Math.max(0, campaign.floorLearners - campaign.learnerCount);
  const sharePerson = campaign.mentorName ?? "a Learning Partner";
  const shareText = session
    ? `Book ${campaign.title} with ${sharePerson} on AimRally — your seat is ready.`
    : shareRemaining > 0
    ? `${shareRemaining} ${shareRemaining === 1 ? "seat" : "seats"} left to learn ${campaign.title} with ${sharePerson} — join my pool.`
    : `${campaign.learnerCount} of ${campaign.floorLearners} seats filled for ${campaign.title} — join my pool.`;

  /**
   * ⚠️  THE MENTOR SIDE OF THIS PAGE. Both `accept` and `confirm` had a
   *     working endpoint and no caller anywhere in the product — a demand
   *     campaign could never become a session except by calling the API
   *     directly. `verificationNote` exists so a mentor who cannot accept is
   *     TOLD why, rather than handed a form doomed to fail: not every mentor
   *     has passed verification in every track.
   */
  const isMentor = Boolean(identity?.activeRoles.includes("mentor"));
  const isAssignedMentor = Boolean(identity && teachingLeadId === identity.userId);

  // A paid pool member is intentionally unpaid while the pool is forming.
  // Once the partner confirms the class, 265 gives that member a reserved
  // seat and a payment window. Keep the payment handoff visible on this page
  // instead of forcing the learner to find it one screen deeper.
  const poolMemberHold = identity && session && joined && !isAssignedMentor
    ? await data.sessions.myHold(session.id, identity.userId).catch(() => null)
    : null;
  const poolMemberOrder = identity && session && joined && !isAssignedMentor
    ? await data.payments.orderForSession(session.id, identity.userId).catch(() => null)
    : null;
  const payableOrderStates = new Set(["created", "attempted", "failed"]);
  const payNowHref = session && !free && poolMemberHold?.seatStatus === "reserved"
    && (!poolMemberOrder || payableOrderStates.has(poolMemberOrder.status))
    ? `/sessions/${session.id}/checkout`
    : null;

  /*
   * ⚠️  265: THE PAGE ASKS THE DATABASE WHO MAY TEACH THIS POOL.
   *
   *     It used to demand a credential in this exact track, while the
   *     database lets any verified partner take a `general` pool
   *     (129:274-282) — so "Anything else" told the very partners it would
   *     accept that they were not verified. `pool_partner_view` returns the
   *     rule the accept path enforces (role, title, publishing restriction,
   *     track, `general` open), plus "you are in this pool" and the deadline.
   *     Unreadable means no button: rule 7, and the server refuses anyway.
   */
  const partnerView = identity
    ? await data.campaigns.partnerView(campaign.id).catch(() => null)
    : null;
  const choiceMode = partnerView?.choiceMode === true;

  let eligibleToAccept = false;
  let verificationNote: string | null = null;
  if (identity && isMentor && campaign.status === "open_to_mentors" && !campaign.mentorId && partnerView) {
    if (partnerView.inPool) {
      verificationNote =
        `You are in this pool as a learner, so another ${terms.partnerLower} will teach it.`;
    } else if (partnerView.deadlinePassed) {
      verificationNote = "This pool reached its deadline, so it can no longer be taken. Nobody was charged.";
    } else if (partnerView.canAccept || partnerView.canOffer || partnerView.myOffer) {
      eligibleToAccept = true;
    } else if (partnerView.refusal === "PUBLISHING_RESTRICTED") {
      verificationNote =
        "New classes are paused while your delivery record is reviewed, so you cannot take this pool. " +
        "Classes you have already sold are unaffected.";
    } else if (partnerView.refusal === "VERIFICATION_PENDING" || partnerView.refusal === "ROLE_NOT_HELD") {
      verificationNote = "Finish your verification to take learning pools. This applies regardless of price.";
    } else {
      verificationNote =
        `You are not verified in ${campaignVerticalLabel} yet, so you cannot ` +
        `${choiceMode ? "offer to teach" : "accept"} this learning pool. ` +
        "Verification applies to every track separately, regardless of price.";
    }
  }

  /*
   * 265: who started it, read from the pool's own row. `summary()` cannot
   * know (its projection has no `origin`), and a row this viewer may not
   * read gives no label at all rather than a guessed one.
   */
  const originLabel = await data.campaigns.get(campaign.id)
    .then((row) => row?.origin === "mentor"
      ? `started by a ${terms.partnerLower}`
      : row?.origin === "learner" ? "requested by learners" : null)
    .catch(() => null);

  // 265: the creator's side — offers, the choice, and invitations.
  const showChoicePanel = Boolean(
    partnerView && choiceMode && isOriginator
      && campaign.status === "open_to_mentors" && !campaign.mentorId,
  );
  const offerFaces = showChoicePanel && partnerView
    ? await avatarUrlsFor(partnerView.offers.map((o) => o.partnerId)).catch(() => new Map<string, string>())
    : new Map<string, string>();

  const showMentorActions =
    eligibleToAccept || (isAssignedMentor && campaign.status === "mentor_accepted" && !session);

  const tierInfo = showMentorActions && identity
    ? await selectableTiers(identity.userId)
    : { enabled: false, tiers: [], defaultTier: "flexible" as const };

  /*
   * ⚠️  NOT ON A POOL THAT IS OVER. IT USED TO RENDER ON EXPIRED ONES.
   *
   *     The waiting room is headed "While the pool fills — Prepare before
   *     the class unlocks", and carries an `+ Add resource` button and a
   *     live question composer reading "Questions can still be submitted
   *     now."
   *
   *     On an EXPIRED pool all of that rendered, roughly 40px below
   *     "This pool expired before enough people joined. Nobody was
   *     charged." So one screen said the pool had failed and nobody was
   *     charged, invited the learner to prepare for a class that will
   *     never happen, told them questions could still be submitted, and
   *     then finished with "This learning pool is closed."
   *
   *     `!session` already hid it once a class existed. Terminal states
   *     were the gap: they have no session either, so they fell through
   *     the same gate as a pool still gathering.
   */
  const poolIsOver = ["expired", "cancelled"].includes(campaign.status);
  const waitingRoomVisible =
    config.flags.enableCampaignWaitingRoom === true &&
    Boolean(identity) &&
    !session &&
    !poolIsOver &&
    (joined || isOriginator || isAssignedMentor);
  const waitingRoom = waitingRoomVisible
    ? await data.campaigns.waitingRoom(campaign.id).catch(() => null)
    : null;
  const socialCardsEnabled = config.flags.enableCampaignSocialCards === true;

  /*
   * 214. Read here rather than inside the component so a signed-out
   * visitor gets it server-rendered — this is the section somebody reads
   * BEFORE deciding to join, so it must be in the first paint and in the
   * HTML a crawler sees, not fetched after hydration.
   *
   * `.catch(() => null)` makes the section absent rather than taking the
   * whole pool page down with it. Rule 7 cuts the other way here: the
   * page itself is not the money surface, and a pool that will not load
   * is worse than a pool with no FAQ.
   */
  const faq = config.flags.enablePoolFaq === true
    ? await data.faq.forParent({ campaignId: campaign.id }).catch(() => null)
    : null;

  /* Falls back to /discover, not /campaigns — there is no campaigns index.
     These pages are entered from discover, search, topics and the learner
     home, so the fallback has to be the one that always exists. */
  const back = await backTarget({ href: "/discover", label: "Back to Discover" });

  return (
    <div className="mx-auto max-w-2xl py-6">
      <BackLink href={back.href} label={back.label} />
      {/*
        The same domain band Discover's cards and the class page carry. This
        surface had none of it — see the note on `/sessions/[id]`. Existing
        primitive, existing hue, no palette change. Rounded for the reason
        given there: standing alone, square edges read as a cropped banner.
      */}
      {/* 8 Oct: one header card with the thin track rule, as on the class
          page — the pastel band with circles was the decoration the
          design-system brief removes. The seats below are this page's hero. */}
      {/* 252: a signed-out visitor on a shared pool link has told us their track. */}
      {!identity && config.flags.enableLandingFieldChoice === true && <RememberFieldSeen trackKey={campaign.verticalKey} from="pool" />}
      <header className="card mt-2 overflow-hidden p-0">
        <DomainArtwork
          verticalKey={campaign.verticalKey}
          verticalLabel={campaignVerticalLabel}
          category={config.verticals.find((v) => v.key === campaign.verticalKey)?.category ?? null}
          rule
        />
        <div className="p-5 sm:p-6">
          <p className="eyebrow">{campaignVerticalLabel}{originLabel ? ` · ${originLabel}` : ""}</p>
          <h1 className="mt-2 text-3xl font-bold leading-tight">{campaign.title}</h1>
          {campaign.description && (
            <p className="mt-3 text-content text-muted-foreground">{campaign.description}</p>
          )}
        </div>
      </header>

      {/*
        Migration 144. The learner who started the group fixes their own
        words; staff change the terms. Both stop once a partner accepts —
        from then on the description is part of what they agreed to teach,
        so the server refuses and these controls are simply absent.
      */}
      {editableNow && (isOriginator || viewerIsAdmin) && (
        <div className="mt-6">
          <EditableDetails
            endpoint={`/api/campaigns/${id}`}
            title={campaign.title}
            description={campaign.description}
            label="group"
            helpHref={changeRequestOn ? changeRequestHref("pool", id) : "/support"}
            showPreview={false}
          />
        </div>
      )}

      {/* 259: for the creator, including AFTER editing closes — which is
          exactly when "I can't change this" happens. Support, pre-filled. */}
      {isOriginator && changeRequestOn && <ChangeRequestLink kind="pool" id={id} className="mt-4" />}

      {/* A pool is discoverable BY DESIGN — that visibility is what attracts
          a partner — so a learner has no control over it and this is the
          only way one gets hidden, e.g. on a complaint. */}
      {editableNow && viewerIsAdmin && (
        <div className="mt-4">
          <AdminVisibilityControl
            entityType="campaign"
            entityId={id}
            current={campaign.visibility}
          />
        </div>
      )}

      {editableNow && viewerIsAdmin && (
        <div className="mt-4">
          <TermsEditor
            kind="campaign"
            id={id}
            currentVertical={campaign.verticalKey}
            currentPaise={campaign.perLearnerPaise}
            verticals={config.verticals.map((v) => ({ key: v.key, label: v.label }))}
            seatsHeld={campaign.learnerCount}
          />
        </div>
      )}

      {/*
        ⚠️  THE STAGE COMES FIRST, AND THE STATS ARE NOW SUPPORTING DETAIL.
            This page used to open with "Per learner · Committed · Pooled
            value" and never state in words where the pool was or what had
            to happen next — while the CARD that links here already did,
            through `poolStage`. Same pool, two vocabularies, and the page a
            learner actually decides on had the worse one. `poolStage.ts`
            forbids both the divergence and the pooled-total headline in its
            own comments.
      */}
      <PoolStagePanel
        className="mt-6"
        input={{
          status: campaign.status,
          learnerCount: campaign.learnerCount,
          floorLearners: campaign.floorLearners,
          viable: campaign.viable,
          mentorName: mentor?.fullName ?? null,
          scheduledAt: session?.scheduledAt ?? null,
        }}
      />

      {/*
        The promise the whole mechanic rests on, said BEFORE it matters.
        Until 3 Oct 2026 the page only said "Nobody was charged" after a pool
        had already expired; a learner deciding whether to commit was never
        told what happens if it does not fill, or when it closes. A date,
        not a countdown (poolStage.ts: never a countdown). Money is only
        captured once a partner accepts, so "nobody is charged" is exact.
      */}
      {(campaign.status === "gathering_learners" || campaign.status === "open_to_mentors") && campaign.expiresAt && (
        <p className="mt-3 text-sm text-muted-foreground">
          If no {terms.partnerLower} {choiceMode ? "is chosen" : "accepts"} by{" "}
          <SessionTime utc={campaign.expiresAt} canonicalTz="Asia/Kolkata" />, this pool closes
          {free ? "." : " and nobody is charged."}
        </p>
      )}

      {/*
        ⚠️  THE POOLED TOTAL IS THE PARTNER'S NUMBER, SO IT IS SHOWN TO THE
            PARTNER — not deleted. Demoting it out of the learner's headline
            is right; removing it outright would take away the figure a
            partner decides on, and `CampaignMentorActions` does not repeat
            it anywhere.
      */}
      <dl className={`mt-4 grid grid-cols-2 gap-2 sm:gap-3 ${showMentorActions || isAssignedMentor ? "sm:grid-cols-3" : ""}`}>
        {/*
          ⚠️  PAST TENSE ONCE THE POOL IS OVER.

              "You pay / ₹1,000 / same for everyone" rendered unchanged and
              at full prominence on an EXPIRED pool, about 40px under
              "Nobody was charged." Present tense, no qualifier — so one
              screen both claimed and denied a charge, which is the single
              money-copy rule this product does not break anywhere else.
        */}
        <Stat
          label={poolIsOver ? "Would have been" : "You pay"}
          value={free ? "Free" : rupees(campaign.perLearnerPaise)}
          note={
            poolIsOver
              ? "not charged"
              : free ? "no payment step" : "per learner"
          }
        />
        {/*
          "Needed to run · 2 learners" read as "two MORE are needed", which
          is false once two have already joined. It is a threshold, not a
          shortfall — the shortfall is in the stage panel above, where it
          belongs and where it changes.
        */}
        <Stat label="Minimum to run" value={String(campaign.floorLearners)}
          note={campaign.floorLearners === 1 ? "learner" : "learners"} />
        {(showMentorActions || isAssignedMentor) && !free && (
          <Stat label="Pooled so far" value={rupees(campaign.pooledPaise)}
            note={`what a ${terms.partnerLower} is offered`} />
        )}
      </dl>

      {/*
        ⚠️  MOVED UP FROM THE BOTTOM OF THE PAGE (3 Oct 2026 UI review).
            CampaignActions' own header calls inviting "the single most
            important action on this page", and it sat last — below the
            partner card, the outline, the FAQ, the waiting room and the
            share kit, around 1,700px down on a phone. Joined / invite /
            accepted now sit directly under the stage and the numbers that
            explain them.
      */}
      <CampaignActions
        campaignId={campaign.id}
        status={campaign.status}
        joined={joined}
        canInvite={joined || isOriginator}
        signedIn={Boolean(identity)}
        hasSession={Boolean(session)}
        payNowHref={payNowHref}
        mentorReviewAvailable={eligibleToAccept}
      />

      {campaignInsightsEnabled && isOriginator && (
        <CampaignCreatorReachCard campaignId={campaign.id} className="mt-4" />
      )}

      {mentor && (
        <div className="card mt-6 border border-success/30 bg-success/10 p-4">
          <p className="eyebrow">{terms.partner}</p>
          <p className="mt-1 text-sm">
            <Link href={`/mentors/${mentor.userId}`} className="font-bold underline hover:text-primary">
              {mentor.fullName ?? terms.partner}
            </Link>{" "}
            <span className="text-muted-foreground">· {mentor.verifiedTitle}</span>
          </p>
        </div>
      )}

      {session && (
        <div className="card mt-4 p-4">
          <p className="eyebrow">Confirmed</p>
          <p className="mt-1 text-sm">
            This learning pool became a class.{" "}
            <Link href={`/sessions/${session.id}`} className="font-semibold underline hover:text-primary">
              Open it
            </Link>
          </p>
        </div>
      )}

      {/* What the partner said they would teach. Directly under who they
          are — the two answer one question together — and absent entirely
          until a partner has accepted. */}
      <MentorOutline outline={campaign.mentorOutline} className="mt-4" />

      {(showMentorActions || verificationNote) && (
        <CampaignMentorActions
          campaignId={campaign.id}
          verticalKey={campaign.verticalKey}
          verticalLabel={campaignVerticalLabel}
          free={free}
          status={campaign.status}
          isAssignedMentor={isAssignedMentor}
          eligibleToAccept={eligibleToAccept}
          verificationNote={verificationNote}
          tiersEnabled={tierInfo.enabled}
          tiers={tierInfo.tiers}
          defaultTier={tierInfo.defaultTier}
          choiceMode={choiceMode}
          myOffer={partnerView?.myOffer ? { id: partnerView.myOffer.id, outline: partnerView.myOffer.outline } : null}
          invitedMe={partnerView?.invitedMe === true}
        />
      )}

      {showChoicePanel && partnerView && (
        <PoolPartnerChoicePanel
          campaignId={campaign.id}
          verticalLabel={campaignVerticalLabel}
          partnerLabel={terms.partnerLower}
          offers={partnerView.offers.map((o) => ({ ...o, imageUrl: offerFaces.get(o.partnerId) ?? null }))}
          invites={partnerView.invites}
          canChoose={partnerView.canChoose}
          canInvite={partnerView.canInvite}
          deadlinePassed={partnerView.deadlinePassed}
        />
      )}

      {config.flags.enableCampaignOwnershipTransfer === true || config.flags.enableCampaignMentorReplacement === true || config.flags.enableCampaignExtensions === true ? (
        <CampaignControlPanel
          campaignId={campaign.id}
          canOptOut={config.flags.enableCampaignOwnershipTransfer === true && Boolean(identity && (isOriginator || isAssignedMentor)) && !session}
          canRequestReplacement={config.flags.enableCampaignMentorReplacement === true && Boolean(identity && (isOriginator || isAssignedMentor)) && !session}
          canExtend={config.flags.enableCampaignExtensions === true && Boolean(identity && isOriginator) && campaign.status === "expired" && !session}
          pendingOffer={pendingControlOffer}
        />
      ) : null}

      {faq && <PoolFaq endpoint={`/api/campaigns/${campaign.id}/faq`} initial={faq} />}

      {waitingRoom && (
        <CampaignWaitingRoom
          campaignId={campaign.id}
          initialRoom={waitingRoom}
          accepted={campaign.status === "mentor_accepted"}
        />
      )}

      {socialCardsEnabled && (joined || isOriginator) && (
        <CampaignShareKit
          campaignId={campaign.id}
          canInvite={joined || isOriginator}
          shareText={shareText}
          shareTitle={`${campaign.title} · AimRally`}
          destinationUrl={session ? `/sessions/${session.id}` : `/campaigns/${campaign.id}`}
        />
      )}

      {config.flags.enablePromoteChannels === true && <PromoteSlot campaign={campaign} />}
      {config.flags.enableCampaignDemandSignals === true && <DemandSignalsSlot campaign={campaign} />}

      {/* A real, visible detail-page open only. Members and the assigned
          partner are already part of this pool, so neither is audience reach. */}
      {campaignInsightsEnabled && identity && !isOriginator && !joined && !isAssignedMentor && (
        <CampaignViewBeacon campaignId={campaign.id} viewerId={identity.userId} />
      )}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card min-w-0 p-3 sm:p-4">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-2xl font-bold">{value}</dd>
      <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{note}</p>
    </div>
  );
}
