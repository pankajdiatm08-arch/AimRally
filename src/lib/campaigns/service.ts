/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CAMPAIGN SERVICE — where the invite-mechanic events actually happen
 * ═══════════════════════════════════════════════════════════════════════
 *  S9.2 is "wire notify() into the places events happen", and this is that
 *  place. The notification calls live here rather than in the route
 *  handlers for one reason: the same five events are also raised by the
 *  scheduled sweep, and an event that fires from a route but not from cron
 *  is a silent gap nobody notices until a learner misses a deadline.
 *
 *  Every notify() is keyed by an entity id that is stable across retries,
 *  so the unique constraint on notification_log does the deduplication:
 *
 *    invite_received          → entityId = invite id     (one per invite)
 *    invite_accepted          → entityId = invite id     (one per invite)
 *    pool_reached_floor       → entityId = campaign id   (one per member)
 *    mentor_accepted_campaign → entityId = campaign id   (one per member)
 *    campaign_expiring        → entityId = campaign id   (one per member)
 *
 *  Notifications never block the mutation that caused them. The write has
 *  already committed by the time they run; a provider outage must not
 *  unwind a learner joining a pool.
 */
import { randomUUID } from "crypto";
import { serviceStore, store, DataError } from "@/lib/db";
import type { Campaign, CampaignOrigin, CampaignSummary } from "@/lib/db";
import { isEnabled, isVerticalEnabled } from "@/lib/config/flags";
import { notify, notifyAll } from "@/lib/notifications/service";
import { announceNewCampaign } from "@/lib/mentors/follows";
import { poolPartnerChoiceOn } from "./partnerChoice";

/** Feature 16: an unused invite link expires after 14 days. */
export const INVITE_TTL_DAYS = 14;
/** Feature 16: invite abuse guard. */
export const MAX_INVITES_PER_DAY = 50;
/** Feature 16: the invite chain is recorded up to 3 levels deep. */
export const MAX_INVITE_DEPTH = 3;
/** How long before the deadline a struggling campaign warns its members. */
export const EXPIRY_WARNING_HOURS = 48;

const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(from: Date, days: number): string {
  return new Date(from.getTime() + days * DAY_MS).toISOString();
}

async function displayName(userId: string): Promise<string> {
  // Service-role: a learner cannot read a peer's profile under RLS, and
  // composing "X invited you" is exactly the case this store exists for.
  const profile = await serviceStore().identity.getProfile(userId);
  return profile?.fullName ?? "A peer";
}

/**
 * A campaign becomes claimable the moment its pooled value reaches the
 * viability marker AND it has enough committed learners to run. Called
 * after anything that can grow the pot.
 *
 * Only flips the status — the caller decides whether this transition is
 * worth a notification, because creation reaching viability instantly (a
 * one-person campaign priced at its own marker) is not news to anyone.
 */
async function openToMentorsIfViable(summary: CampaignSummary): Promise<CampaignSummary> {
  if (summary.status !== "gathering_learners") return summary;
  if (!summary.viable || summary.learnerCount < summary.floorLearners) return summary;

  /**
   * ⚠️  COMPARE-AND-SET, NOT A BARE WRITE (168).
   *
   *     `summary` was read before this line, so the two checks above are
   *     decided on a snapshot. An unconditional update therefore wrote
   *     `open_to_mentors` over whatever had happened in between — including
   *     `expired` from the sweep and `mentor_accepted` from another mentor,
   *     which reopened a claimed campaign for a second one.
   *
   *     The returned status is what is ACTUALLY in force now, so the caller's
   *     "did I open it?" test compares against reality rather than against
   *     the optimism of this function.
   */
  const now = await store().campaigns.setStatusIf(
    summary.id, "gathering_learners", "open_to_mentors"
  );
  return { ...summary, status: now };
}

async function announce(
  memberIds: readonly string[],
  eventType: Parameters<typeof notify>[0]["eventType"],
  entityId: string,
  payload: Record<string, unknown>
): Promise<void> {
  await notifyAll(memberIds, (userId) => ({ userId, eventType, entityId, payload }));
}

