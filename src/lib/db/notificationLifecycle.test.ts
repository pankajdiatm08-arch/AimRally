/**
 * 116 — a notification is deleted when it is read, not just marked, and
 * expires on its own if nobody ever opens it (independent of read state).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockQuery } from "./mock/query";
import { MockStore, type Row } from "./mock/store";
import { notificationsRepo } from "./repositories/notifications";
import type { Client } from "./repositories/support";

const ADMIN = "60000000-0000-4000-8000-000000000001";
const LEARNER = "60000000-0000-4000-8000-000000000002";

let store: MockStore;

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

function rpc(name: string, params: Record<string, unknown>, uid: string | null) {
  return callRpc(store, name, params, uid);
}

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString();
}

/**
 * A repo bound to this test's store. `rpc` is wired to the real mock
 * dispatcher rather than stubbed out, because `claim()` calls
 * `enforce_notification_cap` through it — stubbing it would hide whether the
 * cap runs on arrival at all.
 */
function repo() {
  return notificationsRepo(async () => ({
    from: (table: string) => new MockQuery(store, table),
    rpc: (name: string, params: Record<string, unknown>) => callRpc(store, name, params, null),
  }) as unknown as Client);
}

const ids = (rows: Row[]): number[] => rows.map((r) => Number(r.id)).sort((a, b) => a - b);
/** What the bell would show. */
const liveIds = (): number[] => ids(store.rows("notification_log").filter((r) => r.dismissed_at == null));
/** Every row still present — i.e. every surviving idempotency claim (118). */
const allIds = (): number[] => ids(store.rows("notification_log"));

beforeEach(() => {
  store = new MockStore();
  push("profiles", [
    { id: ADMIN, full_name: "Platform Admin", is_internal: true },
    { id: LEARNER, full_name: "Ravi Learner" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
  ]);
  push("admin_profiles", [{ user_id: ADMIN, scopes: ["platform"] }]);
  // The automatic lifecycle is behind a flag (118). A MockStore starts from
  // the seeded flag set, so this is belt-and-braces for the cases below that
  // depend on the sweep and the cap actually running.
  const flag = store.rows("feature_flags").find((f) => f.key === "enableNotificationRetention");
  if (flag) flag.enabled = true;
  else push("feature_flags", [{ key: "enableNotificationRetention", enabled: true }]);
});

/** Switch the automatic lifecycle off, as an operator would. */
function retentionOff(): void {
  const flag = store.rows("feature_flags").find((f) => f.key === "enableNotificationRetention");
  if (flag) flag.enabled = false;
}

describe("enableNotificationRetention", () => {
  it("stops the retention sweep when switched off — off means KEEP", async () => {
    push("notification_settings", [{ id: 1, retention_days: 5, max_per_user: 5, updated_by: null, updated_at: daysAgo(0) }]);
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(30) },
    ]);
    retentionOff();

    const result = await rpc("purge_old_notifications", {}, null);
    expect(result.error).toBeNull();
    expect(result.data).toBe(0);
    expect(allIds()).toEqual([1]);
  });

  it("stops the FIFO cap when switched off, without touching what is already there", async () => {
    push("notification_settings", [{ id: 1, retention_days: 90, max_per_user: 1, updated_by: null, updated_at: daysAgo(0) }]);
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(2) },
      { id: 2, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s2", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(1) },
    ]);
    retentionOff();

    await rpc("enforce_notification_cap", { p_user_id: LEARNER }, null);

    expect(liveIds()).toEqual([1, 2]);
  });

  it("still lets a recipient clear their own notification while off — that is their action, not a policy", async () => {
    retentionOff();
    const id = await repo().claim({
      userId: LEARNER, eventType: "campaign_expiring", entityId: "campaign-9",
      channel: "in_app", payload: {},
    });

    await repo().dismiss(LEARNER, Number(id));

    expect(liveIds()).toEqual([]);
    expect(allIds()).toEqual([Number(id)]);
  });

  /**
   * 125's rollout: the cap must resolve for the RECIPIENT (p_user_id), not
   * a raw `flag.enabled` read — a raw read is false whenever the rollout is
   * 'listed', which would wrongly skip the cap for a listed recipient too.
   */
  it("still enforces the cap for a recipient ON the list while the rollout is 'listed'", async () => {
    push("notification_settings", [{ id: 1, retention_days: 90, max_per_user: 1, updated_by: null, updated_at: daysAgo(0) }]);
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(2) },
      { id: 2, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s2", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(1) },
    ]);
    const flag = store.rows("feature_flags").find((f) => f.key === "enableNotificationRetention")!;
    flag.rollout = "listed";
    flag.enabled = false;
    push("feature_flag_user_overrides", [
      { flag_key: "enableNotificationRetention", user_id: LEARNER, enabled: true, reason: "pilot" },
    ]);

    await rpc("enforce_notification_cap", { p_user_id: LEARNER }, null);

    // max_per_user is 1: the older of the two (id 1) should be dismissed.
    expect(liveIds()).toEqual([2]);
  });

  it("skips the cap for a recipient NOT on the list while the rollout is 'listed'", async () => {
    push("notification_settings", [{ id: 1, retention_days: 90, max_per_user: 1, updated_by: null, updated_at: daysAgo(0) }]);
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(2) },
      { id: 2, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s2", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(1) },
    ]);
    const flag = store.rows("feature_flags").find((f) => f.key === "enableNotificationRetention")!;
    flag.rollout = "listed";
    flag.enabled = false;

    await rpc("enforce_notification_cap", { p_user_id: LEARNER }, null);

    expect(liveIds()).toEqual([1, 2]);
  });
});

