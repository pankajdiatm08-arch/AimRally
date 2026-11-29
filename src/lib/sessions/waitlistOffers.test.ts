import { beforeEach, describe, expect, it, vi } from "vitest";
import { callRpc } from "@/lib/db/mock/rpc";
import { MockQuery } from "@/lib/db/mock/query";
import { MockStore, type Row } from "@/lib/db/mock/store";
import { configRepo } from "@/lib/db/repositories/config";
import { identityRepo } from "@/lib/db/repositories/identity";
import { notificationsRepo } from "@/lib/db/repositories/notifications";
import { schedulingRepo } from "@/lib/db/repositories/scheduling";
import { sessionsRepo } from "@/lib/db/repositories/sessions";
import { waitlistRepo } from "@/lib/db/repositories/waitlist";
import type { Client } from "@/lib/db/repositories/support";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  271 — THE FIRST IN LINE IS TOLD, ON EVERY PATH THAT OFFERS A SEAT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  waitlist.feature:28 failed because nothing sent `waitlist_offer`:
 *  `respondToChange` offered the seat and dropped the result, and the sweep
 *  passed lapsed offers down in SQL where no TypeScript could see them.
 *
 *  These drive the REAL `respondToChange`, `sweepSessions`, `cancelSession`
 *  and `notify()` over the mock driver's real RPCs, and assert on the
 *  notification_log row `notify()` writes. The cucumber scenario asserts the
 *  database half on real Postgres (the outbox names the first in line); this
 *  is the half it cannot reach.
 */

const PARTNER = "71000000-0000-4000-8000-000000000001";
const SEATED_A = "71000000-0000-4000-8000-000000000002";
const SEATED_B = "71000000-0000-4000-8000-000000000003";
const FIRST = "71000000-0000-4000-8000-000000000004";
const SECOND = "71000000-0000-4000-8000-000000000005";
const OUTSIDER = "71000000-0000-4000-8000-000000000006";
const CLASS = "71000000-0000-4000-8000-0000000000c1";

let store: MockStore;
const as: { uid: string | null } = { uid: null };

function client(uid: () => string | null) {
  return async () => ({
    from: (table: string) => new MockQuery(store, table),
    rpc: (name: string, params: Record<string, unknown>) => callRpc(store, name, params, uid()),
  }) as unknown as Client;
}

function fakeStore(uid: () => string | null) {
  const c = client(uid);
  return {
    driver: "mock" as const,
    config: configRepo(c),
    identity: identityRepo(c),
    notifications: notificationsRepo(c),
    scheduling: schedulingRepo(c),
    sessions: sessionsRepo(c),
    waitlist: waitlistRepo(c),
  };
}

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    store: () => fakeStore(() => as.uid),
    serviceStore: () => fakeStore(() => null),
  };
});

vi.mock("@/lib/analytics/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/analytics/events")>();
  return { ...actual, track: async () => undefined };
});

const { respondToChange, cancelSession } = await import("./scheduling");
const { announceWaitlistOffers } = await import("./waitlistOffers");

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

const offers = () => store.rows("notification_log").filter((n) => n.event_type === "waitlist_offer");
const entry = (who: string) =>
  store.rows("session_waitlist").find((w) => w.session_id === CLASS && w.user_id === who);

beforeEach(() => {
  store = new MockStore();
  as.uid = null;
  push("profiles", [PARTNER, SEATED_A, SEATED_B, FIRST, SECOND, OUTSIDER].map((id) => ({
    id, full_name: `271 ${id.slice(-1)}`, email: `p${id.slice(-1)}@example.test`,
  })));
  push("role_memberships", [
    { user_id: PARTNER, role: "mentor", status: "active" },
    ...[SEATED_A, SEATED_B, FIRST, SECOND, OUTSIDER].map((user_id) => ({ user_id, role: "learner", status: "active" })),
  ]);
  push("sessions", [{
    id: CLASS, mentor_id: PARTNER, title: "271 full class", vertical_key: "bpsc", price_paise: 0,
    mode: "video", language: "en", scheduled_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    duration_minutes: 60, timezone: "Asia/Kolkata", floor_learners: 1, capacity: 2, status: "scheduled",
    visibility: "public",
  }]);
  push("session_participants", [SEATED_A, SEATED_B].map((user_id) => ({
    session_id: CLASS, user_id, seat_status: "confirmed", attended: false, response: "pending",
  })));
  push("session_waitlist", [FIRST, SECOND].map((user_id, i) => ({
    id: `71000000-0000-4000-8000-0000000000a${i + 1}`, session_id: CLASS, user_id,
    status: "waiting", position: i + 1, offered_at: null, offer_expires_at: null,
  })));
});

