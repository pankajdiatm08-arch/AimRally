/**
 * The session as it happens — chapters, the room, chat, the pulse, the
 * recording.
 *
 * Three things in here are read through a security-definer projection
 * rather than a table read, and each for a reason RLS cannot serve:
 *
 *   · `list_chat` blanks a hidden message's body. RLS grants whole rows
 *     and cannot mask a column, so reading `chat_messages` directly would
 *     hand back exactly the text that was moderated away.
 *   · `pulse_summary` returns counts and no names. The per-user table is
 *     readable only by its own author — the mentor never reads it.
 *   · `recording_for_playback` requires ATTENDANCE, not enrolment, and
 *     returns nothing rather than an error so "no recording" and "not
 *     allowed" are indistinguishable.
 *
 * No method here returns a join URL. `roomRef` is opaque and the live seam
 * mints a short-lived per-person URL from it — a stored URL outlives the
 * permission that issued it.
 */
import type {
  ChapterQuote, ChapterRequest, ChatMessage, ChatSettings, LiveAttendee,
  LiveRoom, LiveMediaMode, MediaBudgetDecision, MediaBudgetSnapshot, PulseSignal, PulseSummary, RecordingCaptionTrack, RecordingPlayback, RecordingProgress, RecordingUpload,
  RecordingRetentionSettings, RecordingStorageCleanupJob, RecordingUploadPurpose, SessionChapter,
} from "../types";
import { DataError } from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

/** A chapter plus its derived place in the class's timetable (119). */
export type PlannedChapter = {
  id: string; title: string; sortOrder: number; pricePaise: number;
  durationMinutes: number; startsAt: string; endsAt: string;
};

type ChapterRow = {
  id: string; session_id: string; title: string; description: string | null;
  sort_order: number; price_paise: number; duration_minutes: number;
};

type RequestRow = {
  id: string; session_id: string; learner_id: string; amount_paise: number;
  status: ChapterRequest["status"]; order_id: string | null;
  expires_at: string; created_at: string;
};

type RoomRow = {
  session_id: string; provider: string; room_ref: string;
  opened_at: string | null; closed_at: string | null;
};

type ProviderParticipantRow = {
  provider_participant_id: string;
  custom_participant_id: string;
};

export type LiveRoomOpenReservation =
  | { state: "existing"; provider: string; roomRef: string }
  | { state: "opening" }
  | { state: "reserved"; token: string };

type AttendanceRow = {
  session_id: string; user_id: string; first_joined_at: string;
  last_seen_at: string; seconds_present: number;
};

type SettingsRow = {
  session_id: string; enabled: boolean; posting_enabled: boolean;
  replies_enabled: boolean; cooldown_seconds: number;
};

type RecordingUploadRow = {
  id: string; session_id: string; uploaded_by: string; purpose: RecordingUploadPurpose;
  storage_path: string; content_type: string; size_bytes: number; status: RecordingUpload["status"];
  created_at: string; uploaded_at: string | null; published_at: string | null;
  abandoned_at: string | null; deleted_at: string | null;
};

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const mapMediaBudgetSnapshot = (value: unknown): MediaBudgetSnapshot => {
  const row = (value ?? {}) as Record<string, unknown>;
  return {
    billingMonth: String(row.billing_month ?? ""),
    monthlyBudgetMicrousd: num(row.monthly_budget_microusd),
    videoMicrousdPerMinute: num(row.video_microusd_per_minute),
    audioMicrousdPerMinute: num(row.audio_microusd_per_minute),
    videoSoftLimitBps: num(row.video_soft_limit_bps),
    maxReservedMinutesPerPerson: num(row.max_reserved_minutes_per_person),
    usedMicrousd: num(row.used_microusd),
    remainingMicrousd: num(row.remaining_microusd),
    videoReservedMinutes: num(row.video_reserved_minutes),
    audioReservedMinutes: num(row.audio_reserved_minutes),
    participantReservations: num(row.participant_reservations),
    updatedAt: String(row.updated_at ?? ""),
  };
};

const toChapter = (r: ChapterRow): SessionChapter => ({
  id: r.id,
  sessionId: r.session_id,
  title: r.title,
  description: r.description,
  sortOrder: num(r.sort_order),
  pricePaise: num(r.price_paise),
  durationMinutes: num(r.duration_minutes, 30),
});

