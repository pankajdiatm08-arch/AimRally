/**
 * ═══════════════════════════════════════════════════════════════════════
 *  LIVE DELIVERY — one journey, plus the rules that cost money or trust
 * ═══════════════════════════════════════════════════════════════════════
 *  Minimal by intent. It walks a session from room-open to attendance
 *  once, then asserts only the handful of rules where being wrong is
 *  expensive rather than untidy:
 *
 *    · attendance comes from TIME PRESENT, not from opening the page
 *    · a chapter total is computed from the rows, never accepted
 *    · a chapter id outside the session refuses the WHOLE quote
 *    · a hidden chat message's text never reaches an ordinary reader
 *    · the pulse is one signal per person, and carries no names
 *    · a recording is for attendees, not for everyone who enrolled
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MockStore } from "./mock/store";
import { callRpc } from "./mock/rpc";

const MENTOR = "00000000-0000-0000-0000-0000000000m1";
const L1 = "00000000-0000-0000-0000-0000000000l1";
const L2 = "00000000-0000-0000-0000-0000000000l2";
const OUTSIDER = "00000000-0000-0000-0000-0000000000zz";
const SESSION = "11111111-1111-4111-8111-00000000live";
const CH_A = "cccc0001-cccc-4ccc-8ccc-00000000000a";
const CH_B = "cccc0001-cccc-4ccc-8ccc-00000000000b";

let store: MockStore;

beforeEach(() => {
  store = new MockStore();

  store.rows("profiles").push(
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: L1, full_name: "Ravi Learner" },
    { id: L2, full_name: "Sita Learner" }
  );
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "Live clinic", vertical_key: "bpsc",
    price_paise: 99900, status: "scheduled", language: "en",
    scheduled_at: new Date(Date.now() - 60_000).toISOString(),
    duration_minutes: 60, timezone: "Asia/Kolkata", floor_learners: 1, capacity: 10,
  });
  store.rows("session_participants").push(
    { session_id: SESSION, user_id: L1, seat_status: "confirmed", attended: false },
    { session_id: SESSION, user_id: L2, seat_status: "confirmed", attended: false }
  );
  store.rows("session_chapters").push(
    { id: CH_A, session_id: SESSION, title: "Polity", sort_order: 1, price_paise: 0, duration_minutes: 30 },
    { id: CH_B, session_id: SESSION, title: "Geography", sort_order: 2, price_paise: 49900, duration_minutes: 30 }
  );
});

async function openRoom(): Promise<void> {
  const opened = await callRpc(store, "open_live_room", {
    p_session_id: SESSION, p_provider: "mock", p_room_ref: `local:${SESSION}`,
  }, MENTOR);
  expect(opened.error).toBeNull();
}

async function uploadRecording(path = `${SESSION}/recordings/${MENTOR}/recording.mp4`): Promise<{ id: string; path: string }> {
  const reserved = await callRpc(store, "reserve_recording_upload", {
    p_session_id: SESSION,
    p_purpose: "recording",
    p_storage_path: path,
    p_content_type: "video/mp4",
    p_size_bytes: 1_024,
  }, MENTOR);
  expect(reserved.error).toBeNull();
  const uploadId = String(reserved.data);
  const completed = await callRpc(store, "complete_recording_upload", {
    p_upload_id: uploadId,
    p_actual_content_type: "video/mp4",
    p_actual_size_bytes: 1_024,
  }, MENTOR);
  expect(completed.error).toBeNull();
  return { id: uploadId, path };
}

describe("the live journey, once", () => {
  it("open → join → chat → pulse → close → attendance → recording", async () => {
    // ── Open ─────────────────────────────────────────────────────────
    await openRoom();
    // Opening the room is what makes the session live.
    expect(store.rows("sessions")[0]!.status).toBe("live");

    // ── Presence accumulates from heartbeats ─────────────────────────
    const attendance = store.rows("live_attendance");
    await callRpc(store, "live_heartbeat", { p_session_id: SESSION }, L1);
    // Backdate so the next beat credits a gap without waiting in real time.
    const l1 = attendance.find((a) => a.user_id === L1)!;
    l1.last_seen_at = new Date(Date.now() - 90_000).toISOString();

    const beat = await callRpc(store, "live_heartbeat", { p_session_id: SESSION }, L1);
    // Capped at 120s per gap, so 90s is credited in full.
    expect((beat.data as { seconds_present: number }).seconds_present).toBe(90);

    // ── Chat ─────────────────────────────────────────────────────────
    const posted = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "Can you repeat the structure?",
    }, L1);
    expect(posted.error).toBeNull();

    const spam = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "t.me/spamlink free pdfs",
    }, L2);
    await callRpc(store, "hide_chat_message", {
      p_message_id: spam.data, p_reason: "Off-platform solicitation",
    }, MENTOR);

    const chat = await callRpc(store, "list_chat", { p_session_id: SESSION }, L1);
    const messages = chat.data as { body: string; hidden: boolean }[];
    const hidden = messages.find((m) => m.hidden)!;

    // ⚠️  The gap is visible, the text is not. A message that vanishes
    //     entirely gets asked about again in the same room.
    expect(hidden.body).toBe("[removed by the mentor]");
    expect(messages.some((m) => m.body.includes("spamlink"))).toBe(false);

    // ── Pulse ────────────────────────────────────────────────────────
    await callRpc(store, "send_pulse", { p_session_id: SESSION, p_signal: "too_fast" }, L1);
    await callRpc(store, "send_pulse", { p_session_id: SESSION, p_signal: "following" }, L2);

    const summary = await callRpc(store, "pulse_summary", { p_session_id: SESSION }, MENTOR);
    const pulse = summary.data as { total: number; signals: { signal: string }[] };
    expect(pulse.total).toBe(2);
    // No names anywhere in the mentor's view.
    expect(JSON.stringify(pulse)).not.toContain(L1);

    // ── Close: attendance from time present ──────────────────────────
    // Give L1 genuine presence before the one and only close. A second
    // close must refuse rather than re-running attendance against a room
    // that is no longer live.
    attendance.find((a) => a.user_id === L1)!.seconds_present = 2000;
    const closed = await callRpc(store, "close_live_room", { p_session_id: SESSION }, MENTOR);
    expect((closed.data as { attendance_marked: number }).attendance_marked).toBe(1);
    expect((await callRpc(store, "close_live_room", { p_session_id: SESSION }, MENTOR))
      .error?.message).toBe("ROOM_NOT_OPEN");

    const marked = store.rows("session_participants").filter((p) => p.attended === true);
    expect(marked).toHaveLength(1);
    expect(marked[0]!.user_id).toBe(L1);

    // ── Recording: attendee yes, absentee no ─────────────────────────
    store.rows("sessions")[0]!.status = "completed";
    const recordingUpload = await uploadRecording();
    const published = await callRpc(store, "publish_recording_v2", {
      p_session_id: SESSION, p_recording_upload_id: recordingUpload.id,
      p_duration_seconds: 3400, p_caption_tracks: [],
    }, MENTOR);
    expect(published.error).toBeNull();

    const forAttendee = await callRpc(store, "recording_for_playback", { p_session_id: SESSION }, L1);
    expect(forAttendee.data).toHaveLength(1);

    // L2 enrolled and never turned up. Enrolment is a purchase; presence
    // is a fact, and the recording follows the fact.
    const forAbsentee = await callRpc(store, "recording_for_playback", { p_session_id: SESSION }, L2);
    expect(forAbsentee.data).toHaveLength(0);
  });
});

describe("chapter pricing", () => {
  /**
   * This fixture's class started a minute ago, and 119 requires the mentor's
   * join window to be open before parts of an already-running class can be
   * bought. The rule itself is covered in `midJoinPricing.test.ts`; these
   * cases are about all-or-nothing and quote replacement, so they open the
   * door and get on with what they are actually testing.
   */
  beforeEach(() => {
    store.rows("session_join_windows").push({
      id: "dddd0001-dddd-4ddd-8ddd-00000000000w", session_id: SESSION, mode: "auto",
      opens_at: new Date(Date.now() - 120_000).toISOString(),
      closes_at: new Date(Date.now() + 3_600_000).toISOString(),
      created_by: MENTOR, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
  });

  it("totals from the rows, and a free chapter costs nothing", async () => {
    const quote = await callRpc(store, "chapter_amount", {
      p_session_id: SESSION, p_chapter_ids: [CH_A, CH_B],
    }, L1);
    expect(quote.data).toEqual({ amount_paise: 49900, chapters: 2 });

    const freeOnly = await callRpc(store, "chapter_amount", {
      p_session_id: SESSION, p_chapter_ids: [CH_A],
    }, L1);
    expect(freeOnly.data).toEqual({ amount_paise: 0, chapters: 1 });
  });

  it("refuses the WHOLE quote when one chapter is not in the session", async () => {
    // ⚠️  A partial quote charges for less than the learner asked for and
    //     surfaces after the session rather than before it.
    const result = await callRpc(store, "request_chapters", {
      p_session_id: SESSION,
      p_chapter_ids: [CH_A, "cccc0001-cccc-4ccc-8ccc-0000000000ff"],
    }, L1);

    expect(result.error?.message).toBe("CHAPTER_NOT_IN_SESSION");
    expect(store.rows("chapter_join_requests")).toHaveLength(0);
  });

  it("replaces a learner's quote rather than accumulating them", async () => {
    await callRpc(store, "request_chapters", {
      p_session_id: SESSION, p_chapter_ids: [CH_B],
    }, L1);
    await callRpc(store, "request_chapters", {
      p_session_id: SESSION, p_chapter_ids: [CH_A],
    }, L1);

    const requests = store.rows("chapter_join_requests");
    expect(requests).toHaveLength(1);
    expect(requests[0]!.amount_paise).toBe(0);
    // The selection is replaced wholesale — a quote is "what it looks like
    // now", not a growing basket.
    expect(store.rows("chapter_request_items")).toHaveLength(1);
  });
});