describe("admin_set_notification_settings", () => {
  it("lets a platform admin change the retention window and the FIFO cap", async () => {
    const result = await rpc("admin_set_notification_settings", { p_retention_days: 10, p_max_per_user: 8, p_reason: "Pilot: keep a longer window" }, ADMIN);
    expect(result.error).toBeNull();
    const row = store.rows("notification_settings").find((r) => r.id === 1);
    expect(row?.retention_days).toBe(10);
    expect(row?.max_per_user).toBe(8);
  });

  it("refuses without platform scope", async () => {
    const result = await rpc("admin_set_notification_settings", { p_retention_days: 10, p_max_per_user: 5, p_reason: "Not an admin" }, LEARNER);
    expect(result.error?.message).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);
  });

  it("requires a reason", async () => {
    const result = await rpc("admin_set_notification_settings", { p_retention_days: 10, p_max_per_user: 5, p_reason: "" }, ADMIN);
    expect(result.error?.message).toContain("REASON_REQUIRED");
  });

  it("rejects an out-of-range retention window", async () => {
    const result = await rpc("admin_set_notification_settings", { p_retention_days: 500, p_max_per_user: 5, p_reason: "Too long" }, ADMIN);
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });

  it("rejects an out-of-range FIFO cap", async () => {
    const result = await rpc("admin_set_notification_settings", { p_retention_days: 10, p_max_per_user: 500, p_reason: "Too many" }, ADMIN);
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });
});

describe("purge_old_notifications", () => {
  it("deletes rows older than the retention window regardless of read state", async () => {
    push("notification_settings", [{ id: 1, retention_days: 5, updated_by: null, updated_at: daysAgo(0) }]);
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(10) },
      { id: 2, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s2", channel: "in_app", status: "sent", payload: {}, read_at: daysAgo(9), created_at: daysAgo(9) },
      { id: 3, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s3", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(1) },
    ]);

    const result = await rpc("purge_old_notifications", {}, null);
    expect(result.error).toBeNull();
    expect(result.data).toBe(2);
    const remaining = store.rows("notification_log").map((r) => r.id);
    expect(remaining).toEqual([3]);
  });

  it("uses the admin-configured retention window, not a hardcoded default", async () => {
    push("notification_settings", [{ id: 1, retention_days: 30, updated_by: null, updated_at: daysAgo(0) }]);
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(10) },
    ]);

    const result = await rpc("purge_old_notifications", {}, null);
    expect(result.data).toBe(0);
    expect(store.rows("notification_log")).toHaveLength(1);
  });
});