export async function createCampaign(input: {
  originatorId: string;
  title: string;
  verticalKey: string;
  description: string | null;
  perLearnerPaise: number;
  viabilityPaise: number;
  floorLearners: number;
  expiresInDays: number;
  mentorSlots?: number;
  /**
   * 265. The creator's active role at creation: a partner gathering a group
   * is `mentor`, everyone else `learner`. The database refuses `mentor` from
   * anybody without an active partner role, so the label can be trusted.
   */
  origin?: CampaignOrigin;
}): Promise<CampaignSummary> {
  // Fail closed: no flag, no campaign.
  if (!(await isEnabled("enableStudentCampaigns"))) {
    throw new DataError("FEATURE_DISABLED");
  }
  if (!(await isVerticalEnabled(input.verticalKey))) {
    throw new DataError("VERTICAL_DORMANT", `${input.verticalKey} is not currently available`);
  }

  const data = store();
  const id = randomUUID();
  const now = new Date();

  await data.campaigns.create({
    id,
    originatorId: input.originatorId,
    title: input.title,
    verticalKey: input.verticalKey,
    description: input.description,
    perLearnerPaise: input.perLearnerPaise,
    viabilityPaise: input.viabilityPaise,
    floorLearners: input.floorLearners,
    mentorSlots: input.mentorSlots ?? 1,
    expiresAt: addDays(now, input.expiresInDays),
    createdAt: now.toISOString(),
    origin: input.origin ?? "learner",
  });

  // The originator is the first committed learner, at depth 0.
  await data.campaigns.addMember({
    campaignId: id,
    userId: input.originatorId,
    invitedBy: null,
    inviteDepth: 0,
    joinedAt: now.toISOString(),
  });

  const summary = await data.campaigns.summary(id);
  if (!summary) throw new DataError("INTERNAL_ERROR", "campaign vanished after creation");

  /*
   * ⚠️  ANNOUNCED TO THE ORIGINATOR'S FOLLOWERS, AND FAILING CLOSED ON
   *     COSMETICS RATHER THAN ON THE CAMPAIGN.
   *
   *     A pool exists the moment it is created; telling people about it is
   *     the cheapest possible re-engagement and the one thing that gets it
   *     to its floor. But a notification failure must NOT destroy a pool
   *     that was created successfully — the learner would see an error and
   *     the row would already be there. Rule 7 permits failing open on
   *     cosmetics, and this is the case it was written for.
   *
   *     `announceNewCampaign` no-ops unless `enableMentorFollows` is on and
   *     somebody actually follows this person, so the ordinary path costs
   *     one cheap read.
   */
  void announceNewCampaign({
    mentorId: input.originatorId,
    campaignId: id,
    campaignTitle: input.title,
    verticalLabel: null,
  }).catch((e) => {
    console.error("[campaigns] could not announce to followers", e);
  });

  return openToMentorsIfViable(summary);
}

/** 311. Control transfer is fail-closed and enforced again by the database RPC. */
export async function optOutCampaignControl(input: {
  campaignId: string;
  reason: string;
}): Promise<Record<string, unknown>> {
  if (!(await isEnabled("enableCampaignOwnershipTransfer"))) {
    throw new DataError("FEATURE_DISABLED");
  }
  if (input.reason.trim().length < 10) throw new DataError("VALIDATION_FAILED", "Give a reason of at least 10 characters.");
  return store().campaigns.optOutControl(input.campaignId, input.reason.trim());
}

/** 311. A replacement request never grants payment custody or exposes shares. */
export async function requestCampaignMentorReplacement(input: {
  campaignId: string;
  requestedSlots: number;
  reason: string;
}): Promise<Record<string, unknown>> {
  if (!(await isEnabled("enableCampaignMentorReplacement"))) {
    throw new DataError("FEATURE_DISABLED");
  }
  if (input.reason.trim().length < 10) throw new DataError("VALIDATION_FAILED", "Give a reason of at least 10 characters.");
  return store().campaigns.requestMentorReplacement(input.campaignId, input.requestedSlots, input.reason.trim());
}