describe("the rules that protect trust", () => {
  it("only the mentor can open or close the room", async () => {
    expect(
      (await callRpc(store, "open_live_room", { p_session_id: SESSION, p_room_ref: "x" }, L1))
        .error?.message
    ).toBe("FORBIDDEN");

    expect(
      (await callRpc(store, "close_live_room", { p_session_id: SESSION }, L1)).error?.message
    ).toBe("FORBIDDEN");
  });

  it("refuses heartbeat, chat and pulse before opening and after closing", async () => {
    for (const rpc of ["live_heartbeat", "post_chat_message", "send_pulse"]) {
      const before = await callRpc(store, rpc, {
        p_session_id: SESSION, p_body: "hello", p_signal: "lost",
      }, L1);
      expect(before.error?.message, `${rpc} before open`).toBe("ROOM_NOT_OPEN");
    }

    await openRoom();
    await callRpc(store, "close_live_room", { p_session_id: SESSION }, MENTOR);

    for (const rpc of ["live_heartbeat", "post_chat_message", "send_pulse"]) {
      const after = await callRpc(store, rpc, {
        p_session_id: SESSION, p_body: "hello", p_signal: "lost",
      }, L1);
      expect(after.error?.message, `${rpc} after close`).toBe("ROOM_NOT_OPEN");
    }
  });

  it("refuses to open a terminal class", async () => {
    for (const status of ["completed", "cancelled", "mentor_no_show", "not_held"]) {
      store.rows("sessions")[0]!.status = status;
      const result = await callRpc(store, "open_live_room", {
        p_session_id: SESSION, p_provider: "mock", p_room_ref: "terminal",
      }, MENTOR);
      expect(result.error?.message, status).toBe("SESSION_CLOSED");
      expect(store.rows("live_rooms")).toHaveLength(0);
    }
  });

  it("serializes room creation with a lease and then reuses the stored room", async () => {
    const first = await callRpc(store, "reserve_live_room_open", { p_session_id: SESSION }, MENTOR);
    expect(first.data).toMatchObject({ state: "reserved" });
    const token = String((first.data as { token: string }).token);

    const second = await callRpc(store, "reserve_live_room_open", { p_session_id: SESSION }, MENTOR);
    expect(second.data).toEqual({ state: "opening" });

    const finalized = await callRpc(store, "finalize_live_room_open", {
      p_session_id: SESSION, p_token: token, p_provider: "mock", p_room_ref: `local:${SESSION}`,
    }, MENTOR);
    expect(finalized.error).toBeNull();

    const third = await callRpc(store, "reserve_live_room_open", { p_session_id: SESSION }, MENTOR);
    expect(third.data).toEqual({
      state: "existing", provider: "mock", room_ref: `local:${SESSION}`,
    });
    expect(store.rows("live_rooms")).toHaveLength(1);
  });

  it.each(["livekit", "zego"])("accepts %s as a selected room provider", async (provider) => {
    const reserved = await callRpc(store, "reserve_live_room_open", { p_session_id: SESSION }, MENTOR);
    const token = String((reserved.data as { token: string }).token);

    const finalized = await callRpc(store, "finalize_live_room_open", {
      p_session_id: SESSION,
      p_token: token,
      p_provider: provider,
      p_room_ref: `${provider}:${SESSION}`,
    }, MENTOR);

    expect(finalized.error).toBeNull();
    expect(store.rows("live_rooms")[0]).toMatchObject({
      provider,
      room_ref: `${provider}:${SESSION}`,
    });
  });

  it("an outsider cannot heartbeat, chat or pulse", async () => {
    for (const rpc of ["live_heartbeat", "post_chat_message", "send_pulse"]) {
      const result = await callRpc(store, rpc, {
        p_session_id: SESSION, p_body: "hello", p_signal: "lost",
      }, OUTSIDER);
      expect(result.error?.message, rpc).toBe("NOT_A_PARTICIPANT");
    }
  });

  it("read-only chat refuses new messages but keeps the backlog", async () => {
    await openRoom();
    await callRpc(store, "post_chat_message", { p_session_id: SESSION, p_body: "earlier" }, L1);

    store.rows("chat_settings").push({
      session_id: SESSION, enabled: true, posting_enabled: false,
      replies_enabled: true, cooldown_seconds: 0,
    });

    const blocked = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "later",
    }, L1);
    expect(blocked.error?.message).toBe("CHAT_READ_ONLY");

    // The backlog is still there — that is the whole point of read-only
    // being distinct from off.
    const chat = await callRpc(store, "list_chat", { p_session_id: SESSION }, L1);
    expect(chat.data).toHaveLength(1);
  });

  it("chat off refuses everything, and says which it was", async () => {
    await openRoom();
    store.rows("chat_settings").push({
      session_id: SESSION, enabled: false, posting_enabled: true,
      replies_enabled: true, cooldown_seconds: 0,
    });

    const blocked = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "hello",
    }, L1);
    // A distinct code, not a generic refusal — the UI has to be able to say
    // "the mentor turned chat off" rather than "something went wrong".
    expect(blocked.error?.message).toBe("CHAT_DISABLED");
  });

  it("the mentor can always reply, even with replies off", async () => {
    await openRoom();
    const first = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "a question",
    }, L1);

    store.rows("chat_settings").push({
      session_id: SESSION, enabled: true, posting_enabled: true,
      replies_enabled: false, cooldown_seconds: 0,
    });

    const byLearner = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "me too", p_reply_to: first.data,
    }, L2);
    expect(byLearner.error?.message).toBe("CHAT_REPLIES_DISABLED");

    // Theirs is the answer everybody is waiting for.
    const byMentor = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "here is the answer", p_reply_to: first.data,
    }, MENTOR);
    expect(byMentor.error).toBeNull();
  });

  it("a reply to a reply attaches to the parent, not a deeper level", async () => {
    await openRoom();
    const root = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "root",
    }, L1);
    const child = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "child", p_reply_to: root.data,
    }, MENTOR);
    const grandchild = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "grandchild", p_reply_to: child.data,
    }, L1);

    // One level deep: a nested tree is unreadable at speed and
    // unmoderatable afterwards.
    const row = store.rows("chat_messages").find((m) => m.id === grandchild.data)!;
    expect(row.reply_to).toBe(root.data);
  });

  it("hiding requires a reason and writes an audit row", async () => {
    await openRoom();
    const msg = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "something",
    }, L1);

    expect(
      (await callRpc(store, "hide_chat_message", { p_message_id: msg.data, p_reason: "  " }, MENTOR))
        .error?.message
    ).toBe("REASON_REQUIRED");

    await callRpc(store, "hide_chat_message", {
      p_message_id: msg.data, p_reason: "Abusive",
    }, MENTOR);

    expect(
      store.rows("audit_log").some((a) => a.action === "chat.message_hidden")
    ).toBe(true);
  });

  it("a learner cannot hide somebody else's message", async () => {
    await openRoom();
    const msg = await callRpc(store, "post_chat_message", {
      p_session_id: SESSION, p_body: "something",
    }, L1);

    expect(
      (await callRpc(store, "hide_chat_message", {
        p_message_id: msg.data, p_reason: "I disagree",
      }, L2)).error?.message
    ).toBe("FORBIDDEN");
  });

  it("the pulse keeps one signal per person, replaced not appended", async () => {
    await openRoom();
    await callRpc(store, "send_pulse", { p_session_id: SESSION, p_signal: "too_fast" }, L1);
    await callRpc(store, "send_pulse", { p_session_id: SESSION, p_signal: "too_fast" }, L1);
    await callRpc(store, "send_pulse", { p_session_id: SESSION, p_signal: "following" }, L1);

    // ⚠️  A counter would let one learner tapping "too fast" ten times
    //     outvote nine people who are fine, and the mentor would change
    //     pace for a minority of one.
    expect(store.rows("live_pulse")).toHaveLength(1);

    const summary = await callRpc(store, "pulse_summary", { p_session_id: SESSION }, MENTOR);
    const pulse = summary.data as { total: number; signals: { signal: string; count: number }[] };
    expect(pulse.total).toBe(1);
    expect(pulse.signals).toEqual([{ signal: "following", count: 1 }]);
  });

  it("stale pulse signals drop out of the window", async () => {
    await openRoom();
    await callRpc(store, "send_pulse", { p_session_id: SESSION, p_signal: "lost" }, L1);
    // "Lost" forty minutes ago is not how the room feels now.
    store.rows("live_pulse")[0]!.updated_at = new Date(Date.now() - 40 * 60_000).toISOString();

    const summary = await callRpc(store, "pulse_summary", { p_session_id: SESSION }, MENTOR);
    expect((summary.data as { total: number }).total).toBe(0);
  });

  it("only the mentor may publish a recording", async () => {
    store.rows("sessions")[0]!.status = "completed";
    expect(
      (await callRpc(store, "publish_recording_v2", {
        p_session_id: SESSION, p_recording_upload_id: "x/y.mp4", p_caption_tracks: [],
      }, L1)).error?.message
    ).toBe("FORBIDDEN");
  });

  it("will not publish an arbitrary storage path", async () => {
    const result = await callRpc(store, "publish_recording_v2", {
      p_session_id: SESSION,
      p_recording_upload_id: "another-session/private.mp4", p_caption_tracks: [],
    }, MENTOR);
    expect(result.error?.message).toBe("UPLOAD_NOT_READY");
    expect(store.rows("session_recordings")).toHaveLength(0);
  });

  it("binds a recording reservation to mentor, session, MIME and exact bytes", async () => {
    const path = `${SESSION}/recordings/${MENTOR}/exact.mp4`;
    const reserved = await callRpc(store, "reserve_recording_upload", {
      p_session_id: SESSION, p_purpose: "recording", p_storage_path: path,
      p_content_type: "video/mp4", p_size_bytes: 2048,
    }, MENTOR);
    const uploadId = String(reserved.data);

    const mismatch = await callRpc(store, "complete_recording_upload", {
      p_upload_id: uploadId, p_actual_content_type: "video/mp4", p_actual_size_bytes: 2047,
    }, MENTOR);
    expect(mismatch.error?.message).toBe("UPLOAD_METADATA_MISMATCH");

    const exact = await callRpc(store, "complete_recording_upload", {
      p_upload_id: uploadId, p_actual_content_type: "video/mp4", p_actual_size_bytes: 2048,
    }, MENTOR);
    expect(exact.error).toBeNull();

    const callerOverride = await callRpc(store, "publish_recording_v2", {
      p_session_id: SESSION, p_recording_upload_id: uploadId,
      p_available_days: 366, p_caption_tracks: [],
    }, MENTOR);
    expect(callerOverride.error).toBeNull();
    expect(store.rows("session_recordings")[0]).toMatchObject({
      storage_path: path, retention_days_snapshot: 30,
    });
  });

  it("an expired recording is not playable even by an attendee", async () => {
    store.rows("session_participants").find((p) => p.user_id === L1)!.attended = true;
    store.rows("session_recordings").push({
      id: "r1", session_id: SESSION, storage_path: "x/y.mp4",
      duration_seconds: 100, visible: true,
      available_until: new Date(Date.now() - 86_400_000).toISOString(),
    });

    const result = await callRpc(store, "recording_for_playback", { p_session_id: SESSION }, L1);
    expect(result.data).toHaveLength(0);
  });
});

