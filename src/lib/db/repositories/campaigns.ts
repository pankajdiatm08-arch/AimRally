/**
 * Demand campaigns and peer invites — the inversion that is the moat.
 *
 * A learner gathers a paying peer group by invitation FIRST, then recruits
 * a mentor. Two rules from Feature 16 are structural, not cosmetic:
 *
 *   · The per-learner price is fixed for everyone and locks the moment a
 *     mentor accepts. The POT grows as people join; the PRICE never moves.
 *   · Prospective joiners and mentors see the count and the pooled value,
 *     never individual identities.
 *
 * Money is integer paise throughout (rule 1).
 */
import type { CampaignInviteRow, CampaignMemberRow, CampaignRow } from "../rows";
import type {
  Campaign, CampaignCreatorReach, CampaignInvite, CampaignMember, CampaignOrigin, CampaignStatus, CampaignSummary, CampaignWaitingRoom,
  InvitePreview, InviteStatus, InviteVerdict, PoolPartnerInvite, PoolPartnerOffer, PoolPartnerView,
} from "../types";
import { asRow, asRows, assertOk, DataError, enabledTrackKeys, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toCampaign = (r: CampaignRow): Campaign => ({
  id: r.id,
  originatorId: r.originator_id,
  title: r.title,
  verticalKey: r.vertical_key,
  description: r.description,
  perLearnerPaise: r.per_learner_paise,
  viabilityPaise: r.viability_paise,
  floorLearners: r.floor_learners,
  status: r.status,
  mentorId: r.mentor_id,
  mentorOutline: r.mentor_outline,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
  // Absent means public: rows written before 148 have no such column, and
  // reading absence as "not public" would hide the whole catalogue.
  visibility: r.visibility ?? "public",
  // 014's column is NOT NULL DEFAULT 'learner', so a row without it (an
  // older mock CSV) is a learner's request — the default, not a guess.
  origin: r.origin === "mentor" ? "mentor" : "learner",
  campaignOwnerId: r.campaign_owner_id ?? null,
  teachingLeadId: r.teaching_lead_id ?? null,
  mentorSlots: r.mentor_slots,
});

const str = (v: unknown): string => (v == null ? "" : String(v));
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));

/**
 * The reach RPC is deliberately an aggregate-only projection. This mapper is
 * strict so a malformed/mock response cannot accidentally turn an unknown
 * field into a visible viewer detail.
 */
function toCreatorReach(raw: unknown): CampaignCreatorReach {
  const r = (raw ?? {}) as Record<string, unknown>;
  const rawKinds = Array.isArray(r.viewerKinds) ? r.viewerKinds : [];
  const rawSegments = Array.isArray(r.segments) ? r.segments : [];
  const sampleReady = r.sampleReady === true;
  const count = typeof r.uniqueViews === "number" && Number.isFinite(r.uniqueViews)
    ? Math.max(0, Math.floor(r.uniqueViews))
    : null;

  return {
    sampleReady,
    uniqueViews: sampleReady ? count : null,
    viewerKinds: sampleReady
      ? rawKinds.flatMap((item) => {
        const row = item && typeof item === "object" ? item as Record<string, unknown> : null;
        const key = row?.key;
        const value = typeof row?.count === "number" && Number.isFinite(row.count)
          ? Math.max(0, Math.floor(row.count))
          : 0;
        return (key === "learner" || key === "verified_mentor") && value >= 5
          ? [{ key, count: value }]
          : [];
      })
      : [],
    segments: sampleReady
      ? rawSegments.flatMap((item) => {
        const row = item && typeof item === "object" ? item as Record<string, unknown> : null;
        const key = typeof row?.key === "string" ? row.key.trim() : "";
        const label = typeof row?.label === "string" ? row.label.trim() : "";
        const value = typeof row?.count === "number" && Number.isFinite(row.count)
          ? Math.max(0, Math.floor(row.count))
          : 0;
        return key && label && value >= 5 ? [{ key, label, count: value }] : [];
      })
      : [],
    // This is an aggregate freshness boundary, never an event timestamp. An
    // unreadable value falls back to the empty string rather than guessing.
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : "",
  };
}

