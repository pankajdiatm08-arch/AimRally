/**
 * 228 — the Promote panel, actually rendered.
 *
 * Everything else for 228 runs below React (SQL, mock RPCs, pure rules), and
 * none of it would notice a panel that throws on first render — the 065
 * failure shape, where the throw happens during server render and HTTP stays
 * 200. `renderToStaticMarkup` is the cheapest thing that executes it; the
 * probe (`npm run probe:promote-channels`) is the browser half.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PromotePanel from "./PromotePanel";
import PromoteVisitBeacon from "./PromoteVisitBeacon";
import type { BoardChannel, PromoteBoard } from "@/lib/promote/types";

const POOL = "82280000-0000-4000-8000-0000000000a1";
const HINDI = "92280000-0000-4000-8000-000000000001";
const ANY = "92280000-0000-4000-8000-000000000002";
const MINE = "92280000-0000-4000-8000-000000000003";

const place = (over: Partial<BoardChannel>): BoardChannel => ({
  id: HINDI,
  ref: `ch_${HINDI}`,
  name: "BPSC Hindi study group",
  kind: "telegram",
  url: "https://t.me/bpsc_hindi_group",
  verticalTags: ["bpsc"],
  languages: ["hi"],
  joinMode: "request",
  joinInstructions: "Send a join request to the moderators.",
  postingNotes: "One post a week.",
  postTemplates: { hi: "HINDI {{title}} {{price}} {{url}}", en: "ENGLISH {{title}} {{url}}" },
  sortWeight: 900,
  available: true,
  matched: true,
  languageMatch: "exact",
  status: null,
  discoveredAt: null,
  requestedAt: null,
  joinedAt: null,
  postedAt: null,
  declinedAt: null,
  visits: 0,
  joins: 0,
  ...over,
});

const BOARD: PromoteBoard = {
  campaign: { id: POOL, title: "BPSC prelims sprint", verticalKey: "bpsc", perLearnerPaise: 9900, status: "gathering_learners" },
  canManage: true,
  readOnly: false,
  role: "originator",
  language: "hi",
  languageSource: "chosen",
  allLanguages: false,
  channels: [
    place({}),
    place({
      id: ANY, ref: `ch_${ANY}`, name: "BPSC aspirants forum", kind: "forum", url: "https://forum.example.org/bpsc",
      languages: [], languageMatch: "any", status: "posted", requestedAt: "2026-10-01T10:00:00.000Z",
      postedAt: "2026-10-02T10:00:00.000Z", visits: 4, joins: 1, postTemplates: {},
    }),
  ],
  myChannels: [{
    id: MINE, ref: `my_${MINE}`, label: "My college group", url: "https://t.me/my_college_group", kind: "telegram",
    verticalTags: ["bpsc"], languages: [], createdAt: "2026-10-01T09:00:00.000Z",
    status: "requested", discoveredAt: null, requestedAt: "2026-10-01T09:30:00.000Z", joinedAt: null, postedAt: null, declinedAt: null,
    visits: 0, joins: 0,
  }],
  suggestions: [
    { id: "s1", name: "Patna toppers group", url: "https://t.me/patna_toppers", kind: "telegram", state: "pending", rejectedReason: null, createdAt: "2026-10-02T09:00:00.000Z" },
    { id: "s2", name: "Paid coaching page", url: "https://ads.example.org/", kind: "website", state: "rejected", rejectedReason: "Advertises paid coaching", createdAt: "2026-10-02T08:00:00.000Z" },
  ],
  totals: { visits: 4, joins: 1 },
};

const render = (board: PromoteBoard) => renderToStaticMarkup(<PromotePanel initial={board} trackLabel="BPSC" />);

describe("228 — the Promote panel renders", () => {
  it("shows each place with a safe Open link naming its hostname, and the four status buttons", () => {
    const html = render(BOARD);
    expect(html).toContain('data-testid="promote-panel"');
    expect(html).toContain("Promote this pool");
    expect(html).toContain("BPSC Hindi study group");
    expect(html).toMatch(/<a[^>]*href="https:\/\/t\.me\/bpsc_hindi_group"[^>]*target="_blank"[^>]*rel="noopener noreferrer nofollow"/);
    expect(html).toContain("Open t.me");
    for (const label of ["Requested", "Joined", "Posted", "Declined"]) expect(html).toContain(`>${label}</button>`);
    expect(html).toContain('aria-pressed="true"');
  });

  it("lists what was posted, the organiser's own channels, and their suggestions with their state", () => {
    const html = render(BOARD);
    expect(html).toMatch(/data-testid="promote-posted"[\s\S]*BPSC aspirants forum/);
    expect(html).toMatch(/data-testid="promote-my-channels"[\s\S]*My college group/);
    expect(html).toContain("Waiting for review");
    expect(html).toContain("Not listed");
    expect(html).toContain("Advertises paid coaching");
    expect(html).toContain("4 visits through your links");
  });

  it("the post preview is the pool-language version, filled in, before the browser origin is known", () => {
    const html = render(BOARD);
    expect(html).toContain(`HINDI BPSC prelims sprint ₹99 /campaigns/${POOL}?src=ch_${HINDI}`);
  });

  it("7 Oct: a place with posts in two languages offers the other one too, and shows its languages as chips", () => {
    const html = render(BOARD);
    // The Hindi pool's own post is "Copy post"; the place also keeps English.
    expect(html).toContain('data-testid="promote-copy-post-en"');
    expect(html).toContain("Copy English post");
    expect(html).not.toContain('data-testid="promote-copy-post-hi"');
    expect(html).toMatch(/<span lang="hi" class="chip text-xs">Hindi<\/span>/);
    // a place that keeps no posts of its own offers no extra buttons
    expect(html.match(/promote-copy-post-/g) ?? []).toHaveLength(1);
  });

  it("an empty list says so honestly and still offers the suggest form", () => {
    const html = render({ ...BOARD, channels: [], myChannels: [], suggestions: [], totals: { visits: 0, joins: 0 } });
    expect(html).toContain('data-testid="promote-empty"');
    expect(html).toContain("No public places for this pool are listed yet in Hindi");
    expect(html).toContain('data-testid="promote-suggest"');
  });

  it("G30: offers no import, scrape, auto-post, password or sign-in-elsewhere control", () => {
    const html = render(BOARD);
    const controls = [...html.matchAll(/<(button|a|label|summary)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[2]!.replace(/<[^>]+>/g, " "));
    expect(controls.length).toBeGreaterThan(10);
    for (const text of controls) {
      expect(text).not.toMatch(/import|scrape|auto[- ]?post|password|api key|access token|log ?in (to|with)|member list/i);
    }
    expect(html).not.toMatch(/type="password"|type="file"/);
  });

  it("speaks of a pool, never of a campaign (the link's own path aside)", () => {
    const text = render(BOARD).replace(/<[^>]+>/g, " ").replace(/\S*\/campaigns\/\S*/g, " ");
    expect(text).not.toMatch(/\bcampaigns?\b/i);
  });

  it("the beacon renders nothing at all", () => {
    expect(renderToStaticMarkup(<PromoteVisitBeacon campaignId={POOL} />)).toBe("");
  });
});