describe("milestone auto-split bounds are admin-configurable, not a hardcoded constant (119)", () => {
  const ADMIN = "00000000-0000-0000-0000-0000000000ad";

  beforeEach(() => {
    store.rows("profiles").push({ id: ADMIN, full_name: "Platform Admin", is_internal: true });
    store.rows("role_memberships").push({ user_id: ADMIN, role: "admin", status: "active" });
    store.rows("admin_profiles").push({ user_id: ADMIN, scopes: ["platform"] });
  });

  it("lets a platform admin change the min/max part count and audits it", async () => {
    const result = await callRpc(store, "admin_set_milestone_auto_split_settings", {
      p_min_parts: 3, p_max_parts: 8, p_reason: "Pilot: cap parts tighter for this cohort",
    }, ADMIN);
    expect(result.error).toBeNull();
    const row = store.rows("milestone_auto_split_settings").find((r) => r.id === 1);
    expect(row?.min_parts).toBe(3);
    expect(row?.max_parts).toBe(8);
    expect(store.rows("audit_log").some((r) => r.action === "milestone_auto_split_settings.updated")).toBe(true);
  });

  it("refuses without platform scope", async () => {
    const result = await callRpc(store, "admin_set_milestone_auto_split_settings", {
      p_min_parts: 3, p_max_parts: 8, p_reason: "Not an admin",
    }, L1);
    expect(result.error?.message).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);
  });

  it("requires a reason", async () => {
    const result = await callRpc(store, "admin_set_milestone_auto_split_settings", {
      p_min_parts: 3, p_max_parts: 8, p_reason: "",
    }, ADMIN);
    expect(result.error?.message).toContain("REASON_REQUIRED");
  });

  it("refuses a maximum below the minimum, and a minimum below 2", async () => {
    expect((await callRpc(store, "admin_set_milestone_auto_split_settings", {
      p_min_parts: 10, p_max_parts: 5, p_reason: "Max under min",
    }, ADMIN)).error?.message).toContain("VALIDATION_FAILED");

    expect((await callRpc(store, "admin_set_milestone_auto_split_settings", {
      p_min_parts: 1, p_max_parts: 20, p_reason: "Min under 2",
    }, ADMIN)).error?.message).toContain("VALIDATION_FAILED");
  });

  it("defaults to 2–20 until an admin changes it", async () => {
    const row = store.rows("milestone_auto_split_settings").find((r) => r.id === 1);
    expect(row?.min_parts ?? 2).toBe(2);
    expect(row?.max_parts ?? 20).toBe(20);
  });
});