/** 265. `pool_partner_view` → the domain shape. Unknown values fail closed. */
function toPartnerView(campaignId: string, raw: unknown): PoolPartnerView {
  const r = (raw ?? {}) as Record<string, unknown>;
  const offers = Array.isArray(r.offers) ? (r.offers as Record<string, unknown>[]) : [];
  const invites = Array.isArray(r.invites) ? (r.invites as Record<string, unknown>[]) : [];
  const mine = r.myOffer && typeof r.myOffer === "object" ? (r.myOffer as Record<string, unknown>) : null;
  const statusOf = (v: unknown): PoolPartnerOffer["status"] =>
    v === "open" || v === "withdrawn" || v === "chosen" || v === "closed" ? v : "closed";
  return {
    campaignId: str(r.campaignId ?? campaignId),
    // Only an explicit `true` opens a door (rule 7).
    choiceMode: r.choiceMode === true,
    status: str(r.status) as CampaignStatus,
    deadlinePassed: r.deadlinePassed !== false,
    isCreator: r.isCreator === true,
    inPool: r.inPool === true,
    isPartner: r.isPartner === true,
    refusal: strOrNull(r.refusal),
    canAccept: r.canAccept === true,
    canOffer: r.canOffer === true,
    canChoose: r.canChoose === true,
    canInvite: r.canInvite === true,
    invitedMe: r.invitedMe === true,
    myOffer: mine ? { id: str(mine.id), outline: str(mine.outline), status: str(mine.status), createdAt: str(mine.createdAt) } : null,
    offers: offers.map((o) => ({
      id: str(o.id),
      partnerId: str(o.partnerId),
      partnerName: strOrNull(o.partnerName),
      verifiedTitle: strOrNull(o.verifiedTitle),
      outline: str(o.outline),
      status: statusOf(o.status),
      createdAt: str(o.createdAt),
      holdsTrackCredential: o.holdsTrackCredential === true,
      invited: o.invited === true,
    })),
    invites: invites.map((i): PoolPartnerInvite => ({
      partnerId: str(i.partnerId),
      partnerName: strOrNull(i.partnerName),
      username: strOrNull(i.username),
      invitedAt: str(i.invitedAt),
      offered: i.offered === true,
    })),
  };
}