export function liveDeliveryRepo(client: ClientGetter) {
  const planOf = async (sessionId: string): Promise<PlannedChapter[]> => {
    const sb = await client();
    const { data, error } = await sb.rpc("session_chapter_plan", { p_session_id: sessionId });
    assertOk(error);
    return asRows<Record<string, unknown>>(data).map((r) => ({
      id: String(r.chapter_id ?? ""),
      title: String(r.title ?? ""),
      sortOrder: Number(r.sort_order ?? 0),
      pricePaise: Number(r.price_paise ?? 0),
      durationMinutes: Number(r.duration_minutes ?? 0),
      startsAt: String(r.starts_at ?? ""),
      endsAt: String(r.ends_at ?? ""),
    }));
  };

  return {
    // ── Chapters ───────────────────────────────────────────────────────
    async chapters(sessionId: string): Promise<SessionChapter[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_chapters")
        .select("*")
        .eq("session_id", sessionId)
        .order("sort_order");
      return asRows<ChapterRow>(data).map(toChapter);
    },

    /**
     * What a selection costs. The caller sends ids and receives an amount —
     * never the reverse. A learner who can name their own price will.
     */
    async quoteChapters(sessionId: string, chapterIds: string[]): Promise<{
      amountPaise: number; chapters: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("chapter_amount", {
        p_session_id: sessionId, p_chapter_ids: chapterIds,
      });
      assertOk(error);
      const r = (data ?? {}) as { amount_paise?: number; chapters?: number };
      return { amountPaise: num(r.amount_paise), chapters: num(r.chapters) };
    },

    /**
     * The derived timetable: each part with the instant it starts and ends
     * (119). Read through the SQL function rather than recomputed here — one
     * formula, so the bar a learner sees and the price they are charged can
     * never disagree about which part is still running.
     */
    async chapterPlan(sessionId: string): Promise<PlannedChapter[]> {
      return planOf(sessionId);
    },

    /**
     * The timetables of every listed class that HAS parts, for cards. One
     * table read finds which ones do, and only those pay for a plan call, so
     * a feed of ordinary classes costs a single query.
     */
    async chapterPlansFor(sessionIds: string[]): Promise<Map<string, PlannedChapter[]>> {
      const out = new Map<string, PlannedChapter[]>();
      const ids = [...new Set(sessionIds.filter(Boolean))];
      if (ids.length === 0) return out;
      const sb = await client();
      const { data, error } = await sb.from("session_chapters").select("session_id").in("session_id", ids);
      assertOk(error);
      const withParts = [...new Set(asRows<{ session_id: string }>(data).map((r) => r.session_id))];
      const plans = await Promise.all(withParts.map(async (id) => [id, await planOf(id)] as const));
      for (const [id, plan] of plans) if (plan.length > 0) out.set(id, plan);
      return out;
    },

    /**
     * ── Mentor authoring (119) ─────────────────────────────────────────
     * Plain table writes, not an RPC: `chapters_mentor_write` (029) already
     * scopes them to the session's own mentor, and the eligibility rule
     * (a class that runs more than once) is enforced by 119's trigger. The
     * service layer checks eligibility too, because the mock driver cannot
     * run a trigger and offline dev must refuse the same thing.
     *
     * ⚠️  NO TIME GUARD, DELIBERATELY. A mentor may reshape milestones while
     *     setting the class up AND while it runs. Quotes already taken are
     *     unaffected: 029 snapshots the amount, so repricing never moves a
     *     price a learner agreed to.
     */
    async saveChapter(input: {
      id?: string | null; sessionId: string; title: string; description?: string | null;
      pricePaise: number; durationMinutes: number; sortOrder: number;
    }): Promise<SessionChapter> {
      const sb = await client();
      const row = {
        session_id: input.sessionId,
        title: input.title,
        description: input.description ?? null,
        price_paise: input.pricePaise,
        duration_minutes: input.durationMinutes,
        sort_order: input.sortOrder,
      };

      if (input.id) {
        const { data, error } = await sb
          .from("session_chapters").update(row)
          .eq("id", input.id).eq("session_id", input.sessionId)
          .select("*").maybeSingle();
        assertOk(error);
        const updated = asRow<ChapterRow>(data);
        if (!updated) throw new DataError("NOT_FOUND", "No such payment stage.");
        return toChapter(updated);
      }

      const { data, error } = await sb
        .from("session_chapters").insert(row).select("*").single();
      assertOk(error);
      const created = asRow<ChapterRow>(data);
      if (!created) throw new DataError("INTERNAL_ERROR", "milestone vanished after insert");
      return toChapter(created);
    },

    async deleteChapter(sessionId: string, chapterId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb
        .from("session_chapters").delete()
        .eq("id", chapterId).eq("session_id", sessionId);
      assertOk(error);
    },

    /** How many parts auto-split may make — admin-configurable, not a hardcoded constant (119). */
    async autoSplitSettings(): Promise<{ minParts: number; maxParts: number }> {
      const sb = await client();
      const { data } = await sb.from("milestone_auto_split_settings").select("min_parts, max_parts").eq("id", 1).single();
      const row = data as { min_parts?: number; max_parts?: number } | null;
      return { minParts: Number(row?.min_parts ?? 2), maxParts: Number(row?.max_parts ?? 20) };
    },

    async adminSetAutoSplitSettings(input: { minParts: number; maxParts: number; reason: string }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_milestone_auto_split_settings", {
        p_min_parts: input.minParts, p_max_parts: input.maxParts, p_reason: input.reason,
      });
      assertOk(error);
    },

    /**
     * What a learner arriving NOW would still be buying — read-only, so a
     * session page can show the price before anyone commits (119).
     */
    async remainingChapterQuote(sessionId: string): Promise<{
      amountPaise: number; chapters: number; titles: string[];
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("remaining_chapter_quote", { p_session_id: sessionId });
      assertOk(error);
      const r = (data ?? {}) as { amount_paise?: number; chapters?: number; titles?: unknown };
      return {
        amountPaise: num(r.amount_paise),
        chapters: num(r.chapters),
        titles: Array.isArray(r.titles) ? r.titles.map((t) => String(t)) : [],
      };
    },

    /**
     * Freeze that amount as this learner's quote. Refuses without an open
     * join window (`JOIN_WINDOW_CLOSED`) and on a class with no milestones
     * (`NO_CHAPTERS`) — the caller falls back to the whole-session price on
     * the latter, which is 043's unchanged behaviour.
     */
    async quoteRemainingChapters(sessionId: string): Promise<ChapterQuote & { titles: string[] }> {
      const sb = await client();
      const { data, error } = await sb.rpc("quote_remaining_chapters", { p_session_id: sessionId });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        requestId: String(r.request_id ?? ""),
        amountPaise: num(r.amount_paise),
        chapters: num(r.chapters),
        titles: Array.isArray(r.titles) ? r.titles.map((t) => String(t)) : [],
      };
    },

    /** All-or-nothing: an id outside this session refuses the whole quote. */
    async requestChapters(sessionId: string, chapterIds: string[]): Promise<ChapterQuote> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_chapters", {
        p_session_id: sessionId, p_chapter_ids: chapterIds,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        requestId: String(r.request_id ?? ""),
        amountPaise: num(r.amount_paise),
        chapters: num(r.chapters),
      };
    },

    async myChapterRequest(sessionId: string, learnerId: string): Promise<ChapterRequest | null> {
      const sb = await client();
      const { data } = await sb
        .from("chapter_join_requests")
        .select("*")
        .eq("session_id", sessionId)
        .eq("learner_id", learnerId)
        .maybeSingle();

      const row = asRow<RequestRow>(data);
      if (!row) return null;

      const { data: items } = await sb
        .from("chapter_request_items")
        .select("*")
        .eq("request_id", row.id);

      return {
        id: row.id,
        sessionId: row.session_id,
        learnerId: row.learner_id,
        amountPaise: num(row.amount_paise),
        status: row.status,
        orderId: row.order_id,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
        chapterIds: asRows<{ chapter_id: string }>(items).map((i) => i.chapter_id),
      };
    },

    // ── The room ───────────────────────────────────────────────────────
    async room(sessionId: string): Promise<LiveRoom | null> {
      const sb = await client();
      const { data } = await sb
        .from("live_rooms").select("*").eq("session_id", sessionId).maybeSingle();
      const row = asRow<RoomRow>(data);
      return row
        ? {
            sessionId: row.session_id,
            provider: row.provider,
            roomRef: row.room_ref,
            openedAt: row.opened_at,
            closedAt: row.closed_at,
          }
        : null;
    },

    /**
     * Durable vendor participant mapping. The authentication token is never
     * stored; it is refreshed from the provider whenever the user rejoins.
     */
    async providerParticipant(
      sessionId: string,
      provider: string,
      userId: string
    ): Promise<{ participantId: string; customParticipantId: string } | null> {
      const sb = await client();
      const { data, error } = await sb
        .from("live_provider_participants")
        .select("provider_participant_id,custom_participant_id")
        .eq("session_id", sessionId)
        .eq("provider", provider)
        .eq("user_id", userId)
        .maybeSingle();
      assertOk(error);
      const row = asRow<ProviderParticipantRow>(data);
      return row
        ? {
            participantId: row.provider_participant_id,
            customParticipantId: row.custom_participant_id,
          }
        : null;
    },

    /**
     * Reserve the complete scheduled participant-duration before granting a
     * metered RealtimeKit token. The database serialises the monthly budget
     * across Worker isolates and can downgrade video → audio → text.
     */
    async reserveRealtimeKitBudget(input: {
      sessionId: string;
      requestedMode: LiveMediaMode;
      allowAudioFallback: boolean;
    }): Promise<MediaBudgetDecision> {
      const sb = await client();
      const { data, error } = await sb.rpc("reserve_realtimekit_budget", {
        p_session_id: input.sessionId,
        p_requested_mode: input.requestedMode,
        p_allow_audio_fallback: input.allowAudioFallback,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      const mode = String(row.media_mode ?? "text_only");
      if (!["video_audio", "audio_only", "text_only"].includes(mode)) {
        throw new Error("INTERNAL_ERROR: invalid media-budget response");
      }
      return {
        mediaMode: mode as LiveMediaMode,
        reason: String(row.reason ?? "unknown"),
        reservedMinutes: num(row.reserved_minutes),
        reservedMicrousd: num(row.reserved_microusd),
        usedMicrousd: num(row.used_microusd),
        budgetMicrousd: num(row.budget_microusd),
      };
    },

    async mediaBudgetSnapshot(): Promise<MediaBudgetSnapshot> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_media_budget_snapshot", {});
      assertOk(error);
      return mapMediaBudgetSnapshot(data);
    },

    async setMediaBudget(input: {
      monthlyBudgetMicrousd: number;
      videoMicrousdPerMinute: number;
      audioMicrousdPerMinute: number;
      videoSoftLimitBps: number;
      maxReservedMinutesPerPerson: number;
      reason: string;
    }): Promise<MediaBudgetSnapshot> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_media_budget", {
        p_monthly_budget_microusd: input.monthlyBudgetMicrousd,
        p_video_microusd_per_minute: input.videoMicrousdPerMinute,
        p_audio_microusd_per_minute: input.audioMicrousdPerMinute,
        p_video_soft_limit_bps: input.videoSoftLimitBps,
        p_max_reserved_minutes_per_person: input.maxReservedMinutesPerPerson,
        p_reason: input.reason,
      });
      assertOk(error);
      return mapMediaBudgetSnapshot(data);
    },

    async rememberProviderParticipant(input: {
      sessionId: string;
      provider: string;
      userId: string;
      participantId: string;
      customParticipantId: string;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("live_provider_participants").upsert(
        {
          session_id: input.sessionId,
          provider: input.provider,
          user_id: input.userId,
          provider_participant_id: input.participantId,
          custom_participant_id: input.customParticipantId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "session_id,provider,user_id" }
      );
      assertOk(error);
    },

    async openRoom(sessionId: string, provider: string, roomRef: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("open_live_room", {
        p_session_id: sessionId, p_provider: provider, p_room_ref: roomRef,
      });
      assertOk(error);
    },

    /**
     * Claim the one provider call for a session. The database row is the
     * idempotency boundary across processes; an in-memory lock would split
     * as soon as Render runs a second instance.
     */
    /**
     * Start recording in the class, and the permission around it (202).
     *
     * ⚠️  EVERY ONE OF THESE IS AN RPC, and that is not a style choice.
     *     `session_live_recordings` and `session_recording_grants` have
     *     SELECT-only policies and no UPDATE policy at all — and a
     *     `.update()` against a table with no UPDATE policy does NOT error,
     *     it matches zero rows and returns success. That is how
     *     `gateway_order_id` stayed NULL until 182.
     */
    async recordingState(sessionId: string): Promise<Record<string, unknown>> {
      const sb = await client();
      const { data, error } = await sb.rpc("live_recording_state", { p_session_id: sessionId });
      assertOk(error);
      return (data ?? {}) as Record<string, unknown>;
    },

    async startRecording(
      sessionId: string, provider: string, canRecord: boolean
    ): Promise<{ recordingId: string; alreadyRunning: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("start_live_recording", {
        p_session_id: sessionId, p_provider: provider, p_can_record: canRecord,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        recordingId: String(row.recordingId ?? ""),
        alreadyRunning: row.alreadyRunning === true,
      };
    },

    async stopRecording(sessionId: string): Promise<{ recordingId: string; stopped: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("stop_live_recording", { p_session_id: sessionId });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return { recordingId: String(row.recordingId ?? ""), stopped: row.stopped === true };
    },

    async requestRecordingPermission(sessionId: string, reason: string | null): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("request_recording_permission", {
        p_session_id: sessionId, p_reason: reason,
      });
      assertOk(error);
    },

    async grantRecordingPermission(sessionId: string, userId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("grant_recording_permission", {
        p_session_id: sessionId, p_user_id: userId,
      });
      assertOk(error);
    },

    async reserveOpenRoom(sessionId: string): Promise<LiveRoomOpenReservation> {
      const sb = await client();
      const { data, error } = await sb.rpc("reserve_live_room_open", {
        p_session_id: sessionId,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      const state = String(row.state ?? "");
      if (state === "existing") {
        return {
          state,
          provider: String(row.provider ?? ""),
          roomRef: String(row.room_ref ?? ""),
        };
      }
      if (state === "opening") return { state };
      if (state === "reserved" && row.token) {
        return { state, token: String(row.token) };
      }
      throw new Error("INTERNAL_ERROR: invalid live-room reservation response");
    },

    async finalizeOpenRoom(input: {
      sessionId: string;
      token: string;
      provider: string;
      roomRef: string;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("finalize_live_room_open", {
        p_session_id: input.sessionId,
        p_token: input.token,
        p_provider: input.provider,
        p_room_ref: input.roomRef,
      });
      assertOk(error);
    },

    async releaseOpenRoom(sessionId: string, token: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("release_live_room_open", {
        p_session_id: sessionId,
        p_token: token,
      });
      assertOk(error);
    },

    /** Called every 30s by an open tab. Idempotent by design. */
    async heartbeat(sessionId: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("live_heartbeat", { p_session_id: sessionId });
      assertOk(error);
      return num((data as { seconds_present?: number } | null)?.seconds_present);
    },

    /**
     * How many devices are in this class against how many learners (179).
     *
     * The measurement that should precede any decision to enforce: a class
     * with eight seats taken and twelve learner devices present has four
     * people sharing a login. `extra_devices` is zero for an ordinary class
     * however full or empty, because it compares against learners PRESENT —
     * not seats sold, which would report sharing for every half-empty class.
     */
    async deviceSummary(sessionId: string): Promise<{
      learnerDevicesPresent: number; learnersPresent: number;
      seatsTaken: number; extraDevices: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("session_device_summary", { p_session_id: sessionId });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        learnerDevicesPresent: num(row.learner_devices_present),
        learnersPresent: num(row.learners_present),
        seatsTaken: num(row.seats_taken),
        extraDevices: num(row.extra_devices),
      };
    },

    /**
     * Record which device holds this learner's live seat, and report whether
     * a second one is permitted (179).
     *
     * The refusal only happens when `enableSingleDeviceLiveJoin` is on, which
     * it is not by default: sharing a login is allowed on purpose at launch.
     * The row is written either way, so switching the flag on later starts
     * from a truthful picture rather than treating everybody as a new device
     * at the same moment.
     */
    async claimDevice(sessionId: string, deviceId: string): Promise<{
      allowed: boolean; holder: string | null; tookOver: boolean; enforced: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("claim_live_device", {
        p_session_id: sessionId, p_device_id: deviceId,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        allowed: row.allowed !== false,
        holder: row.holder == null ? null : String(row.holder),
        tookOver: row.took_over === true,
        enforced: row.enforced === true,
      };
    },

    /**
     * Closes the room. Native rooms derive attendance from presence; an
     * external provider deliberately requires a mentor review instead.
     */
    async closeRoom(sessionId: string, minShareBps = 5000): Promise<{
      attendanceMarked: number; requiredSeconds: number; requiresManualAttendanceReview: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("close_live_room", {
        p_session_id: sessionId, p_min_share_bps: minShareBps,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        attendance_marked?: number;
        required_seconds?: number;
        requires_manual_attendance_review?: boolean;
      };
      return {
        attendanceMarked: num(r.attendance_marked),
        requiredSeconds: num(r.required_seconds),
        requiresManualAttendanceReview: r.requires_manual_attendance_review === true,
      };
    },

    async attendees(sessionId: string): Promise<LiveAttendee[]> {
      const sb = await client();
      const { data } = await sb
        .from("live_attendance").select("*").eq("session_id", sessionId);
      return asRows<AttendanceRow>(data).map((r) => ({
        sessionId: r.session_id,
        userId: r.user_id,
        firstJoinedAt: r.first_joined_at,
        lastSeenAt: r.last_seen_at,
        secondsPresent: num(r.seconds_present),
      }));
    },

    // ── Chat ───────────────────────────────────────────────────────────
    /**
     * Absent settings means default-on, matching the table default. A
     * session created before chat existed must not have silent chat.
     */
    async chatSettings(sessionId: string): Promise<ChatSettings> {
      const sb = await client();
      const { data } = await sb
        .from("chat_settings").select("*").eq("session_id", sessionId).maybeSingle();
      const row = asRow<SettingsRow>(data);

      return {
        sessionId,
        enabled: row ? row.enabled !== false : true,
        postingEnabled: row ? row.posting_enabled !== false : true,
        repliesEnabled: row ? row.replies_enabled !== false : true,
        cooldownSeconds: row ? num(row.cooldown_seconds) : 0,
      };
    },

    async setChatSettings(sessionId: string, patch: Partial<Omit<ChatSettings, "sessionId">>): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("chat_settings").upsert(
        {
          session_id: sessionId,
          ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
          ...(patch.postingEnabled === undefined ? {} : { posting_enabled: patch.postingEnabled }),
          ...(patch.repliesEnabled === undefined ? {} : { replies_enabled: patch.repliesEnabled }),
          ...(patch.cooldownSeconds === undefined ? {} : { cooldown_seconds: patch.cooldownSeconds }),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "session_id" }
      );
      assertOk(error);
    },

    async chat(sessionId: string, limit = 200): Promise<ChatMessage[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("list_chat", {
        p_session_id: sessionId, p_limit: limit,
      });
      assertOk(error);

      return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        authorId: String(r.author_id),
        authorName: r.author_name == null ? null : String(r.author_name),
        body: String(r.body),
        replyTo: r.reply_to == null ? null : String(r.reply_to),
        hidden: r.hidden === true,
        isMentor: r.is_mentor === true,
        createdAt: String(r.created_at),
      }));
    },

    async postMessage(sessionId: string, body: string, replyTo?: string | null): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("post_chat_message", {
        p_session_id: sessionId, p_body: body, p_reply_to: replyTo ?? null,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async hideMessage(messageId: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("hide_chat_message", {
        p_message_id: messageId, p_reason: reason,
      });
      assertOk(error);
    },

    // ── The pulse ──────────────────────────────────────────────────────
    async sendPulse(sessionId: string, signal: PulseSignal): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("send_pulse", {
        p_session_id: sessionId, p_signal: signal,
      });
      assertOk(error);
    },

    async pulse(sessionId: string, windowMinutes = 10): Promise<PulseSummary> {
      const sb = await client();
      const { data, error } = await sb.rpc("pulse_summary", {
        p_session_id: sessionId, p_window_minutes: windowMinutes,
      });
      assertOk(error);
      const r = (data ?? {}) as { total?: number; signals?: unknown };
      return {
        total: num(r.total),
        signals: Array.isArray(r.signals)
          ? (r.signals as Record<string, unknown>[]).map((s) => ({
              signal: String(s.signal) as PulseSignal,
              count: num(s.count),
            }))
          : [],
      };
    },

    // ── Recording ──────────────────────────────────────────────────────
    async reserveRecordingUpload(input: {
      sessionId: string;
      purpose: RecordingUploadPurpose;
      storagePath: string;
      contentType: string;
      sizeBytes: number;
    }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("reserve_recording_upload", {
        p_session_id: input.sessionId,
        p_purpose: input.purpose,
        p_storage_path: input.storagePath,
        p_content_type: input.contentType,
        p_size_bytes: input.sizeBytes,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async recordingUpload(uploadId: string): Promise<RecordingUpload | null> {
      const sb = await client();
      const { data, error } = await sb
        .from("session_recording_uploads")
        .select("*")
        .eq("id", uploadId)
        .maybeSingle();
      if (error || !data) return null;
      const r = data as unknown as RecordingUploadRow;
      return {
        id: r.id,
        sessionId: r.session_id,
        uploadedBy: r.uploaded_by,
        purpose: r.purpose,
        storagePath: r.storage_path,
        contentType: r.content_type,
        sizeBytes: num(r.size_bytes),
        status: r.status,
        createdAt: r.created_at,
        uploadedAt: r.uploaded_at,
        publishedAt: r.published_at,
        abandonedAt: r.abandoned_at,
        deletedAt: r.deleted_at,
      };
    },

    async completeRecordingUpload(
      uploadId: string,
      actualContentType: string,
      actualSizeBytes: number
    ): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("complete_recording_upload", {
        p_upload_id: uploadId,
        p_actual_content_type: actualContentType,
        p_actual_size_bytes: actualSizeBytes,
      });
      assertOk(error);
    },

    async abandonRecordingUpload(uploadId: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("abandon_recording_upload", {
        p_upload_id: uploadId,
      });
      assertOk(error);
      return String(data ?? "");
    },

    /** Service-role housekeeping. User routes never call these methods. */
    async staleRecordingUploads(beforeIso: string, limit = 200): Promise<RecordingUpload[]> {
      const sb = await client();
      const { data, error } = await sb.from("session_recording_uploads")
        .select("*")
        .in("status", ["reserved", "uploaded", "abandoned"])
        .order("created_at", { ascending: true })
        .limit(Math.max(1, Math.min(limit, 500)));
      assertOk(error);
      const before = Date.parse(beforeIso);
      return asRows<RecordingUploadRow>(data).filter((r) => {
        if (r.status === "abandoned") return true;
        return (r.status === "reserved" || r.status === "uploaded") &&
          Date.parse(r.created_at) <= before;
      }).map((r) => ({
        id: r.id, sessionId: r.session_id, uploadedBy: r.uploaded_by,
        purpose: r.purpose, storagePath: r.storage_path, contentType: r.content_type,
        sizeBytes: num(r.size_bytes), status: r.status, createdAt: r.created_at,
        uploadedAt: r.uploaded_at, publishedAt: r.published_at,
        abandonedAt: r.abandoned_at, deletedAt: r.deleted_at,
      }));
    },

    async markRecordingUploadDeleted(uploadId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("mark_recording_upload_deleted", {
        p_upload_id: uploadId,
      });
      assertOk(error);
    },

    /** Platform-only policy. It applies at future publication, never retroactively. */
    async recordingRetentionSettings(): Promise<RecordingRetentionSettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("recording_retention_settings_for_admin");
      assertOk(error);
      const row = asRow<Record<string, unknown>>(data) ?? {};
      const retentionDays = num(row.retention_days);
      if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) {
        throw new DataError("INTERNAL_ERROR", "Recording retention settings returned an invalid period.");
      }
      return {
        retentionDays,
        updatedAt: row.updated_at == null ? null : String(row.updated_at),
      };
    },

    async setRecordingRetentionSettings(input: {
      retentionDays: number;
      reason: string;
    }): Promise<RecordingRetentionSettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_recording_retention_settings", {
        p_retention_days: input.retentionDays,
        p_reason: input.reason,
      });
      assertOk(error);
      const row = asRow<Record<string, unknown>>(data) ?? {};
      const retentionDays = num(row.retention_days);
      if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) {
        throw new DataError("INTERNAL_ERROR", "Recording retention update returned an invalid period.");
      }
      return {
        retentionDays,
        updatedAt: row.updated_at == null ? null : String(row.updated_at),
      };
    },

    /** Service-role only: queues current expired publication artefacts. */
    async queueExpiredRecordingStorageCleanup(limit = 100): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("queue_expired_recording_storage_cleanup", {
        p_limit: Math.max(1, Math.min(limit, 500)),
      });
      assertOk(error);
      const queued = num(data);
      if (!Number.isInteger(queued) || queued < 0) {
        throw new DataError("INTERNAL_ERROR", "Recording storage cleanup returned an invalid queue count.");
      }
      return queued;
    },

    /** Service-role only: claims a bounded batch with opaque lock tokens. */
    async claimRecordingStorageCleanup(limit = 25): Promise<RecordingStorageCleanupJob[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("claim_recording_storage_cleanup", {
        p_limit: Math.max(1, Math.min(limit, 100)),
      });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((row) => {
        const artifactKind: RecordingStorageCleanupJob["artifactKind"] | null = row.artifact_kind === "video" || row.artifact_kind === "captions"
          ? row.artifact_kind as RecordingStorageCleanupJob["artifactKind"]
          : null;
        const attempts = num(row.attempts);
        if (!artifactKind || !Number.isInteger(attempts) || attempts < 1) {
          throw new DataError("INTERNAL_ERROR", "Recording storage cleanup returned an invalid job.");
        }
        return {
          jobId: String(row.job_id ?? ""),
          lockToken: String(row.lock_token ?? ""),
          storagePath: String(row.storage_path ?? ""),
          artifactKind,
          attempts,
        };
      }).map((job) => {
        if (!job.jobId || !job.lockToken || !job.storagePath) {
          throw new DataError("INTERNAL_ERROR", "Recording storage cleanup returned an incomplete job.");
        }
        return job;
      });
    },

    /** Service-role only: records deletion or releases a job for retry. */
    async finishRecordingStorageCleanup(input: {
      jobId: string;
      lockToken: string;
      success: boolean;
      error?: string | null;
      retrySeconds?: number;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("finish_recording_storage_cleanup", {
        p_job_id: input.jobId,
        p_lock_token: input.lockToken,
        p_success: input.success,
        p_error: input.error ?? null,
        p_retry_seconds: input.retrySeconds ?? 60,
      });
      assertOk(error);
    },

    async publishRecording(input: {
      sessionId: string; recordingUploadId: string;
      durationSeconds?: number | null;
      captionTracks?: Array<{ uploadId: string; languageCode: string; label: string; isDefault: boolean }>;
    }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("publish_recording_v2", {
        p_session_id: input.sessionId,
        p_recording_upload_id: input.recordingUploadId,
        p_duration_seconds: input.durationSeconds ?? null,
        p_caption_tracks: input.captionTracks ?? [],
      });
      assertOk(error);
      return String(data ?? "");
    },

    /** Null when there is none OR the caller may not play it. Indistinguishable. */
    async recording(sessionId: string): Promise<RecordingPlayback | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("recording_for_playback_v2", {
        p_session_id: sessionId,
      });
      if (error) return null;

      const rows = (data ?? []) as Record<string, unknown>[];
      const first = rows[0];
      const rawTracks = Array.isArray(first?.caption_tracks)
        ? first.caption_tracks as Record<string, unknown>[]
        : [];
      return first
        ? {
            recordingId: String(first.recording_id),
            storagePath: String(first.storage_path),
            availableUntil: String(first.available_until),
            durationSeconds: first.duration_seconds == null ? null : num(first.duration_seconds),
            captionsPath: first.captions_path == null ? null : String(first.captions_path),
            captionTracks: rawTracks.map((track): RecordingCaptionTrack => ({
              languageCode: String(track.languageCode ?? track.language_code ?? "en"),
              label: String(track.label ?? "Captions"),
              storagePath: String(track.storagePath ?? track.storage_path ?? ""),
              isDefault: track.isDefault === true || track.is_default === true,
            })).filter((track) => Boolean(track.storagePath)),
            positionSeconds: num(first.position_seconds),
            completed: first.playback_completed === true,
            progressUpdatedAt: first.progress_updated_at == null ? null : String(first.progress_updated_at),
          }
        : null;
    },

    async saveRecordingProgress(input: {
      sessionId: string; positionSeconds: number; durationSeconds?: number | null; completed?: boolean;
    }): Promise<RecordingProgress> {
      const sb = await client();
      const { data, error } = await sb.rpc("save_recording_progress", {
        p_session_id: input.sessionId,
        p_position_seconds: input.positionSeconds,
        p_duration_seconds: input.durationSeconds ?? null,
        p_completed: input.completed ?? false,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        recordingId: String(row.recording_id ?? ""),
        positionSeconds: num(row.position_seconds),
        durationSeconds: row.duration_seconds == null ? null : num(row.duration_seconds),
        completed: row.completed === true,
      };
    },

    async reserveProviderCapacity(
      sessionId: string,
      provider: "livekit" | "zego" | "cloudflare_realtimekit" | "daily" | "hundred_ms"
    ): Promise<import("@/lib/db/types").LiveProviderUsageReservation> {
      const sb = await client();
      const { data, error } = await sb.rpc("reserve_live_provider_capacity", {
        p_session_id: sessionId,
        p_provider: provider,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        reserved: row.reserved === true,
        provider,
        periodKey: String(row.period_key ?? ""),
        reservedMinutes: num(row.reserved_minutes),
        usedMinutes: num(row.used_minutes),
        remainingMinutes: num(row.remaining_minutes),
        actualMinutes: num(row.actual_minutes),
        reason: row.reason == null ? undefined : String(row.reason),
      };
    },

    async releaseProviderCapacity(
      sessionId: string,
      provider: "livekit" | "zego" | "cloudflare_realtimekit" | "daily" | "hundred_ms"
    ): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("release_live_provider_capacity", {
        p_session_id: sessionId,
        p_provider: provider,
      });
      assertOk(error);
    },

    async reconcileProviderUsage(sessionId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("reconcile_live_provider_usage", {
        p_session_id: sessionId,
      });
      assertOk(error);
    },

    async expireLiveRooms(): Promise<LiveRoom[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("expire_live_rooms", {});
      assertOk(error);
      return asRows<{ session_id: string; provider: string; room_ref: string }>(data).map((row) => ({
        sessionId: row.session_id,
        provider: row.provider,
        roomRef: row.room_ref,
        openedAt: null,
        closedAt: null,
      }));
    },
  };
}