describe("271 — a released seat is offered, held and announced", () => {
  it("a withdrawal tells the first in line, once, and nobody else", async () => {
    as.uid = SEATED_A;
    await respondToChange({ sessionId: CLASS, userId: SEATED_A, response: "withdrawn" });

    expect(entry(FIRST)?.status).toBe("offered");
    expect(entry(SECOND)?.status).toBe("waiting");
    const sent = offers();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.user_id).toBe(FIRST);
    expect(String(sent[0]!.entity_id)).toMatch(new RegExp(`^${CLASS}:\\d+$`));

    // Again — a retried request, a second tick: deduped by notification_log.
    expect(await announceWaitlistOffers(CLASS)).toBe(0);
    expect(offers()).toHaveLength(1);
  });

  it("the held seat is not shown to an outsider, and is shown to its holder", async () => {
    as.uid = SEATED_A;
    await respondToChange({ sessionId: CLASS, userId: SEATED_A, response: "withdrawn" });
    const left = async (uid: string | null) =>
      ((await callRpc(store, "session_seat_counts", { p_session_ids: [CLASS] }, uid)).data as { seats_left: number }[])[0]!.seats_left;
    expect(await left(OUTSIDER)).toBe(0);
    expect(await left(FIRST)).toBe(1);
  });

  it("an offer passed down by the sweep is announced to the next person", async () => {
    as.uid = SEATED_A;
    await respondToChange({ sessionId: CLASS, userId: SEATED_A, response: "withdrawn" });
    // Twelve hours pass unclaimed.
    const first = entry(FIRST)!;
    first.offered_at = new Date(Date.now() - 13 * 3_600_000).toISOString();
    first.offer_expires_at = new Date(Date.now() - 3_600_000).toISOString();
    await callRpc(store, "expire_waitlist_offers", {}, null);
    expect(entry(SECOND)?.status).toBe("offered");

    expect(await announceWaitlistOffers()).toBe(1);
    expect(offers().map((n) => n.user_id).sort()).toEqual([FIRST, SECOND].sort());
  });

  it("only the platform reads the outbox, and the release alone made the offer", async () => {
    // The RPC on its own, no TypeScript after it: the release hands the seat on.
    await callRpc(store, "respond_to_schedule_change", { p_session_id: CLASS, p_response: "withdrawn" }, SEATED_A);
    expect(entry(FIRST)?.status).toBe("offered");
    expect((await callRpc(store, "waitlist_offer_notices", { p_session_id: CLASS }, OUTSIDER)).data).toEqual([]);
    expect(((await callRpc(store, "waitlist_offer_notices", { p_session_id: CLASS }, null)).data as unknown[]).length).toBe(1);
  });

  it("cancelling the class closes its waitlist, and a stranger cannot close it", async () => {
    expect((await callRpc(store, "close_waitlist_for_session", { p_session_id: CLASS }, OUTSIDER)).error?.message)
      .toContain("FORBIDDEN");
    expect(entry(FIRST)?.status).toBe("waiting");

    as.uid = PARTNER;
    await cancelSession({ sessionId: CLASS, reason: "The partner is unwell", actorId: PARTNER });
    expect(entry(FIRST)?.status).toBe("closed");
    expect(entry(SECOND)?.status).toBe("closed");
  });
});