describe("enforce_notification_cap", () => {
  it("evicts the oldest notification once a new arrival exceeds the FIFO cap", async () => {
    push("notification_settings", [{ id: 1, retention_days: 90, max_per_user: 5, updated_by: null, updated_at: daysAgo(0) }]);
    push(
      "notification_log",
      Array.from({ length: 5 }, (_, i) => ({
        id: i + 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: `s${i + 1}`,
        channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(5 - i),
      }))
    );
    // A 6th arrival — the oldest of the five (id 1) should be evicted.
    push("notification_log", [
      { id: 6, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s6", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
    ]);

    const result = await rpc("enforce_notification_cap", { p_user_id: LEARNER }, null);
    expect(result.error).toBeNull();
    // The bell shows five: the oldest is pushed out...
    expect(liveIds()).toEqual([2, 3, 4, 5, 6]);
    // ...but every row survives as its idempotency claim (118), so the event
    // it belonged to cannot be re-sent by the next sweep tick.
    expect(allIds()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(store.rows("notification_log").find((r) => Number(r.id) === 1)?.dismissed_at).toBeTruthy();
  });

  it("does not let already-dismissed rows compete for a slot", async () => {
    // Captured, not recomputed: `daysAgo(3)` called twice differs by a
    // millisecond, which is a flaky assertion rather than a real one.
    const dismissedEarlier = daysAgo(3);
    push("notification_settings", [{ id: 1, retention_days: 90, max_per_user: 3, updated_by: null, updated_at: daysAgo(0) }]);
    push("notification_log", [
      // Two already cleared — they must neither count against the cap nor be
      // re-stamped with a new dismissal time.
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: dismissedEarlier, created_at: daysAgo(4) },
      { id: 2, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s2", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: daysAgo(2), created_at: daysAgo(3) },
      { id: 3, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s3", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(2) },
      { id: 4, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s4", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(1) },
      { id: 5, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s5", channel: "in_app", status: "sent", payload: {}, read_at: null, dismissed_at: null, created_at: daysAgo(0) },
    ]);

    await rpc("enforce_notification_cap", { p_user_id: LEARNER }, null);

    // Three live rows, cap of three: nothing to push out.
    expect(liveIds()).toEqual([3, 4, 5]);
    expect(store.rows("notification_log").find((r) => Number(r.id) === 1)?.dismissed_at).toBe(dismissedEarlier);
  });

  it("breaks a created_at tie by id, so a batch written in one transaction still evicts the OLDEST", async () => {
    // created_at defaults to now(), which is TRANSACTION time in Postgres —
    // rows written together share it exactly. Ordering by created_at alone
    // leaves eviction arbitrary there, and JS's stable sort would resolve the
    // same tie the other way (evicting the newest). Both drivers now tiebreak
    // on the monotonic id.
    const sameInstant = daysAgo(0);
    push("notification_settings", [{ id: 1, retention_days: 90, max_per_user: 3, updated_by: null, updated_at: sameInstant }]);
    push(
      "notification_log",
      Array.from({ length: 5 }, (_, i) => ({
        id: i + 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: `s${i + 1}`,
        channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: sameInstant,
      }))
    );

    await rpc("enforce_notification_cap", { p_user_id: LEARNER }, null);

    expect(liveIds()).toEqual([3, 4, 5]);
  });

  it("leaves another user's notifications untouched", async () => {
    push("notification_settings", [{ id: 1, retention_days: 90, max_per_user: 2, updated_by: null, updated_at: daysAgo(0) }]);
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(2) },
      { id: 2, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s2", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(1) },
      { id: 3, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s3", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
      { id: 4, user_id: ADMIN, event_type: "session_confirmed", entity_id: "s4", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(5) },
    ]);

    await rpc("enforce_notification_cap", { p_user_id: LEARNER }, null);
    expect(liveIds()).toEqual([2, 3, 4]);
  });
});

describe("dismissSessionReminders", () => {
  it("deletes only the joined session's reminder-shaped notifications", async () => {
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "reminder_24h", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
      { id: 2, user_id: LEARNER, event_type: "reminder_1h", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
      { id: 3, user_id: LEARNER, event_type: "waitlist_offer", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
      // Different event type, same session — not reminder-shaped, must survive.
      { id: 4, user_id: LEARNER, event_type: "topic_first_session", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
      // Reminder-shaped, but a different session — must survive.
      { id: 5, user_id: LEARNER, event_type: "reminder_24h", entity_id: "s2", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
      // Reminder-shaped, same session, but a different user — must survive.
      { id: 6, user_id: ADMIN, event_type: "reminder_24h", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
    ]);

    await repo().dismissSessionReminders(LEARNER, "s1");

    expect(liveIds()).toEqual([4, 5, 6]);
    // Cleared from the bell, kept as claims — otherwise the next reminder
    // sweep re-sends the very reminder joining just resolved (118).
    expect(allIds()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  /**
   * ⚠️  PINS CURRENT BEHAVIOUR, AND IT IS AN OPEN QUESTION — not an
   *     endorsement. The dismissal list also contains `session_confirmed` and
   *     `join_request_approved`, which are `transactional` in EVENT_CATEGORY:
   *     receipts a recipient cannot opt out of, and not "reminder-shaped" as
   *     116's own comment frames the rule. Deleting them on enrolment also
   *     destroys their `(user_id, event_type, entity_id)` dedupe claim, so the
   *     event becomes re-sendable. Nothing asserted either way before this, so
   *     the behaviour is written down here until the intent is settled.
   */
  it("ALSO deletes session_confirmed and join_request_approved — receipts, not reminders (open question)", async () => {
    push("notification_log", [
      { id: 1, user_id: LEARNER, event_type: "session_confirmed", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
      { id: 2, user_id: LEARNER, event_type: "join_request_approved", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
      // A transactional receipt NOT on the list, for contrast.
      { id: 3, user_id: LEARNER, event_type: "payment_due", entity_id: "s1", channel: "in_app", status: "sent", payload: {}, read_at: null, created_at: daysAgo(0) },
    ]);

    await repo().dismissSessionReminders(LEARNER, "s1");

    expect(liveIds()).toEqual([3]);
  });
});

/**
 * 118 — the reason dismissal is a flag and not a delete. `notification_log`
 * is also the idempotency ledger (008), and the campaign/reminder sweeps are
 * documented as safe to re-run BECAUSE of it.
 */
describe("a dismissed notification still holds its idempotency claim", () => {
  const claimOnce = () => repo().claim({
    userId: LEARNER, eventType: "campaign_expiring", entityId: "campaign-1",
    channel: "in_app", payload: {},
  });

  it("re-sends nothing after the recipient clears it — the sweep still dedupes", async () => {
    const first = await claimOnce();
    expect(first).not.toBeNull();

    await repo().dismiss(LEARNER, Number(first));

    // The next hourly sweep tick tries again for the same (user, event,
    // entity). Under 116 the row was gone, so this returned a fresh id and
    // the member got the same warning a second time — up to ~48 times across
    // EXPIRY_WARNING_HOURS if they kept clearing it.
    expect(await claimOnce()).toBeNull();
  });

  it("hides it from the bell, so the list and the unread count both drop", async () => {
    const id = await claimOnce();
    expect(await repo().list(LEARNER)).toHaveLength(1);

    await repo().dismiss(LEARNER, Number(id));

    const listed = await repo().list(LEARNER);
    expect(listed).toEqual([]);
    // The bell's badge counts unread rows in this list, so clearing an unread
    // notification takes the count down with it.
    expect(listed.filter((n) => n.readAt === null)).toHaveLength(0);
  });

  it("re-sends once the retention sweep has removed the row by age — deliberately", async () => {
    push("notification_settings", [{ id: 1, retention_days: 5, max_per_user: 5, updated_by: null, updated_at: daysAgo(0) }]);
    const id = await claimOnce();
    await repo().dismiss(LEARNER, Number(id));
    // Age it past the retention window.
    const row = store.rows("notification_log").find((r) => Number(r.id) === Number(id))!;
    row.created_at = daysAgo(10);

    expect((await rpc("purge_old_notifications", {}, null)).data).toBe(1);
    // A genuinely recurring event weeks later is worth knowing about; the
    // same event forty minutes after it was cleared is not.
    expect(await claimOnce()).not.toBeNull();
  });

  it("is idempotent — clearing twice keeps the FIRST dismissal time", async () => {
    const id = await claimOnce();
    await repo().dismiss(LEARNER, Number(id));
    const first = store.rows("notification_log").find((r) => Number(r.id) === Number(id))!.dismissed_at;

    // A double-click, or a second tab. The row is still there to be updated
    // now that this is a flag rather than a delete, so a naive re-stamp would
    // extend what the retention sweep measures against.
    await repo().dismiss(LEARNER, Number(id));

    expect(store.rows("notification_log").find((r) => Number(r.id) === Number(id))!.dismissed_at).toBe(first);
    expect(liveIds()).toEqual([]);
  });

  it("refuses to dismiss someone else's notification", async () => {
    const id = await claimOnce();
    await expect(repo().dismiss(ADMIN, Number(id))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(liveIds()).toEqual([Number(id)]);
  });
});