export async function extendCampaign(input: { campaignId: string; reason: string }): Promise<Record<string, unknown>> {
  if (!(await isEnabled("enableCampaignExtensions"))) throw new DataError("FEATURE_DISABLED");
  if (input.reason.trim().length < 10) throw new DataError("VALIDATION_FAILED", "Give a reason of at least 10 characters.");
  return store().campaigns.extendCampaign(input.campaignId, input.reason.trim());
}

export async function respondCampaignControlOffer(input: { offerId: string; decision: "accept" | "decline" }): Promise<Record<string, unknown>> {
  if (!(await isEnabled("enableCampaignOwnershipTransfer"))) throw new DataError("FEATURE_DISABLED");
  return store().campaigns.respondControlOffer(input.offerId, input.decision);
}

export async function createInvite(input: {
  inviterId: string;
  campaignId: string;
  inviteeUserId: string | null;
  inviteeContact: string | null;
  origin: string;
}): Promise<{ invite: { id: string; token: string; url: string; expiresAt: string } }> {
  if (!(await isEnabled("enableConsumerPooling"))) {
    throw new DataError("FEATURE_DISABLED");
  }

  const data = store();
  const campaign = await data.campaigns.get(input.campaignId);
  if (!campaign) throw new DataError("NOT_FOUND", "no such campaign");
  if (campaign.status !== "gathering_learners" && campaign.status !== "open_to_mentors") {
    throw new DataError("CAMPAIGN_CLOSED");
  }

  // Feature 16: a learner who joined via an invite can invite others too,
  // so membership — not originator-ship — is the permission.
  const members = await data.campaigns.members(input.campaignId);
  const me = members.find((m) => m.userId === input.inviterId);
  if (!me) throw new DataError("FORBIDDEN", "join the campaign before inviting others");

  /*
   * ⚠️  272: A BLOCK, EITHER WAY, STOPS A NAMED INVITE — AND SAYS NOTHING.
   *
   *     Nothing consulted the block here, so a partner a learner had blocked
   *     could still put a pool invite (and its notification) in front of
   *     them. Refused as an ordinary NOT_FOUND, never BLOCKED: the inviter
   *     must not learn from the answer that the other person blocked them.
   *     The database refuses the same insert by trigger (272); this check is
   *     the one the mock driver, which has no triggers, can make.
   */
  if (input.inviteeUserId && (await data.safety.isBlocked(input.inviterId, input.inviteeUserId))) {
    throw new DataError("NOT_FOUND", "no such person");
  }

  const since = new Date(Date.now() - DAY_MS).toISOString();
  if ((await data.campaigns.countInvitesSince(input.inviterId, since)) >= MAX_INVITES_PER_DAY) {
    throw new DataError("INVITE_LIMIT_REACHED");
  }

  const id = randomUUID();
  const token = randomUUID().replace(/-/g, "");
  const invite = await data.campaigns.createInvite({
    id,
    campaignId: input.campaignId,
    token,
    inviterId: input.inviterId,
    inviteeId: input.inviteeUserId,
    inviteeContact: input.inviteeContact,
    depth: Math.min(me.inviteDepth + 1, MAX_INVITE_DEPTH),
    expiresAt: addDays(new Date(), INVITE_TTL_DAYS),
    createdAt: new Date().toISOString(),
  });

  const url = `${input.origin}/invite/${token}`;

  // ── EVENT: invite_received ──
  // Only a known platform user has somewhere to be notified. A link handed
  // out over WhatsApp by the learner themselves carries its own delivery.
  if (input.inviteeUserId) {
    await notify({
      userId: input.inviteeUserId,
      eventType: "invite_received",
      entityId: invite.id,
      payload: {
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        perLearnerPaise: campaign.perLearnerPaise,
        inviterName: await displayName(input.inviterId),
        inviteUrl: url,
      },
    });
  }

  return { invite: { id: invite.id, token, url, expiresAt: invite.expiresAt } };
}

