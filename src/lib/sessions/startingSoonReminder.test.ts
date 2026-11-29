import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 308. The "class starts in N minutes" reminder: sent once per person in the
 * last scheduler tick before the start, only while its flag is on, and with a
 * full link a phone can open.
 */

type Sent = { userId: string; eventType: string; payload: Record<string, unknown> };
const sent: Sent[] = [];
const flag = { on: false };

const NOW = new Date("2026-11-27T12:00:00.000Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

const sessions = [
  { id: "s-soon", title: "Polity revision", scheduledAt: at(9), mentorId: "tutor", meetsFloor: true },
  { id: "s-later", title: "History", scheduledAt: at(40), mentorId: "tutor", meetsFloor: true },
];

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  const data = {
    sessions: {
      listUpcoming: async () => sessions,
      participants: async () => [
        { userId: "learner-a", seatStatus: "confirmed", response: "accepted" },
        { userId: "learner-gone", seatStatus: "released", response: "accepted" },
      ],
      listStartedRecently: async () => [],
    },
    liveDelivery: { attendees: async () => [] },
    scheduling: { detectOutcomes: async () => ({ mentorNoShow: 0, notHeld: 0, ordersRefunded: 0 }) },
    waitlist: { expireOffers: async () => ({ expired: 0 }) },
  };
  return { ...actual, serviceStore: () => data, store: () => data };
});

vi.mock("@/lib/notifications/service", () => ({
  notify: async (m: Sent) => { sent.push(m); },
  notifyAll: async (ids: string[], build: (id: string) => Sent) => { for (const id of ids) sent.push(build(id)); },
}));

vi.mock("@/lib/config/flags", () => ({
  isPlatformFlagEnabled: async (key: string) => key === "enableClassStartingSoonReminder" && flag.on,
}));

vi.mock("./waitlistOffers", () => ({
  announceWaitlistOffers: async () => 0,
  announceWaitlistOffersQuietly: async () => undefined,
}));

vi.mock("@/lib/analytics/events", () => ({ track: async () => undefined }));

const { sweepSessions } = await import("./scheduling");
const { renderTemplate } = await import("@/lib/notifications/templates");

const soon = () => sent.filter((m) => m.eventType.endsWith("reminder_soon"));

beforeEach(() => { sent.length = 0; flag.on = false; });

describe("308 class starting soon reminder", () => {
  it("sends nothing while the flag is off", async () => {
    const r = await sweepSessions(NOW);
    expect(r.remindersSoon).toBe(0);
    expect(soon()).toEqual([]);
  });

  it("reaches the seated learner and the tutor of the class inside the window only", async () => {
    flag.on = true;
    const r = await sweepSessions(NOW);
    expect(soon().map((m) => `${m.eventType}:${m.userId}`).sort()).toEqual([
      "mentor_reminder_soon:tutor",
      "reminder_soon:learner-a",
    ]);
    expect(r.remindersSoon).toBe(2);
    for (const m of soon()) {
      expect(m.payload.minutesLeft).toBe(9);
      expect(m.payload.meetingLink).toBe("/sessions/s-soon/live");
    }
  });

  it("says the real minutes left and carries a full, openable link", () => {
    const m = renderTemplate("reminder_soon", { sessionTitle: "Polity revision", minutesLeft: 9, meetingLink: "/sessions/s-soon/live" });
    expect(m.subject).toBe("Your class starts in 9 minutes");
    expect(m.body).toMatch(/starts in 9 minutes\. Join: https?:\/\/[^ ]+\/sessions\/s-soon\/live$/);
  });

  it("the 1-hour reminder link is a full URL too, not a bare path", () => {
    const m = renderTemplate("reminder_1h", { sessionTitle: "X", meetingLink: "/sessions/s1/live" });
    expect(m.body).toMatch(/Join: https?:\/\/[^ ]+\/sessions\/s1\/live$/);
  });
});