const toInvite = (r: CampaignInviteRow): CampaignInvite => ({
  id: r.id,
  campaignId: r.campaign_id,
  token: r.token,
  inviterId: r.inviter_id,
  inviteeId: r.invitee_id,
  inviteeContact: r.invitee_contact,
  status: r.status,
  depth: r.depth,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

const toMember = (r: CampaignMemberRow): CampaignMember => ({
  campaignId: r.campaign_id,
  userId: r.user_id,
  invitedBy: r.invited_by,
  inviteDepth: r.invite_depth,
  joinedAt: r.joined_at,
});

export function campaignsRepo(client: ClientGetter) {
  /**
   * ⚠️  THE MEMBER LIST IS PRIVATE, SO ITS LENGTH IS NOT A COUNT.
   *
   *     010's `campaign_members_visible` grants a row to the member, an
   *     admin, or a campaign party — and for a pool still looking for a
   *     partner `mentor_id` is NULL, so a prospective partner is none of
   *     those and correctly reads **zero rows**. Every caller that wanted a
   *     SIZE and used `membersOf(id).length` therefore reported 0 learners
   *     and a pot of ₹0 to exactly the audience the pool exists to
   *     persuade. See migration 200; 010 line 183 had already said counts
   *     must be derived server-side.
   *
   *     This function is now only for callers that genuinely need
   *     IDENTITIES, all of which are parties.
   */
  async function membersOf(campaignId: string): Promise<CampaignMember[]> {
    const sb = await client();
    const { data } = await sb
      .from("campaign_members")
      .select("*")
      .eq("campaign_id", campaignId)
      .order("joined_at");
    return asRows<CampaignMemberRow>(data).map(toMember);
  }

  /**
   * Pool sizes and pooled value, from 200's security-definer aggregate.
   *
   * ⚠️  ABSENT MEANS "NOT YOURS TO KNOW", NOT ZERO — 200 deliberately omits
   *     a pool the caller may not see rather than returning 0, because the
   *     two are otherwise indistinguishable, which is the whole defect.
   *     Falling back to the RLS-visible row count keeps a party's own view
   *     correct without inventing a number for anybody else.
   */
  async function countsFor(campaignIds: string[]): Promise<Map<string, { learnerCount: number; pooledPaise: number }>> {
    const out = new Map<string, { learnerCount: number; pooledPaise: number }>();
    if (campaignIds.length === 0) return out;
    const sb = await client();
    const { data } = await sb.rpc("campaign_learner_counts", { p_campaign_ids: campaignIds });
    for (const row of asRows<{ campaign_id: string; learner_count: number; pooled_paise: number }>(data)) {
      out.set(String(row.campaign_id), {
        learnerCount: Number(row.learner_count ?? 0),
        pooledPaise: Number(row.pooled_paise ?? 0),
      });
    }
    return out;
  }

  /** One pool's size, with the party fallback described on `countsFor`. */
  async function countOf(campaignId: string): Promise<number> {
    const hit = (await countsFor([campaignId])).get(campaignId);
    return hit ? hit.learnerCount : (await membersOf(campaignId)).length;
  }

  /**
   * Viability has two forms, and conflating them is what made free
   * campaigns impossible:
   *
   *   · PAID  — the pooled value must reach the money marker. That is what
   *             makes the work worth a mentor's time.
   *   · FREE  — a pot of zero can never cross a positive threshold, so the
   *             gate is HEADCOUNT. A free session is viable when enough
   *             people have committed to make it worth running.
   */
  type PartnerFacts = {
    mentorName: string | null;
    mentorVerifiedTitle: string | null;
    scheduledAt: string | null;
    partsTotal: number | null;
    partsRemaining: number | null;
  };

  function summarise(
    c: Campaign,
    learnerCount: number,
    partner?: PartnerFacts
  ): CampaignSummary {
    const pooledPaise = learnerCount * c.perLearnerPaise;
    const free = c.perLearnerPaise === 0;
    const viable = free
      ? learnerCount >= c.floorLearners
      : pooledPaise >= c.viabilityPaise && learnerCount >= c.floorLearners;
    return {
      ...c, learnerCount, pooledPaise, viable,
      mentorName: partner?.mentorName ?? null,
      mentorVerifiedTitle: partner?.mentorVerifiedTitle ?? null,
      scheduledAt: partner?.scheduledAt ?? null,
      partsTotal: partner?.partsTotal ?? null,
      partsRemaining: partner?.partsRemaining ?? null,
    };
  }

  /**
   * Resolve the accepted partner and the class date for a batch of campaigns.
   *
   * ⚠️  ONE PAIR OF QUERIES FOR THE WHOLE PAGE, not one per card. The feed
   *     already does `membersOf` per campaign; adding two more round trips
   *     each would make a listing page's cost scale with its length for the
   *     sake of a name.
   *
   *     Only `verified_title` and `full_name` are read. A campaign card is a
   *     shopfront, and nothing else about the partner belongs on it.
   */
  async function partnersFor(campaigns: Campaign[]): Promise<Map<string, PartnerFacts>> {
    const out = new Map<string, PartnerFacts>();
    const withMentor = campaigns.filter((c) => c.mentorId);
    if (withMentor.length === 0) return out;

    const sb = await client();
    const mentorIds = [...new Set(withMentor.map((c) => c.mentorId as string))];

    const [{ data: profiles }, { data: mentorRows }, { data: sessions }] = await Promise.all([
      sb.from("profiles").select("id,full_name").in("id", mentorIds),
      sb.from("mentor_profiles").select("user_id,verified_title").in("user_id", mentorIds),
      sb.from("sessions").select("id,campaign_id,scheduled_at,duration_minutes")
        .in("campaign_id", withMentor.map((c) => c.id)),
    ]);

    /**
     * Milestone coverage, for the late-join case.
     *
     * Parts carry no timestamps of their own — their ends are derived from
     * the class start plus cumulative durations (119) — so "how many are
     * left" has to be computed here rather than filtered in SQL.
     */
    const sessionRows = asRows<{
      id: string; campaign_id: string; scheduled_at: string; duration_minutes: number;
    }>(sessions);

    const chaptersBySession = new Map<string, { duration: number }[]>();
    if (sessionRows.length > 0) {
      const { data: chapters } = await sb
        .from("session_chapters")
        .select("session_id,duration_minutes,sort_order")
        .in("session_id", sessionRows.map((s) => s.id))
        .order("sort_order", { ascending: true });

      for (const c of asRows<{ session_id: string; duration_minutes: number }>(chapters)) {
        const list = chaptersBySession.get(c.session_id) ?? [];
        list.push({ duration: Number(c.duration_minutes ?? 0) });
        chaptersBySession.set(c.session_id, list);
      }
    }

    const coverageOf = (sessionId: string, startsAt: string) => {
      const parts = chaptersBySession.get(sessionId);
      if (!parts || parts.length === 0) return { total: null, remaining: null };
      const start = Date.parse(startsAt);
      if (!Number.isFinite(start)) return { total: parts.length, remaining: parts.length };

      let cursor = start;
      let remaining = 0;
      for (const p of parts) {
        cursor += p.duration * 60_000;
        if (cursor > Date.now()) remaining++;
      }
      return { total: parts.length, remaining };
    };

    const nameOf = new Map(
      asRows<{ id: string; full_name: string | null }>(profiles).map((p) => [p.id, p.full_name])
    );
    const titleOf = new Map(
      asRows<{ user_id: string; verified_title: string | null }>(mentorRows)
        .map((m) => [m.user_id, m.verified_title])
    );
    const sessionOf = new Map(sessionRows.map((s) => [s.campaign_id, s]));

    for (const c of withMentor) {
      const session = sessionOf.get(c.id);
      const coverage = session
        ? coverageOf(session.id, session.scheduled_at)
        : { total: null, remaining: null };

      out.set(c.id, {
        mentorName: nameOf.get(c.mentorId as string) ?? null,
        mentorVerifiedTitle: titleOf.get(c.mentorId as string) ?? null,
        scheduledAt: session?.scheduled_at ?? null,
        partsTotal: coverage.total,
        partsRemaining: coverage.remaining,
      });
    }
    return out;
  }

  async function getRow(campaignId: string): Promise<Campaign | null> {
    const sb = await client();
    const { data } = await sb.from("campaigns").select("id,originator_id,title,vertical_key,description,per_learner_paise,viability_paise,floor_learners,status,mentor_id,mentor_outline,expires_at,created_at,visibility,origin").eq("id", campaignId).maybeSingle();
    const row = asRow<CampaignRow>(data);
    return row ? toCampaign(row) : null;
  }

  return {
    async create(input: {
      id: string;
      originatorId: string;
      title: string;
      verticalKey: string;
      description: string | null;
      perLearnerPaise: number;
      viabilityPaise: number;
      floorLearners: number;
      mentorSlots?: number;
      expiresAt: string;
      createdAt: string;
      /** 265. From the creator's active role. The database refuses `mentor` from a non-partner. */
      origin?: CampaignOrigin;
    }): Promise<Campaign> {
      const sb = await client();
      const { error } = await sb.from("campaigns").insert({
        id: input.id,
        // Written explicitly rather than left to the column default: the
        // mock has no defaults, and created_at drives feed ordering.
        created_at: input.createdAt,
        originator_id: input.originatorId,
        title: input.title,
        vertical_key: input.verticalKey,
        description: input.description,
        per_learner_paise: input.perLearnerPaise,
        viability_paise: input.viabilityPaise,
        floor_learners: input.floorLearners,
        mentor_slots: input.mentorSlots ?? 1,
        status: "gathering_learners",
        expires_at: input.expiresAt,
        origin: input.origin ?? "learner",
      });
      assertOk(error);

      const created = await getRow(input.id);
      if (!created) throw new DataError("INTERNAL_ERROR", "campaign insert did not persist");
      return created;
    },

    get: getRow,

    /**
     * The originating learner's own words (migration 144). Stops being
     * editable once a partner accepts, because from then on the description
     * is part of what they agreed to teach.
     */
    async updateDetails(
      campaignId: string, title: string, description: string | null,
    ): Promise<{ title: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("update_campaign_details", {
        p_campaign_id: campaignId, p_title: title, p_description: description,
      });
      assertOk(error);
      return { title: String(((data ?? {}) as { title?: string }).title ?? title) };
    },

    /** Staff-only change of subject or per-learner price. Requires a reason. */
    async updateTerms(input: {
      campaignId: string;
      vertical: string | null;
      perLearnerPaise: number | null;
      reason: string;
    }): Promise<{ membersAffected: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_update_campaign_terms", {
        p_campaign_id: input.campaignId,
        p_vertical: input.vertical,
        p_per_learner_paise: input.perLearnerPaise,
        p_reason: input.reason,
      });
      assertOk(error);
      return {
        membersAffected: Number(((data ?? {}) as { members_affected?: number }).members_affected ?? 0),
      };
    },

    async summary(campaignId: string): Promise<CampaignSummary | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("campaign_summary_secure", { p_campaign_id: campaignId });
      if (!error && Array.isArray(data) && data[0]) {
        const r = data[0] as Record<string, unknown>;
        const campaign = toCampaign({
          id: String(r.id), originator_id: String(r.originator_id), title: String(r.title),
          vertical_key: String(r.vertical_key), description: r.description == null ? null : String(r.description),
          per_learner_paise: Number(r.per_learner_paise ?? 0), viability_paise: Number(r.viability_paise ?? 0),
          floor_learners: Number(r.floor_learners ?? 1), status: String(r.status) as CampaignStatus,
          mentor_id: r.mentor_id == null ? null : String(r.mentor_id),
          mentor_outline: r.mentor_outline == null ? null : String(r.mentor_outline),
          expires_at: String(r.expires_at), created_at: String(r.created_at),
        });
        const partner = (await partnersFor([campaign])).get(campaign.id);
        return {
          ...campaign,
          // 140's projection does not carry `origin`, so here it is UNKNOWN —
          // never the default. The pool page reads it from the row.
          origin: r.origin === "mentor" ? "mentor" : r.origin === "learner" ? "learner" : null,
          learnerCount: Number(r.learner_count ?? 0), pooledPaise: Number(r.pooled_paise ?? 0),
          viable: r.viable === true,
          mentorName: partner?.mentorName ?? null,
          mentorVerifiedTitle: partner?.mentorVerifiedTitle ?? null,
          scheduledAt: partner?.scheduledAt ?? null,
          partsTotal: partner?.partsTotal ?? null,
          partsRemaining: partner?.partsRemaining ?? null,
        };
      }

      // Lower-environment compatibility for a mock checkout that has not yet
      // learned migration 140. Real Supabase uses the privacy-safe aggregate
      // above so public campaign counts never depend on campaign_members RLS.
      const campaign = await getRow(campaignId);
      if (!campaign) return null;
      return summarise(campaign, await countOf(campaignId));
    },

    /**
     * A best-effort, server-derived record of a meaningful detail-page open.
     * The caller supplies only the campaign id; the RPC decides whether this
     * signed-in person is eligible and never accepts profile data from a
     * browser.
     */
    async recordCreatorView(campaignId: string): Promise<{ recorded: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_campaign_creator_view", {
        p_campaign_id: campaignId,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { recorded: r.recorded === true };
    },

    /**
     * Creator-only, aggregate-only campaign reach. The database withholds
     * totals and small buckets, rather than trusting a client component to
     * hide them after it has already received sensitive counts.
     */
    async creatorReach(campaignId: string): Promise<CampaignCreatorReach> {
      const sb = await client();
      const { data, error } = await sb.rpc("campaign_creator_reach", {
        p_campaign_id: campaignId,
      });
      assertOk(error);
      return toCreatorReach(data);
    },

    /** Service/cron-only retention sweep for the short-lived raw ledger. */
    async purgeCreatorViewEvents(): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("purge_campaign_creator_view_events");
      assertOk(error);
      if (typeof data === "number" && Number.isFinite(data)) return Math.max(0, Math.floor(data));
      const r = (data ?? {}) as Record<string, unknown>;
      return Number(r.purged ?? 0);
    },

    async waitingRoom(campaignId: string): Promise<CampaignWaitingRoom> {
      const sb = await client();
      const { data, error } = await sb.rpc("campaign_waiting_room", { p_campaign_id: campaignId });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      const resources = Array.isArray(r.resources) ? r.resources as Record<string, unknown>[] : [];
      const questions = Array.isArray(r.questions) ? r.questions as Record<string, unknown>[] : [];
      return {
        campaignId: String(r.campaignId ?? campaignId),
        status: String(r.status ?? "gathering_learners") as CampaignStatus,
        canManage: r.canManage === true,
        resources: resources.map((x) => ({
          id: String(x.id ?? ""), kind: String(x.kind ?? "resource") as CampaignWaitingRoom["resources"][number]["kind"],
          title: String(x.title ?? ""), url: x.url == null ? null : String(x.url), note: x.note == null ? null : String(x.note),
          sortOrder: Number(x.sortOrder ?? 100), createdAt: String(x.createdAt ?? ""), canManage: x.canManage === true,
        })),
        questions: questions.map((x) => ({
          id: String(x.id ?? ""), body: String(x.body ?? ""), votes: Number(x.votes ?? 0), voted: x.voted === true,
          createdAt: String(x.createdAt ?? ""), canModerate: x.canModerate === true,
        })),
      };
    },

    async addWaitingResource(input: { campaignId:string; kind:"intro"|"resource"|"checklist"|"link"; title:string; url:string|null; note:string|null; sortOrder?:number }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("add_campaign_waiting_resource", {
        p_campaign_id:input.campaignId,p_kind:input.kind,p_title:input.title,p_url:input.url,p_note:input.note,p_sort_order:input.sortOrder ?? 100,
      });
      assertOk(error); return String(data ?? "");
    },

    async submitWaitingQuestion(campaignId:string, body:string): Promise<string> {
      const sb = await client(); const { data,error } = await sb.rpc("submit_campaign_waiting_question",{p_campaign_id:campaignId,p_body:body});
      assertOk(error); return String(data ?? "");
    },

    async voteWaitingQuestion(questionId:string, voted:boolean): Promise<{voted:boolean;votes:number}> {
      const sb = await client(); const { data,error } = await sb.rpc("vote_campaign_waiting_question",{p_question_id:questionId,p_voted:voted});
      assertOk(error); const r=(data??{}) as Record<string,unknown>; return {voted:r.voted===true,votes:Number(r.votes??0)};
    },

    async moderateWaitingQuestion(questionId:string, hidden:boolean): Promise<void> {
      const sb = await client(); const { error } = await sb.rpc("moderate_campaign_waiting_question",{p_question_id:questionId,p_hidden:hidden}); assertOk(error);
    },

    /** Discovery: student-created campaigns, newest first. */
    /**
     * Pool discovery — the shopfront for campaigns.
     *
     * ⚠️  148/149: an admin who hid a pool hid it from here. A learner cannot
     *     set this themselves, on purpose: a pool's visibility is what
     *     attracts a partner, so hiding your own mostly means nobody teaches
     *     it. The column exists for the case that prompted it — acting on a
     *     complaint about a specific pool.
     */
    async listByStatus(status: CampaignStatus, limit = 50): Promise<CampaignSummary[]> {
      const sb = await client();
      // 270. A pool in a switched-off track is absent from every shopfront
      // that lists pools — see `enabledTrackKeys`. Every caller is one.
      const tracks = await enabledTrackKeys(sb);
      if (tracks.length === 0) return [];
      let query = sb
        .from("campaigns")
        // Public discovery must remain an allow-list projection. In particular,
        // never expose campaign_owner_id/teaching_lead_id or other control
        // fields added by campaign-control migrations to anonymous readers.
        .select("id,originator_id,title,vertical_key,description,per_learner_paise,viability_paise,floor_learners,status,mentor_id,mentor_outline,expires_at,created_at,visibility,origin")
        .eq("status", status)
        .eq("visibility", "public")
        .in("vertical_key", tracks);
      /*
       * ⚠️  265. A POOL PAST ITS DEADLINE IS CLOSED, WHETHER OR NOT THE SWEEP
       *     HAS RUN — 190's rule, "the cron is cleanup, the predicate is the
       *     truth". Accepting one is refused in the database; listing one
       *     invited a partner to a door that will not open. An accepted pool
       *     never expires (168), so the filter is for the two open states.
       */
      if (status === "gathering_learners" || status === "open_to_mentors") {
        query = query.gt("expires_at", new Date().toISOString());
      }
      const { data } = await query
        .order("created_at", { ascending: false })
        .range(0, limit - 1);

      const campaigns = asRows<CampaignRow>(data).map(toCampaign);
      const partners = await partnersFor(campaigns);
      /*
       * ⚠️  ONE BATCHED AGGREGATE, NOT ONE READ PER POOL. This used to be
       *     `membersOf(c.id).length` per campaign — N round trips that all
       *     returned zero for a non-party viewer, which is every visitor
       *     this shopfront exists for. See 200.
       */
      const counts = await countsFor(campaigns.map((c) => c.id));
      return Promise.all(
        campaigns.map(async (c) =>
          summarise(c, counts.get(c.id)?.learnerCount ?? (await membersOf(c.id)).length, partners.get(c.id))
        )
      );
    },

    /** Every campaign this user has joined, whatever its state. */
    async listForMember(userId: string): Promise<CampaignSummary[]> {
      const sb = await client();
      const { data } = await sb.from("campaign_members").select("campaign_id").eq("user_id", userId);
      const ids = asRows<{ campaign_id: string }>(data).map((r) => r.campaign_id);

      const summaries: CampaignSummary[] = [];
      for (const id of ids) {
        const s = await this.summary(id);
        if (s) summaries.push(s);
      }
      return summaries;
    },

    members: membersOf,

    async memberIds(campaignId: string): Promise<string[]> {
      return (await membersOf(campaignId)).map((m) => m.userId);
    },

    async isMember(campaignId: string, userId: string): Promise<boolean> {
      const sb = await client();
      const { data } = await sb
        .from("campaign_members")
        .select("user_id")
        .eq("campaign_id", campaignId)
        .eq("user_id", userId)
        .maybeSingle();
      return asRow<{ user_id: string }>(data) !== null;
    },

    /** Joining is idempotent: a double-click must not double the pot. */
    async addMember(args: {
      campaignId: string;
      userId: string;
      invitedBy: string | null;
      inviteDepth: number;
      joinedAt: string;
    }): Promise<{ added: boolean; learnerCount: number }> {
      if (await this.isMember(args.campaignId, args.userId)) {
        return { added: false, learnerCount: await countOf(args.campaignId) };
      }
      const sb = await client();
      const { error } = await sb.from("campaign_members").insert({
        campaign_id: args.campaignId,
        user_id: args.userId,
        invited_by: args.invitedBy,
        invite_depth: args.inviteDepth,
        joined_at: args.joinedAt,
      });
      assertOk(error);
      /*
       * The joiner is now a party and could read the rows — but deriving
       * the pot from "who happens to be readable" is the habit 200 removes,
       * so this asks for the count too.
       */
      return { added: true, learnerCount: await countOf(args.campaignId) };
    },

    /**
     * ⚠️  UNCONDITIONAL, AND THAT IS WHY 168 EXISTS. This writes whatever it
     *     is given over whatever is there. The guard was in the service, on a
     *     snapshot read before the write, so a concurrent sweep and invite
     *     acceptance could put `open_to_mentors` over `expired`.
     *
     *     Left in place because the transition trigger now refuses an illegal
     *     move whichever path takes it — but every new caller should use
     *     `setStatusIf` below. A conditional writer cannot lose a race; this
     *     one can only be caught by the trigger after it has already tried.
     */
    async setStatus(campaignId: string, status: CampaignStatus): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("campaigns").update({ status }).eq("id", campaignId);
      assertOk(error);
    },

    /**
     * Compare-and-set under a row lock (168).
     *
     * Returns the status now in force — equal to `to` when the move was made,
     * or the value another request set first. It does NOT throw on a lost
     * race, because losing one is an ordinary outcome: a learner whose
     * invite acceptance arrives as the expiry sweep runs still accepted
     * successfully, and should not be shown an error about a state machine.
     * An illegal transition is different and does raise, from the trigger.
     */
    async setStatusIf(
      campaignId: string, expectedFrom: CampaignStatus, to: CampaignStatus
    ): Promise<CampaignStatus> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_campaign_status_if", {
        p_campaign_id: campaignId,
        p_expected_from: expectedFrom,
        p_to: to,
      });
      assertOk(error);
      return String(data) as CampaignStatus;
    },

    async optOutControl(campaignId: string, reason: string): Promise<Record<string, unknown>> {
      const sb = await client();
      const { data, error } = await sb.rpc("opt_out_campaign_control", {
        p_campaign_id: campaignId,
        p_reason: reason,
      });
      assertOk(error);
      return (data ?? {}) as Record<string, unknown>;
    },

    async controlOffers(campaignId: string): Promise<Record<string, unknown>[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_campaign_control_offers", { p_campaign_id: campaignId });
      assertOk(error);
      return Array.isArray(data) ? data as Record<string, unknown>[] : [];
    },

    async respondControlOffer(offerId: string, decision: "accept" | "decline"): Promise<Record<string, unknown>> {
      const sb = await client();
      const { data, error } = await sb.rpc("respond_campaign_control_offer", { p_offer_id: offerId, p_decision: decision });
      assertOk(error);
      return (data ?? {}) as Record<string, unknown>;
    },

    async requestMentorReplacement(
      campaignId: string, requestedSlots: number, reason: string,
    ): Promise<Record<string, unknown>> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_campaign_mentor_replacement", {
        p_campaign_id: campaignId,
        p_requested_slots: requestedSlots,
        p_reason: reason,
      });
      assertOk(error);
      return (data ?? {}) as Record<string, unknown>;
    },

    async extendCampaign(campaignId: string, reason: string): Promise<Record<string, unknown>> {
      const sb = await client();
      const { data, error } = await sb.rpc("extend_campaign", { p_campaign_id: campaignId, p_reason: reason });
      assertOk(error);
      return (data ?? {}) as Record<string, unknown>;
    },

    async controlSettings(): Promise<Record<string, unknown>> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_campaign_control_settings");
      assertOk(error);
      return (data ?? {}) as Record<string, unknown>;
    },

    async updateControlSettings(input: {
      maxMentorSlots: number;
      maxReplacementRequests: number;
      maxExtensions: number;
      extensionDays: number;
      reason: string;
    }): Promise<Record<string, unknown>> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_campaign_control_settings", {
        p_max_mentor_slots: input.maxMentorSlots,
        p_max_replacement_requests: input.maxReplacementRequests,
        p_max_extensions: input.maxExtensions,
        p_extension_days: input.extensionDays,
        p_reason: input.reason,
      });
      assertOk(error);
      return (data ?? {}) as Record<string, unknown>;
    },

    /**
     * Redeem an invite by token. Goes through the security-definer RPC
     * because the acceptor cannot read the invite row yet — the token IS
     * their authorisation, and the RPC is what verifies it.
     */
    async redeemInvite(token: string): Promise<{
      campaignId: string;
      inviterId: string;
      inviteDepth: number;
      joined: boolean;
      learnerCount: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("accept_campaign_invite", { p_token: token });
      assertOk(error);
      const r = (data ?? {}) as {
        campaign_id?: string; inviter_id?: string; invite_depth?: number;
        joined?: boolean; learner_count?: number;
      };
      if (!r.campaign_id) throw new DataError("INTERNAL_ERROR", "invite redemption returned nothing");
      return {
        campaignId: r.campaign_id,
        inviterId: r.inviter_id ?? "",
        inviteDepth: r.invite_depth ?? 1,
        joined: r.joined === true,
        learnerCount: r.learner_count ?? 0,
      };
    },

    /**
     * A verified mentor claims the pot. The RPC checks the mentor role AND
     * a non-null verified_title — an unverified mentor accepting is exactly
     * the trust failure verification exists to prevent, so that gate is in
     * the database, not here.
     */
    async acceptAsMentor(campaignId: string, outline: string): Promise<{
      mentorId: string;
      perLearnerPaise: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("mentor_accept_campaign", {
        p_campaign_id: campaignId, p_outline: outline,
      });
      assertOk(error);
      const r = (data ?? {}) as { mentor_id?: string; per_learner_paise?: number };
      return { mentorId: r.mentor_id ?? "", perLearnerPaise: r.per_learner_paise ?? 0 };
    },

    // ── Invites ─────────────────────────────────────────────────────────
    async createInvite(input: {
      id: string;
      campaignId: string;
      token: string;
      inviterId: string;
      inviteeId: string | null;
      inviteeContact: string | null;
      depth: number;
      expiresAt: string;
      createdAt: string;
    }): Promise<CampaignInvite> {
      const sb = await client();
      const { error } = await sb.from("campaign_invites").insert({
        id: input.id,
        created_at: input.createdAt,
        campaign_id: input.campaignId,
        token: input.token,
        inviter_id: input.inviterId,
        invitee_id: input.inviteeId,
        invitee_contact: input.inviteeContact,
        status: "sent",
        depth: input.depth,
        expires_at: input.expiresAt,
      });
      assertOk(error);

      const created = await this.inviteByToken(input.token);
      if (!created) throw new DataError("INTERNAL_ERROR", "invite insert did not persist");
      return created;
    },

    /**
     * ⚠️  THIS READ IS INVISIBLE TO THE PERSON AN INVITE IS FOR, AND THAT
     *     IS NOT A BUG IN THIS METHOD — IT IS THE POLICY DOING ITS JOB.
     *
     *     `campaign_invites_party_read` (010) admits the inviter, the
     *     invitee and admins. Every invite this product mints leaves
     *     `invitee_id` NULL, so a recipient matches nothing until they have
     *     redeemed. Measured: service_role 4 rows, anon 0.
     *
     *     So do NOT use this to render `/invite/[token]` — use
     *     `invitePreview` below. This one stays for callers who legitimately
     *     own the row (the inviter reading back what they just created) and
     *     for service-role work.
     */
    async inviteByToken(token: string): Promise<CampaignInvite | null> {
      const sb = await client();
      const { data } = await sb.from("campaign_invites").select("*").eq("token", token).maybeSingle();
      const row = asRow<CampaignInviteRow>(data);
      return row ? toInvite(row) : null;
    },

    /**
     * What the invite page renders from, for a viewer who may be signed
     * out. Migration 223's security-definer projection — the token IS the
     * authorisation, which is the same reasoning 010 applied to
     * `accept_campaign_invite` and only to it.
     *
     * Four fields since 261, by design. See `InvitePreview` for why this
     * must not grow further.
     */
    async invitePreview(token: string): Promise<InvitePreview> {
      const sb = await client();
      const { data, error } = await sb.rpc("invite_preview", { p_token: token });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      /*
       * Anything unrecognised reads as `not_found`. Rule 7: a verdict this
       * layer cannot parse must refuse the join, never render a pool.
       */
      const verdict: InviteVerdict =
        r.verdict === "valid" || r.verdict === "accepted" || r.verdict === "expired"
          || r.verdict === "declined"
          ? r.verdict
          : "not_found";
      const known = verdict !== "not_found";
      const name = typeof r.inviterFirstName === "string" ? r.inviterFirstName.trim() : "";
      return {
        verdict,
        // Belt and braces: nothing about a pool for a token nobody issued.
        campaignId: known && r.campaignId != null ? String(r.campaignId) : null,
        // Only an explicit `true` opens the door (rule 7).
        poolOpen: known && r.poolOpen === true,
        // One word, at most 40 characters, whatever arrives — the SQL already
        // guarantees it; this keeps a future change from widening the page.
        inviterFirstName: known && name && !/\s/.test(name) ? Array.from(name).slice(0, 40).join("") : null,
      };
    },

    async setInviteStatus(
      inviteId: string,
      status: InviteStatus,
      inviteeId?: string | null
    ): Promise<void> {
      const set: Record<string, string | null> = { status };
      if (inviteeId !== undefined) set.invitee_id = inviteeId;
      const sb = await client();
      const { error } = await sb.from("campaign_invites").update(set).eq("id", inviteId);
      assertOk(error);
    },

    /** Abuse guard input: how many invites this person sent since `sinceIso`. */
    async countInvitesSince(inviterId: string, sinceIso: string): Promise<number> {
      const sb = await client();
      const { data } = await sb
        .from("campaign_invites")
        .select("id, created_at")
        .eq("inviter_id", inviterId)
        .gte("created_at", sinceIso);
      return asRows<{ id: string }>(data).length;
    },

    // ── Time-based sweeps (S9.2) ────────────────────────────────────────
    /**
     * Still open — gathering, OR waiting for a partner — and the deadline
     * falls inside the warning window.
     *
     * ⚠️  265. `open_to_mentors` WAS MISSING, SO A POOL THAT REACHED ITS
     *     FLOOR AND THEN FOUND NO PARTNER NEVER EXPIRED. Its members were
     *     never told, and it sat on the partner feed for ever. Nobody is
     *     charged by an expiry either way: no order exists before a class.
     */
    async listExpiringBefore(cutoffIso: string): Promise<Campaign[]> {
      const sb = await client();
      const { data } = await sb
        .from("campaigns")
        .select("*")
        .in("status", ["gathering_learners", "open_to_mentors"])
        .lt("expires_at", cutoffIso);
      return asRows<CampaignRow>(data).map(toCampaign);
    },

    /**
     * 267. The offers on a pool that are closed, for the sweep to tell each
     * partner once after it expires the pool (the trigger closed them).
     *
     * ⚠️  `serviceStore()` ONLY: offers are readable by their own partner,
     *     the creator and staff (265), and the sweep is none of those.
     */
    async closedOffers(campaignId: string): Promise<{ offerId: string; partnerId: string }[]> {
      const sb = await client();
      const { data } = await sb
        .from("campaign_partner_offers")
        .select("id,partner_id")
        .eq("campaign_id", campaignId)
        .eq("status", "closed");
      return asRows<{ id: string; partner_id: string }>(data)
        .map((r) => ({ offerId: String(r.id), partnerId: String(r.partner_id) }));
    },

    // ── 265. The pool's creator chooses its partner ─────────────────────
    /** What the signed-in viewer may do about who teaches this pool. */
    async partnerView(campaignId: string): Promise<PoolPartnerView> {
      const sb = await client();
      const { data, error } = await sb.rpc("pool_partner_view", { p_campaign_id: campaignId });
      assertOk(error);
      return toPartnerView(campaignId, data);
    },

    async offerToTeach(campaignId: string, outline: string): Promise<{
      offerId: string; originatorId: string; campaignTitle: string; invited: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("offer_to_teach_pool", {
        p_campaign_id: campaignId, p_outline: outline,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      if (!r.offer_id) throw new DataError("INTERNAL_ERROR", "offer returned nothing");
      return {
        offerId: str(r.offer_id), originatorId: str(r.originator_id),
        campaignTitle: str(r.campaign_title), invited: r.invited === true,
      };
    },

    async withdrawOffer(offerId: string): Promise<{ offerId: string; campaignId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("withdraw_pool_offer", { p_offer_id: offerId });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { offerId: str(r.offer_id ?? offerId), campaignId: str(r.campaign_id) };
    },

    async invitePartner(campaignId: string, username: string): Promise<{
      partnerId: string; partnerName: string | null; invited: boolean; campaignTitle: string;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("invite_partner_to_pool", {
        p_campaign_id: campaignId, p_username: username,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      if (!r.partner_id) throw new DataError("INTERNAL_ERROR", "invite returned nothing");
      return {
        partnerId: str(r.partner_id), partnerName: strOrNull(r.partner_name),
        invited: r.invited === true, campaignTitle: str(r.campaign_title),
      };
    },

    async choosePartner(offerId: string): Promise<{
      campaignId: string; mentorId: string; perLearnerPaise: number; campaignTitle: string;
      closed: { offerId: string; partnerId: string }[];
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("choose_pool_partner", { p_offer_id: offerId });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      if (!r.campaign_id || !r.mentor_id) throw new DataError("INTERNAL_ERROR", "choice returned nothing");
      const closed = Array.isArray(r.closed) ? (r.closed as Record<string, unknown>[]) : [];
      return {
        campaignId: str(r.campaign_id), mentorId: str(r.mentor_id),
        perLearnerPaise: Number(r.per_learner_paise ?? 0), campaignTitle: str(r.campaign_title),
        closed: closed.map((c) => ({ offerId: str(c.offer_id), partnerId: str(c.partner_id) })),
      };
    },
  };
}

export type CampaignsRepo = ReturnType<typeof campaignsRepo>;