export async function acceptInvite(input: { token: string }): Promise<CampaignSummary> {
  const data = store();
  // Read the invite before redeeming it: afterwards its status has moved,
  // and the notification still needs to name who sent it.
  const invite = await data.campaigns.inviteByToken(input.token);

  const result = await data.campaigns.redeemInvite(input.token);
  const summary = await data.campaigns.summary(result.campaignId);
  if (!summary) throw new DataError("NOT_FOUND", "no such campaign");

  if (result.joined && invite) {
    // ── EVENT: invite_accepted ── to the person who sent it.
    await notify({
      userId: invite.inviterId,
      eventType: "invite_accepted",
      entityId: invite.id,
      payload: {
        campaignId: summary.id,
        campaignTitle: summary.title,
        learnerCount: summary.learnerCount,
        pooledPaise: summary.pooledPaise,
      },
    });
  }

  // ── EVENT: pool_reached_floor ── to everyone, when the pot gets there.
  const opened = await openToMentorsIfViable(summary);
  if (opened.status === "open_to_mentors" && summary.status === "gathering_learners") {
    await announce(
      await data.campaigns.memberIds(summary.id),
      "pool_reached_floor",
      summary.id,
      {
        campaignTitle: summary.title,
        learnerCount: summary.learnerCount,
        pooledPaise: summary.pooledPaise,
      }
    );
  }
  return opened;
}

/** Join directly from the shared public pool URL. */
export async function joinCampaign(input: { campaignId: string; userId: string }): Promise<CampaignSummary> {
  if (!(await isEnabled("enableConsumerPooling"))) {
    throw new DataError("FEATURE_DISABLED");
  }

  const data = store();
  const campaign = await data.campaigns.get(input.campaignId);
  if (!campaign) throw new DataError("NOT_FOUND", "no such campaign");
  if (campaign.status !== "gathering_learners" && campaign.status !== "open_to_mentors") {
    throw new DataError("CAMPAIGN_CLOSED");
  }

  await data.campaigns.addMember({
    campaignId: input.campaignId,
    userId: input.userId,
    invitedBy: null,
    inviteDepth: 0,
    joinedAt: new Date().toISOString(),
  });

  const summary = await data.campaigns.summary(input.campaignId);
  if (!summary) throw new DataError("NOT_FOUND", "no such campaign");

  const opened = await openToMentorsIfViable(summary);
  if (opened.status === "open_to_mentors" && summary.status === "gathering_learners") {
    await announce(
      await data.campaigns.memberIds(summary.id),
      "pool_reached_floor",
      summary.id,
      {
        campaignTitle: summary.title,
        learnerCount: summary.learnerCount,
        pooledPaise: summary.pooledPaise,
      }
    );
  }
  return opened;
}

export async function declineInvite(token: string): Promise<void> {
  const data = store();
  const invite = await data.campaigns.inviteByToken(token);
  if (!invite) throw new DataError("NOT_FOUND", "no such invite");
  await data.campaigns.setInviteStatus(invite.id, "declined");
}

export async function mentorAcceptCampaign(input: {
  campaignId: string;
  outline: string;
}): Promise<CampaignSummary> {
  const data = store();
  const result = await data.campaigns.acceptAsMentor(input.campaignId, input.outline);

  const summary = await data.campaigns.summary(input.campaignId);
  if (!summary) throw new DataError("NOT_FOUND", "no such campaign");

  // ── EVENT: mentor_accepted_campaign ── every committed learner hears that
  // the price locked. Nothing is owed yet: there is no class to pay for
  // until the partner confirms one (265).
  await announce(
    await data.campaigns.memberIds(input.campaignId),
    "mentor_accepted_campaign",
    input.campaignId,
    {
      campaignTitle: summary.title,
      mentorName: await displayName(result.mentorId),
      perLearnerPaise: summary.perLearnerPaise,
    }
  );

  return summary;
}

// ═══════════════════════════════════════════════════════════════════════
//  265 — the pool's creator chooses its partner (enablePoolPartnerChoice)
// ═══════════════════════════════════════════════════════════════════════

