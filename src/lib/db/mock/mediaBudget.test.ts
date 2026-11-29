import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

const MENTOR = "10000000-0000-0000-0000-000000000001";
const LEARNER = "10000000-0000-0000-0000-000000000002";
const OUTSIDER = "10000000-0000-0000-0000-000000000003";
const ADMIN = "10000000-0000-0000-0000-000000000004";
const SESSION = "20000000-0000-0000-0000-000000000001";

let store: MockStore;

function monthUtc(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

function seed(): void {
  store = new MockStore();
  push("profiles", [
    { id: MENTOR, full_name: "Media Partner" },
    { id: LEARNER, full_name: "Media Learner" },
    { id: OUTSIDER, full_name: "Outsider" },
    { id: ADMIN, full_name: "Platform Admin", is_internal: true },
  ]);
  push("role_memberships", [
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: OUTSIDER, role: "learner", status: "active" },
    { user_id: ADMIN, role: "admin", status: "active" },
  ]);
  push("admin_profiles", [
    { user_id: ADMIN, granted_by: ADMIN, scopes: ["platform"] },
  ]);
  push("sessions", [
    {
      id: SESSION,
      mentor_id: MENTOR,
      title: "Budgeted media class",
      status: "live",
      duration_minutes: 60,
    },
  ]);
  push("session_participants", [
    { session_id: SESSION, user_id: LEARNER, seat_status: "confirmed", attended: false },
  ]);
  push("live_rooms", [
    {
      session_id: SESSION,
      provider: "cloudflare_realtimekit",
      room_ref: "meeting-1",
      opened_at: new Date().toISOString(),
      closed_at: null,
    },
  ]);
  push("media_budget_settings", [
    {
      id: 1,
      monthly_budget_microusd: 3_000_000,
      video_microusd_per_minute: 2_000,
      audio_microusd_per_minute: 500,
      video_soft_limit_bps: 8_000,
      max_reserved_minutes_per_person: 480,
      updated_at: new Date().toISOString(),
    },
  ]);
}

const reserve = (requestedMode: "video_audio" | "audio_only" | "text_only", uid = LEARNER) =>
  callRpc(store, "reserve_realtimekit_budget", {
    p_session_id: SESSION,
    p_requested_mode: requestedMode,
    p_allow_audio_fallback: true,
  }, uid);

beforeEach(seed);

describe("RealtimeKit media budget", () => {
  it("refuses someone who is not a class party", async () => {
    expect((await reserve("video_audio", OUTSIDER)).error?.message).toContain("NOT_A_PARTICIPANT");
  });

  it("reserves the complete scheduled duration before video", async () => {
    const result = await reserve("video_audio");
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({
      media_mode: "video_audio",
      reason: "within_video_budget",
      reserved_minutes: 60,
      reserved_microusd: 120_000,
    });
  });

  it("reuses one reservation when the learner reconnects", async () => {
    const first = await reserve("video_audio");
    const second = await reserve("video_audio");
    expect(first.error).toBeNull();
    expect(second.data).toMatchObject({
      media_mode: "video_audio",
      reason: "existing_reservation",
      reserved_microusd: 120_000,
    });
    expect(store.rows("media_usage_reservations")).toHaveLength(1);
  });

  it("downgrades video to audio after the video soft limit", async () => {
    push("media_usage_reservations", [{
      id: "existing-usage",
      billing_month: monthUtc(),
      session_id: "other-session",
      user_id: OUTSIDER,
      provider: "cloudflare_realtimekit",
      media_mode: "video_audio",
      reserved_minutes: 1_200,
      reserved_microusd: 2_400_000,
      created_at: new Date().toISOString(),
    }]);
    expect((await reserve("video_audio")).data).toMatchObject({
      media_mode: "audio_only",
      reason: "video_budget_soft_or_hard_limit",
      reserved_microusd: 30_000,
    });
  });

  it("preserves text when the hard ceiling cannot fund audio", async () => {
    push("media_usage_reservations", [{
      id: "existing-usage",
      billing_month: monthUtc(),
      session_id: "other-session",
      user_id: OUTSIDER,
      provider: "cloudflare_realtimekit",
      media_mode: "video_audio",
      reserved_minutes: 1_500,
      reserved_microusd: 2_990_000,
      created_at: new Date().toISOString(),
    }]);
    expect((await reserve("video_audio")).data).toMatchObject({
      media_mode: "text_only",
      reason: "monthly_media_budget_reached",
      reserved_microusd: 0,
    });
  });

  it("requires platform scope and audits an administrator budget change", async () => {
    const denied = await callRpc(store, "admin_set_media_budget", {
      p_monthly_budget_microusd: 4_000_000,
      p_video_microusd_per_minute: 2_000,
      p_audio_microusd_per_minute: 500,
      p_video_soft_limit_bps: 8_000,
      p_max_reserved_minutes_per_person: 240,
      p_reason: "Monthly operating ceiling update",
    }, LEARNER);
    expect(denied.error?.message).toContain("FORBIDDEN");

    const allowed = await callRpc(store, "admin_set_media_budget", {
      p_monthly_budget_microusd: 4_000_000,
      p_video_microusd_per_minute: 2_000,
      p_audio_microusd_per_minute: 500,
      p_video_soft_limit_bps: 8_000,
      p_max_reserved_minutes_per_person: 240,
      p_reason: "Monthly operating ceiling update",
    }, ADMIN);
    expect(allowed.error).toBeNull();
    expect(allowed.data).toMatchObject({ monthly_budget_microusd: 4_000_000 });
    expect(store.rows("audit_log").some((row) => row.action === "media.budget_updated")).toBe(true);
  });
});
