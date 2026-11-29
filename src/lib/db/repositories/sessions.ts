/**
 * Sessions, attendance and ratings.
 *
 * The three state changes that matter — confirming a campaign into a
 * session, completing a session, and recording a rating — are all
 * security-definer RPCs rather than table writes, because each has a rule
 * that must hold whatever the caller does:
 *
 *   · confirm  — only the accepting mentor, only once, only above the floor
 *   · complete — only the mentor, only once, only after it started
 *   · rating   — only a verified attendee of a completed session
 *
 * Mentor statistics are never written from here. They are recomputed by
 * database triggers from the underlying rows, because they appear on the
 * public profile a learner uses to decide whether to pay.
 */
import type {
  ProfileRow, SessionParticipantRow, SessionRatingRow, SessionRow,
} from "../rows";
import type {
  PublicReview, Session, SessionParticipant, SessionRating, SessionStatus, SessionSummary,
  SessionVisibility,
} from "../types";
import { asRow, asRows, assertOk, DataError, enabledTrackKeys, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toSession = (r: SessionRow): Session => ({
  id: r.id,
  campaignId: r.campaign_id,
  mentorId: r.mentor_id,
  title: r.title,
  verticalKey: r.vertical_key,
  description: r.description,
  pricePaise: r.price_paise,
  mode: r.mode,
  language: r.language,
  scheduledAt: r.scheduled_at,
  durationMinutes: r.duration_minutes,
  timezone: r.timezone,
  floorLearners: r.floor_learners,
  capacity: r.capacity,
  status: r.status,
  /**
   * Defaults to `public` when the column is absent, matching the column
   * default — a row read from an older mock CSV must not arrive as
   * `undefined` and get treated as "not public" by a listing filter, which
   * would silently hide every existing class.
   */
  visibility: r.visibility ?? "public",
  meetingLink: r.meeting_link,
  completedAt: r.completed_at,
  mentorJoinedAt: r.mentor_joined_at ?? null,
  createdAt: r.created_at,
  engagementKind: r.engagement_kind ?? "class",
  advisoryRequestId: r.advisory_request_id ?? null,
  experienceType: r.experience_type ?? "class",
  seriesId: r.series_id ?? null,
  seriesIndex: r.series_index ?? null,
});

const toParticipant = (r: SessionParticipantRow): SessionParticipant => ({
  sessionId: r.session_id,
  userId: r.user_id,
  seatStatus: r.seat_status,
  /** 188. When a hold lapses. Null on a confirmed or released seat. */
  reservedUntil: r.reserved_until ?? null,
  attended: r.attended === true,
  joinedAt: r.joined_at,
  enrolledAt: r.enrolled_at,
  // `?? default` rather than a bare read: rows written before migration 015
  // have no such column, and an absent value must not read as withdrawn.
  response: r.response ?? "pending",
  refundRequired: r.refund_required === true,
});

export function sessionsRepo(client: ClientGetter) {
  async function participantsOf(sessionId: string): Promise<SessionParticipant[]> {
    const sb = await client();
    const { data } = await sb
      .from("session_participants")
      .select("*")
      .eq("session_id", sessionId)
      .order("enrolled_at");
    return asRows<SessionParticipantRow>(data).map(toParticipant);
  }

  /**
   * ⚠️  SEAT COUNTS COME FROM A PROJECTION, NOT FROM ROWS YOU CAN SEE (191).
   *
   *     `participants_visible` restricts `session_participants` to the
   *     class's own parties, so a prospective buyer reads ZERO rows and
   *     every class advertised full capacity and "needs N more learners" to
   *     exactly the person the numbers exist for.
   *
   *     One call for the whole page, not one per card.
   */
  async function seatCountsFor(sessionIds: string[]): Promise<
    Map<string, { enrolled: number; seatsLeft: number; meetsFloor: boolean }>
  > {
    const out = new Map<string, { enrolled: number; seatsLeft: number; meetsFloor: boolean }>();
    if (sessionIds.length === 0) return out;

    const sb = await client();
    const { data } = await sb.rpc("session_seat_counts", { p_session_ids: sessionIds });
    for (const row of asRows<{
      session_id: string; enrolled: number; seats_left: number; meets_floor: boolean;
    }>(data)) {
      out.set(row.session_id, {
        enrolled: Number(row.enrolled ?? 0),
        seatsLeft: Number(row.seats_left ?? 0),
        meetsFloor: row.meets_floor === true,
      });
    }
    return out;
  }

  function summarise(
    s: Session,
    participants: SessionParticipant[],
    counts?: { enrolled: number; seatsLeft: number; meetsFloor: boolean }
  ): SessionSummary {
    /**
     * ⚠️  THE FALLBACK IS ONLY FOR CALLERS WHO GENUINELY SEE EVERY ROW —
     *     the mentor of the class, an admin, or the mock driver. For anyone
     *     else it undercounts, which is the bug 191 fixes; every listing
     *     passes `counts`.
     *
     *     An expired hold does not occupy a seat here either, matching
     *     `seats_taken` (190): relying on the sweep for the COUNT would make
     *     the scheduler load-bearing for correctness.
     */
    const now = Date.now();
    const holdsCapacity = (p: SessionParticipant) => {
      if (p.seatStatus === "released") return false;
      if (p.seatStatus !== "reserved") return true;
      // A reserved row with no deadline predates 188 — count it, because
      // the alternative is silently freeing seats somebody may be paying for.
      if (!p.reservedUntil) return true;
      return Date.parse(p.reservedUntil) > now;
    };

    const enrolledCount = counts?.enrolled ?? participants.filter(holdsCapacity).length;
    const attendedCount = participants.filter((p) => p.attended).length;
    return {
      ...s,
      free: s.pricePaise === 0,
      enrolledCount,
      attendedCount,
      seatsLeft: counts?.seatsLeft ?? Math.max(0, s.capacity - enrolledCount),
      meetsFloor: counts?.meetsFloor ?? enrolledCount >= s.floorLearners,
    };
  }

  async function getRow(sessionId: string): Promise<Session | null> {
    const sb = await client();
    const { data } = await sb.from("sessions").select("*").eq("id", sessionId).maybeSingle();
    const row = asRow<SessionRow>(data);
    return row ? toSession(row) : null;
  }

  return {
    get: getRow,

    async summary(sessionId: string): Promise<SessionSummary | null> {
      const session = await getRow(sessionId);
      if (!session) return null;
      // 191. The class page is where "Seats left" and "will run" are read
      // before a purchase — counting visible rows made both wrong for every
      // prospective buyer.
      const counts = await seatCountsFor([sessionId]);
      return summarise(session, await participantsOf(sessionId), counts.get(sessionId));
    },

    participants: participantsOf,

    async participantIds(sessionId: string): Promise<string[]> {
      return (await participantsOf(sessionId))
        .filter((p) => p.seatStatus !== "released")
        .map((p) => p.userId);
    },

    /** The public catalogue. Upcoming first — a session you can still join. */
    /**
     * The public shopfront.
     *
     * ⚠️  `visibility = 'public'` IS THE WHOLE FEATURE (148). RLS keeps an
     *     `unlisted` row readable on purpose — it has to be, or a shared link
     *     would not open — so the ONLY thing keeping a private batch out of
     *     discovery is this filter and its siblings. A listing query that
     *     forgets it republishes somebody's class.
     */
    /**
     * ⚠️  IT IS CALLED `listUpcoming` AND IT DID NEITHER OF THOSE THINGS.
     *
     *     Two opposite faults in one query, both found by an external audit:
     *
     *     1. NO TIME FILTER. Every class that had already run stayed in the
     *        public catalogue, on the home page, in `/discover`, in the API
     *        and in the sitemap — which is how a class that finished last
     *        week was still being advertised with seats.
     *
     *     2. `status = 'scheduled'` EXCLUDED `confirmed`. A class that met
     *        its floor and is certainly going ahead is the single most
     *        sellable thing on the platform, and it VANISHED from discovery
     *        the moment it became certain. Exactly backwards.
     *
     *     The trade in `scheduled_at > now`: a class already under way with
     *     parts still to come is genuinely joinable (119/043) and is now
     *     absent here. That is deliberate — a catalogue called "upcoming"
     *     listing things that started is its own kind of lie, and late
     *     joining is reached from the class page and its link, not from
     *     browsing.
     */
    /**
     * ⚠️  270. ONLY CLASSES IN A LIVE TRACK, UNLESS THE CALLER IS NOT A
     *     SHOPFRONT. See `enabledTrackKeys`. The reminder sweep passes
     *     `includeDormantTracks`: a learner enrolled in a class whose track
     *     was switched off afterwards is still owed the reminder.
     */
    async listUpcoming(limit = 50, opts: { includeDormantTracks?: boolean } = {}): Promise<SessionSummary[]> {
      const sb = await client();
      const tracks = opts.includeDormantTracks ? null : await enabledTrackKeys(sb);
      if (tracks !== null && tracks.length === 0) return [];
      let query = sb
        .from("sessions")
        .select("*")
        .in("status", ["scheduled", "confirmed"])
        .gt("scheduled_at", new Date().toISOString())
        .eq("visibility", "public");
      if (tracks !== null) query = query.in("vertical_key", tracks);
      const { data } = await query
        .order("scheduled_at")
        .range(0, limit - 1);
      const sessions = asRows<SessionRow>(data).map(toSession);

      // 191. One projection call for the page. Counting visible participant
      // rows here returned zero for every browsing learner, so the whole
      // catalogue advertised full capacity.
      const counts = await seatCountsFor(sessions.map((s) => s.id));
      return Promise.all(
        sessions.map(async (s) => summarise(s, await participantsOf(s.id), counts.get(s.id)))
      );
    },

    /**
     * Sessions that started within the grace window and have not been
     * resolved — K3's urgent-alert candidates.
     *
     * Both `scheduled` and `confirmed` are included: a session whose mentor
     * never opened the room stays in whichever state it was in, so
     * filtering on `live` would find exactly the sessions that do NOT need
     * an alert.
     */
    async listStartedRecently(graceMinutes: number): Promise<SessionSummary[]> {
      const sb = await client();
      const now = Date.now();

      const { data } = await sb
        .from("sessions")
        .select("*")
        .in("status", ["scheduled", "confirmed"])
        .lte("scheduled_at", new Date(now).toISOString())
        .gt("scheduled_at", new Date(now - graceMinutes * 60_000).toISOString())
        .order("scheduled_at");

      const sessions = asRows<SessionRow>(data).map(toSession);
      // 191. Same projection everywhere, so a class cannot report one
      // occupancy on the catalogue and another on a personal list.
      const counts = await seatCountsFor(sessions.map((s) => s.id));
      return Promise.all(
        sessions.map(async (s) => summarise(s, await participantsOf(s.id), counts.get(s.id)))
      );
    },

    /**
     * Every class a partner runs.
     *
     * ⚠️  TWO CALLERS WITH OPPOSITE NEEDS, WHICH IS WHY THIS TAKES A FLAG
     *     RATHER THAN FILTERING UNCONDITIONALLY.
     *
     *     The partner's own dashboard must show their private batches — they
     *     are the whole point of the feature, and a class the partner cannot
     *     see is a class they cannot un-hide.
     *
     *     The PUBLIC mentor profile (`/mentors/[id]`) and the public campaign
     *     page render this same list to strangers. Filtering here by default
     *     would have broken the dashboard; not filtering at all republishes
     *     every private class on a public page. So the caller says which it
     *     is, and `publicOnly` is the safer word to have to remember —
     *     forgetting it on a public surface is visible in review, whereas a
     *     silently-empty dashboard is not.
     */
    async listForMentor(mentorId: string, opts: { publicOnly?: boolean } = {}): Promise<SessionSummary[]> {
      const sb = await client();
      let q = sb
        .from("sessions")
        .select("*")
        .eq("mentor_id", mentorId);
      if (opts.publicOnly) q = q.eq("visibility", "public");
      const { data } = await q
        .order("scheduled_at", { ascending: false });
      const sessions = asRows<SessionRow>(data).map(toSession);
      // 191. Same projection everywhere, so a class cannot report one
      // occupancy on the catalogue and another on a personal list.
      const counts = await seatCountsFor(sessions.map((s) => s.id));
      return Promise.all(
        sessions.map(async (s) => summarise(s, await participantsOf(s.id), counts.get(s.id)))
      );
    },

    /**
     * The viewer's own seat on a class, if they have one: its status and,
     * for a held seat, until when (188/265). For checkout's "your seat is
     * held until …" — a pool member's 48-hour window was invisible there,
     * beside a "Seats left: Full" that read as if they had lost it. RLS lets
     * a learner read their own row; anything else returns null.
     */
    async myHold(sessionId: string, userId: string): Promise<{ seatStatus: string; reservedUntil: string | null } | null> {
      const sb = await client();
      const { data } = await sb
        .from("session_participants")
        .select("seat_status, reserved_until")
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .maybeSingle();
      const row = data as { seat_status?: string; reserved_until?: string | null } | null;
      return row?.seat_status ? { seatStatus: row.seat_status, reservedUntil: row.reserved_until ?? null } : null;
    },

    async listForLearner(userId: string): Promise<SessionSummary[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_participants")
        .select("session_id, user_id")
        .eq("user_id", userId);
      const ids = asRows<{ session_id: string }>(data).map((r) => r.session_id);

      const out: SessionSummary[] = [];
      for (const id of ids) {
        const s = await this.summary(id);
        if (s) out.push(s);
      }
      return out;
    },

    /**
     * Every occurrence of a series, earliest first — I4. A plain read: each
     * occurrence is an ordinary `sessions` row, so nothing here needs a
     * security-definer projection.
     */
    async listBySeries(seriesId: string): Promise<SessionSummary[]> {
      const sb = await client();
      const { data } = await sb
        .from("sessions")
        .select("*")
        .eq("series_id", seriesId)
        .order("scheduled_at");
      const sessions = asRows<SessionRow>(data).map(toSession);
      // 191. Same projection everywhere, so a class cannot report one
      // occupancy on the catalogue and another on a personal list.
      const counts = await seatCountsFor(sessions.map((s) => s.id));
      return Promise.all(
        sessions.map(async (s) => summarise(s, await participantsOf(s.id), counts.get(s.id)))
      );
    },

    /**
     * ⚠️  A ROW IS NOT A SEAT. THIS CHECKED FOR A ROW.
     *
     *     `seat_status` has three values — `reserved`, `confirmed`,
     *     `released` — and this returned true for all of them. It gates the
     *     live room, the materials panel, the shared scratchpad, the
     *     recording and `enrolled` on the class page.
     *
     *     So `released` (a learner who withdrew and was refunded) kept full
     *     access, and `reserved` — an order created but never paid — was
     *     enough to walk into a paid class. Open checkout, close the payment
     *     sheet, attend.
     *
     * ⚠️  AND MIGRATION 181 IS WHAT MADE THAT REACHABLE. MINE.
     *
     *     Before it, no participant row existed until a seat was really
     *     taken, so "any row" happened to be right. 181 fixed a genuine P0
     *     — "Reserve a seat" reserved nothing — by creating a `reserved` row
     *     inside `create_payment_order`. Correct in itself, and it turned a
     *     latent weakness in THIS function into a live paid-content bypass.
     *     Found by an external audit, filed as a P1; it is not.
     *
     *     Free seats are written `confirmed` outright and capture flips a
     *     paid one to `confirmed` (019/185), so `confirmed` is exactly the
     *     set of people who hold a real seat.
     */
    async isParticipant(sessionId: string, userId: string): Promise<boolean> {
      const sb = await client();
      const { data } = await sb
        .from("session_participants")
        .select("user_id,seat_status")
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .eq("seat_status", "confirmed")
        .maybeSingle();
      return asRow<{ user_id: string }>(data) !== null;
    },

    /**
     * Every class this person actually holds a seat in.
     *
     * ⚠️  ONE QUERY, BECAUSE A FEED CANNOT ASK PER CARD. Discovery renders
     *     twenty cards and none of them could say "You're in" — a learner
     *     already enrolled had to infer it from "6 joined · 4 seats left",
     *     which is a statement about everyone else. Calling `isParticipant`
     *     per card would be twenty round trips to render one grid.
     *
     *     `seat_status = 'confirmed'` for the same reason as
     *     `isParticipant`: a `reserved` row is an unpaid order, and telling
     *     somebody they are in when they have not paid is how they miss
     *     the hold expiring.
     */
    async myConfirmedSessionIds(userId: string): Promise<Set<string>> {
      const sb = await client();
      const { data } = await sb
        .from("session_participants")
        .select("session_id")
        .eq("user_id", userId)
        .eq("seat_status", "confirmed");
      const rows = (data ?? []) as { session_id: string }[];
      return new Set(rows.map((r) => String(r.session_id)));
    },

    /**
     * Hand back the seats nobody paid for (188).
     *
     * ⚠️  `serviceStore()` ONLY. It runs with no user session, and the RPC
     *     refuses a signed-in non-admin caller for exactly that reason — a
     *     learner must not be able to release other people's holds.
     */
    async releaseExpiredReservations(): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("release_expired_reservations", {});
      assertOk(error);
      return Number((data as { released?: number } | null)?.released ?? 0);
    },

    /**
     * Has this person got a row at all, whatever its state?
     *
     * Kept separate and named for what it is, because "do not create a
     * second row" is a real question and `unique (session_id, user_id)`
     * makes it a different one from "may they come in".
     */
    /**
     * The caller's OWN attendance. Not the roster: `participants()` is the
     * mentor's view, and reading attendance from it gave every learner
     * "did not attend" — so an attended learner never saw the review form
     * (final review F-02, 7 Oct 2026). The read policy already lets a person
     * read their own row and nobody else's.
     */
    async attendedBy(sessionId: string, userId: string): Promise<boolean> {
      const sb = await client();
      const { data } = await sb
        .from("session_participants")
        .select("attended,seat_status")
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .eq("seat_status", "confirmed")
        .maybeSingle();
      return asRow<{ attended: boolean | null }>(data)?.attended === true;
    },

    async hasSeatRow(sessionId: string, userId: string): Promise<boolean> {
      const sb = await client();
      const { data } = await sb
        .from("session_participants")
        .select("user_id")
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .maybeSingle();
      return asRow<{ user_id: string }>(data) !== null;
    },

    /** A verified mentor creates a session directly (F29 — free marketing). */
    async create(input: {
      id: string;
      mentorId: string;
      title: string;
      verticalKey: string;
      description: string | null;
      pricePaise: number;
      mode: Session["mode"];
      language: Session["language"];
      scheduledAt: string;
      durationMinutes: number;
      timezone: string;
      floorLearners: number;
      capacity: number;
      createdAt: string;
      experienceType?: import("../types").ExpertiseExperienceType;
      /** 148. Defaults to public, so every existing caller is unchanged. */
      visibility?: SessionVisibility;
    }): Promise<Session> {
      const sb = await client();
      const { error } = await sb.from("sessions").insert({
        id: input.id,
        campaign_id: null,
        mentor_id: input.mentorId,
        title: input.title,
        vertical_key: input.verticalKey,
        description: input.description,
        price_paise: input.pricePaise,
        mode: input.mode,
        language: input.language,
        scheduled_at: input.scheduledAt,
        duration_minutes: input.durationMinutes,
        timezone: input.timezone,
        floor_learners: input.floorLearners,
        capacity: input.capacity,
        status: "scheduled",
        /**
         * ⚠️  WRITTEN EXPLICITLY, NOT LEFT TO THE COLUMN DEFAULT.
         *
         *     Postgres would fill this in; the mock store would not, and a
         *     row with no `visibility` cell fails `.eq("visibility","public")`
         *     — so the new listing filter would have hidden every class
         *     created offline. The two drivers have to agree on the value of
         *     a column the shopfront filters on.
         */
        visibility: input.visibility ?? "public",
        engagement_kind: "class",
        advisory_request_id: null,
        experience_type: input.experienceType ?? "class",
        created_at: input.createdAt,
      });
      assertOk(error);

      const created = await getRow(input.id);
      if (!created) throw new DataError("INTERNAL_ERROR", "session insert did not persist");
      return created;
    },

    /**
     * Enrolment is idempotent — the composite key sees to that.
     *
     * ⚠️  `hasSeatRow`, NOT `isParticipant`. This asks "is there already a
     *     row", which since the narrowing above is a different question from
     *     "may they come in". Using the access check here would let somebody
     *     holding a `reserved` or `released` row fall through to an INSERT
     *     and hit `unique (session_id, user_id)` — turning an idempotent
     *     call into a 500.
     */
    async enrol(sessionId: string, userId: string, free: boolean): Promise<{ added: boolean }> {
      if (await this.hasSeatRow(sessionId, userId)) return { added: false };
      const sb = await client();
      const { error } = await sb.from("session_participants").insert({
        session_id: sessionId,
        user_id: userId,
        // Free seats are the learner's immediately; a paid seat waits on
        // a payment that does not exist yet.
        seat_status: free ? "confirmed" : "reserved",
        attended: false,
        enrolled_at: new Date().toISOString(),
      });
      assertOk(error);
      return { added: true };
    },

    /** The MENTOR marks attendance. A learner cannot mark themselves present. */
    async markAttendance(
      sessionId: string,
      userIds: readonly string[],
      attended: boolean
    ): Promise<void> {
      const sb = await client();
      for (const userId of userIds) {
        const { error } = await sb
          .from("session_participants")
          .update({ attended, joined_at: attended ? new Date().toISOString() : null })
          .eq("session_id", sessionId)
          .eq("user_id", userId);
        assertOk(error);
      }
    },

    async setStatus(sessionId: string, status: SessionStatus): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("sessions").update({ status }).eq("id", sessionId);
      assertOk(error);
    },

    /**
     * The partner narrows or widens their own class (148).
     *
     * Through the RPC, not a table update: the ownership check, the
     * refuse-to-narrow-once-seats-are-sold rule and the audit row all live
     * in `set_session_visibility`, and a direct update would skip all three
     * while still satisfying the update policy.
     */
    async setVisibility(sessionId: string, visibility: SessionVisibility): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("set_session_visibility", {
        p_session_id: sessionId, p_visibility: visibility,
      });
      assertOk(error);
    },

    /** An admin sets it on a session, a series or a pool, with a reason. */
    async adminSetVisibility(input: {
      entityType: "session" | "series" | "campaign";
      entityId: string;
      visibility: SessionVisibility;
      reason: string;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_visibility", {
        p_entity_type: input.entityType,
        p_entity_id: input.entityId,
        p_visibility: input.visibility,
        p_reason: input.reason,
      });
      assertOk(error);
    },

    /**
     * Recompute the derived mentor statistics.
     *
     * On Postgres this is redundant — triggers already fired — but it is
     * idempotent, and calling it unconditionally is what keeps the mock
     * (which has no triggers) showing the same numbers as production.
     * Cheaper than reimplementing trigger dispatch in the mock.
     */
    async recomputeStats(mentorId: string): Promise<void> {
      const sb = await client();
      await sb.rpc("recompute_mentor_stats", { p_mentor_id: mentorId });
    },

    // ── RPC-backed state changes ────────────────────────────────────────
    async confirmFromCampaign(input: {
      campaignId: string;
      scheduledAt: string;
      durationMinutes: number;
      timezone: string;
      mode: Session["mode"];
    }): Promise<{ sessionId: string; learners: number; free: boolean; membersPayBy: string | null }> {
      const sb = await client();
      const { data, error } = await sb.rpc("confirm_campaign_session", {
        p_campaign_id: input.campaignId,
        p_scheduled_at: input.scheduledAt,
        p_duration_minutes: input.durationMinutes,
        p_timezone: input.timezone,
        p_mode: input.mode,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        session_id?: string; learners?: number; free?: boolean; members_pay_by?: string | null;
      };
      if (!r.session_id) throw new DataError("INTERNAL_ERROR", "confirm returned no session");
      return {
        sessionId: r.session_id, learners: r.learners ?? 0, free: r.free === true,
        // 265. When each member's seat stops being kept for them. Null for a free pool.
        membersPayBy: typeof r.members_pay_by === "string" && r.members_pay_by ? r.members_pay_by : null,
      };
    },

    async complete(sessionId: string): Promise<{ attended: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("complete_session", { p_session_id: sessionId });
      assertOk(error);
      return { attended: ((data ?? {}) as { attended?: number }).attended ?? 0 };
    },

    // ── Ratings ─────────────────────────────────────────────────────────
    async rate(input: {
      id: string;
      sessionId: string;
      raterId: string;
      mentorId: string;
      stars: number;
      review: string | null;
    }): Promise<SessionRating> {
      const sb = await client();
      const { error } = await sb.from("session_ratings").insert({
        id: input.id,
        session_id: input.sessionId,
        rater_id: input.raterId,
        mentor_id: input.mentorId,
        stars: input.stars,
        review: input.review,
        created_at: new Date().toISOString(),
      });
      assertOk(error);

      const { data } = await sb.from("session_ratings").select("*").eq("id", input.id).maybeSingle();
      const row = asRow<SessionRatingRow>(data);
      if (!row) throw new DataError("INTERNAL_ERROR", "rating insert did not persist");
      return {
        id: row.id, sessionId: row.session_id, raterId: row.rater_id,
        mentorId: row.mentor_id, stars: row.stars, review: row.review,
        createdAt: row.created_at,
      };
    },

    async myRating(sessionId: string, raterId: string): Promise<SessionRating | null> {
      const sb = await client();
      const { data } = await sb
        .from("session_ratings")
        .select("*")
        .eq("session_id", sessionId)
        .eq("rater_id", raterId)
        .maybeSingle();
      const row = asRow<SessionRatingRow>(data);
      return row
        ? {
            id: row.id, sessionId: row.session_id, raterId: row.rater_id,
            mentorId: row.mentor_id, stars: row.stars, review: row.review,
            createdAt: row.created_at,
          }
        : null;
    },

    /**
     * Written reviews for a mentor's public profile. Raters are not named.
     *
     * ⚠️  HIDDEN MEANS HIDDEN. `moderate_review` (030) soft-hides a review by
     *     setting `hidden_at`, and without this filter it would keep showing
     *     up here — making an admin's hide decision invisible to the one
     *     reader it was meant to protect.
     */
    async reviewsForMentor(mentorId: string, limit = 20): Promise<PublicReview[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_ratings")
        .select("*")
        .eq("mentor_id", mentorId)
        .is("hidden_at", null)
        .order("created_at", { ascending: false })
        .range(0, limit - 1);

      const rows = asRows<SessionRatingRow>(data);
      return Promise.all(
        rows.map(async (r) => {
          const session = await getRow(r.session_id);
          return {
            id: r.id,
            sessionId: r.session_id,
            sessionTitle: session?.title ?? null,
            stars: r.stars,
            review: r.review,
            // F32: "the reply appears beneath the review" — as public as
            // the review it answers.
            mentorReply: r.mentor_reply ?? null,
            createdAt: r.created_at,
          };
        })
      );
    },

    /** How many free sessions a mentor currently has running (F29 cap). */
    async activeFreeCount(mentorId: string): Promise<number> {
      const all = await this.listForMentor(mentorId);
      return all.filter((s) => s.free && s.status === "scheduled").length;
    },

    /**
     * ⚠️  READS THE TABLE, SO IT ONLY EVER WORKS FOR YOURSELF OR AS STAFF.
     *     `profiles_self_read` is `id = auth.uid() or is_admin()`. Against
     *     real Postgres this returns null for anybody else, and the RLS
     *     simulation in the mock driver now reproduces that.
     *
     *     Kept for the calls that genuinely ask about the CURRENT user. For
     *     anybody else's name on a session, use `displayNames` below —
     *     widening the policy instead would expose email and phone, because
     *     RLS cannot restrict columns.
     */
    async profileOf(userId: string): Promise<{ fullName: string | null } | null> {
      const sb = await client();
      const { data } = await sb.from("profiles").select("id, full_name").eq("id", userId).maybeSingle();
      const row = asRow<Pick<ProfileRow, "full_name">>(data);
      return row ? { fullName: row.full_name } : null;
    },

    /**
     * Display names of everybody on one session (167).
     *
     * One call for the whole screen rather than one per person: the manage
     * page previously issued a `profileOf` per roster row, which was both N
     * queries and N chances to silently return null.
     */
    async displayNames(sessionId: string): Promise<Map<string, string | null>> {
      const sb = await client();
      const { data, error } = await sb.rpc("session_display_names", { p_session_id: sessionId });
      assertOk(error);

      return new Map(
        asRows<Record<string, unknown>>(data)
          .map((r) => [String(r.user_id), r.full_name == null ? null : String(r.full_name)])
      );
    },
  };
}

export type SessionsRepo = ReturnType<typeof sessionsRepo>;