/**
 * What "take this pool" means right now: accept it (the first-come rule,
 * unchanged while the switch is off) or offer to teach it (the creator
 * decides). One entry point, so an old client posting to `/accept` with the
 * switch on makes an offer rather than being refused.
 */
export async function takePool(input: { campaignId: string; outline: string; partnerId: string }): Promise<
  | { kind: "accepted"; campaign: CampaignSummary }
  | { kind: "offered"; offerId: string }
> {
  if (await poolPartnerChoiceOn()) {
    const offer = await offerToTeachPool(input);
    return { kind: "offered", offerId: offer.offerId };
  }
  try {
    return { kind: "accepted", campaign: await mentorAcceptCampaign(input) };
  } catch (e) {
    // The database is the authority on the rule. If it says the creator
    // chooses — the switch moved, or this read failed closed — make the
    // offer the partner was trying to make, rather than refuse them.
    if (e instanceof DataError && e.code === "CREATOR_CHOOSES_PARTNER") {
      const offer = await offerToTeachPool(input);
      return { kind: "offered", offerId: offer.offerId };
    }
    throw e;
  }
}

/*
 * The three below do not read the switch themselves: each RPC refuses with
 * FEATURE_DISABLED while `pool_partner_choice_on()` is false, and one
 * authority is better than two reads that could disagree for a second.
 */
export async function offerToTeachPool(input: {
  campaignId: string; outline: string; partnerId: string;
}): Promise<{ offerId: string }> {
  const offer = await store().campaigns.offerToTeach(input.campaignId, input.outline);

  // ── EVENT: pool_offer_received ── to the creator, once per offer.
  await notify({
    userId: offer.originatorId,
    eventType: "pool_offer_received",
    entityId: `${input.campaignId}:${offer.offerId}`,
    payload: {
      campaignId: input.campaignId,
      campaignTitle: offer.campaignTitle,
      partnerName: await displayName(input.partnerId),
      invited: offer.invited,
    },
  });
  return { offerId: offer.offerId };
}

/** Taking back your own offer. Works with the switch off: it only removes. */
export async function withdrawPoolOffer(offerId: string): Promise<{ offerId: string; campaignId: string }> {
  return store().campaigns.withdrawOffer(offerId);
}

export async function invitePartnerToPool(input: {
  campaignId: string; username: string; inviterId: string;
}): Promise<{ partnerId: string; partnerName: string | null; invited: boolean }> {
  const result = await store().campaigns.invitePartner(input.campaignId, input.username);

  // ── EVENT: pool_partner_invited ── once per partner per pool: the entity
  // id is the pair, so inviting twice notifies once.
  if (result.invited) {
    await notify({
      userId: result.partnerId,
      eventType: "pool_partner_invited",
      entityId: `${input.campaignId}:${result.partnerId}`,
      payload: {
        campaignId: input.campaignId,
        campaignTitle: result.campaignTitle,
        inviterName: await displayName(input.inviterId),
      },
    });
  }
  return { partnerId: result.partnerId, partnerName: result.partnerName, invited: result.invited };
}

/**
 * The creator chooses an offer. The database makes the same transition an
 * accept makes; this tells the three audiences that it happened.
 */
export async function choosePoolPartner(offerId: string): Promise<CampaignSummary> {
  const data = store();
  const chosen = await data.campaigns.choosePartner(offerId);

  const summary = await data.campaigns.summary(chosen.campaignId);
  if (!summary) throw new DataError("NOT_FOUND", "no such campaign");
  const partnerName = await displayName(chosen.mentorId);

  // ── EVENT: pool_offer_chosen ── to the partner who now teaches it.
  await notify({
    userId: chosen.mentorId,
    eventType: "pool_offer_chosen",
    entityId: `${chosen.campaignId}:${offerId}`,
    payload: { campaignId: chosen.campaignId, campaignTitle: chosen.campaignTitle },
  });

  // ── EVENT: pool_offer_closed ── to every other partner who offered.
  for (const other of chosen.closed) {
    await notify({
      userId: other.partnerId,
      eventType: "pool_offer_closed",
      entityId: `${chosen.campaignId}:${other.offerId}`,
      payload: { campaignId: chosen.campaignId, campaignTitle: chosen.campaignTitle },
    });
  }

  // ── EVENT: mentor_accepted_campaign ── the members, exactly as an accept.
  await announce(
    await data.campaigns.memberIds(chosen.campaignId),
    "mentor_accepted_campaign",
    chosen.campaignId,
    { campaignTitle: summary.title, mentorName: partnerName, perLearnerPaise: summary.perLearnerPaise },
  );

  return summary;
}

/**
 * Time-based half of S9.2. Postgres has no cron in this deployment, so a
 * scheduled request drives it — see src/app/api/cron/campaign-sweep.
 *
 * Warns members of campaigns close to their deadline, and closes the ones
 * that ran out. No money was ever captured, so expiry costs nobody
 * anything except the notice they are owed.
 */
export async function sweepCampaigns(now = new Date()): Promise<{
  warned: number; expired: number;
  /** 267: partners told their offer closed with an expired pool. */
  offersClosed: number;
}> {
  const data = serviceStore();
  const warnCutoff = new Date(now.getTime() + EXPIRY_WARNING_HOURS * 60 * 60 * 1000).toISOString();
  const dueSoon = await data.campaigns.listExpiringBefore(warnCutoff);

  let warned = 0;
  let expired = 0;
  let offersClosed = 0;

  for (const campaign of dueSoon) {
    const summary = await data.campaigns.summary(campaign.id);
    if (!summary) continue;
    const memberIds = await data.campaigns.memberIds(campaign.id);

    if (campaign.expiresAt <= now.toISOString()) {
      /**
       * ⚠️  ALSO COMPARE-AND-SET, AND THE `from` IS THE CAMPAIGN'S OWN STATUS
       *     rather than a hardcoded one: the sweep legitimately expires a
       *     campaign from either `gathering_learners` or `open_to_mentors`.
       *
       *     Counted as expired only when the move actually happened. The old
       *     code incremented unconditionally, so a campaign a mentor accepted
       *     a moment earlier was reported as expired in the sweep's return
       *     value — a number an operator reads to decide whether demand is
       *     dying.
       */
      const settled = await data.campaigns.setStatusIf(
        campaign.id, campaign.status, "expired"
      );
      if (settled === "expired") {
        expired += 1;

        /**
         * ── EVENT: pool_offer_closed ── 267. Expiring the pool closed its
         * open offers in the database (`trg_pool_offers_close_with_the_pool`);
         * each partner who offered is told once. The entity is the OFFER, the
         * same key the creator's choice uses, so a sweep that runs again — or
         * an offer that already closed by a choice before the pool reopened —
         * notifies nobody twice: notification_log's unique key decides.
         */
        const closed: { offerId: string; partnerId: string }[] =
          await data.campaigns.closedOffers(campaign.id).catch((e: unknown) => {
            console.error("[campaigns] could not read the offers an expired pool closed", e);
            return [];
          });
        for (const offer of closed) {
          await notify({
            userId: offer.partnerId,
            eventType: "pool_offer_closed",
            entityId: `${campaign.id}:${offer.offerId}`,
            payload: { campaignId: campaign.id, campaignTitle: summary.title, reason: "expired" },
          });
          offersClosed += 1;
        }
      }
    }

    // ── EVENT: campaign_expiring ── deduped per member by entity id, so a
    // sweep running every hour still sends exactly one warning each.
    // 265: the status travels with it, because a pool waiting for a partner
    // is not "short of its marker" and inviting more peers will not save it.
    await announce(memberIds, "campaign_expiring", campaign.id, {
      campaignTitle: summary.title,
      expiresAt: summary.expiresAt,
      learnerCount: summary.learnerCount,
      pooledPaise: summary.pooledPaise,
      status: campaign.status,
    });
    warned += memberIds.length;
  }

  return { warned, expired, offersClosed };
}

export type { Campaign, CampaignSummary };
