import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareForBoard, isListed, languageMatchOf, matchesPool, type MatchableChannel } from "./matching";
import {
  DEFAULT_POST_TEMPLATE,
  fillTemplate,
  pickTemplate,
  placeholdersIn,
  priceForPost,
  unknownPlaceholders,
} from "./templates";
import {
  CHANNEL_REF_PATTERN,
  channelRef,
  channelUrlProblem,
  hostnameOf,
  isHttpsUrl,
  parseChannelRef,
  trackedPoolUrl,
} from "./urls";
import {
  addMyChannelSchema,
  adminChannelSchema,
  adminReviewSchema,
  setStatusSchema,
  suggestChannelSchema,
} from "./schemas";
import { JOIN_MODES, PROGRESS_STATUSES, PROMOTE_LIMITS, PROMOTION_KINDS } from "./vocabulary";
import { isOrganizerOf } from "./organizer";
import { URL_CASES } from "./urlCases";

/**
 * 228 — the pure rules behind Promote: which places a pool is shown, which
 * post is copied, which addresses are accepted. The SQL twins of these are
 * exercised against real Postgres in `src/lib/db/pglite/promoteChannels.test.ts`.
 */

const listed = (over: Partial<MatchableChannel> = {}): MatchableChannel => ({
  verticalTags: ["bpsc"],
  languages: [],
  isActive: true,
  approvedAt: "2026-10-01T00:00:00.000Z",
  rejectedAt: null,
  ...over,
});

describe("228 matching — track AND language", () => {
  it("lists only what is active, approved and not rejected", () => {
    expect(isListed(listed())).toBe(true);
    expect(isListed(listed({ isActive: false }))).toBe(false);
    expect(isListed(listed({ approvedAt: null }))).toBe(false);
    expect(isListed(listed({ approvedAt: null, rejectedAt: "2026-10-02T00:00:00.000Z" }))).toBe(false);
  });

  it("classifies a place's languages against the pool's language", () => {
    expect(languageMatchOf(["hi", "en"], "hi")).toBe("exact");
    expect(languageMatchOf([], "hi")).toBe("any");
    expect(languageMatchOf(["en"], "hi")).toBe("other");
  });

  it("B7: a Hindi BPSC pool sees a Hindi BPSC place and an any-language BPSC place", () => {
    const pool = { verticalKey: "bpsc", language: "hi" };
    expect(matchesPool(listed({ languages: ["hi"] }), pool)).toBe(true);
    expect(matchesPool(listed({ languages: [] }), pool)).toBe(true);
  });

  it("B8 / D22: an English-only place is hidden from a Hindi pool unless all languages are asked for", () => {
    const pool = { verticalKey: "bpsc", language: "hi" };
    const englishOnly = listed({ languages: ["en"] });
    expect(matchesPool(englishOnly, pool)).toBe(false);
    expect(matchesPool(englishOnly, pool, { allLanguages: true })).toBe(true);
  });

  it("D20: a place in two languages is shown to a pool in either", () => {
    const both = listed({ languages: ["en", "hi"] });
    expect(matchesPool(both, { verticalKey: "bpsc", language: "hi" })).toBe(true);
    expect(matchesPool(both, { verticalKey: "bpsc", language: "en" })).toBe(true);
    expect(matchesPool(both, { verticalKey: "bpsc", language: "bn" })).toBe(false);
  });

  it("B10: a place for another track is never shown, not even with all languages", () => {
    const cuet = listed({ verticalTags: ["cuet"] });
    expect(matchesPool(cuet, { verticalKey: "bpsc", language: "en" })).toBe(false);
    expect(matchesPool(cuet, { verticalKey: "bpsc", language: "en" }, { allLanguages: true })).toBe(false);
  });

  it("A2 / A4: an inactive, pending or rejected place is never shown, whatever else matches", () => {
    const pool = { verticalKey: "bpsc", language: "en" };
    for (const channel of [
      listed({ isActive: false }),
      listed({ approvedAt: null }),
      listed({ approvedAt: null, rejectedAt: "2026-10-02T00:00:00.000Z" }),
    ]) {
      expect(matchesPool(channel, pool, { allLanguages: true })).toBe(false);
    }
  });

  it("orders the pool's own language first, then any-language, then weight, name and id", () => {
    const rows = [
      { id: "4", name: "Zeta", languages: ["en"], sortWeight: 900 },
      { id: "3", name: "Beta", languages: [], sortWeight: 100 },
      { id: "2", name: "alpha", languages: ["hi"], sortWeight: 100 },
      { id: "1", name: "Alpha", languages: ["hi"], sortWeight: 100 },
      { id: "5", name: "Gamma", languages: ["hi"], sortWeight: 500 },
    ];
    const ordered = [...rows].sort((a, b) => compareForBoard(a, b, "hi")).map((r) => r.id);
    expect(ordered).toEqual(["5", "1", "2", "3", "4"]);
  });
});

describe("228 templates — the post an organiser copies", () => {
  const values = { title: "BPSC prelims sprint", url: "https://example.org/campaigns/x?src=ch_1", price: "₹99" };

  it("finds every placeholder once, and flags the ones that will never be filled", () => {
    expect(placeholdersIn("{{title}} {{ url }} {{title}} {{Price}}")).toEqual(["title", "url", "price"]);
    expect(unknownPlaceholders("{{title}} {{date}} {{url}}")).toEqual(["date"]);
  });

  it("C16 / D21: copies the version in the pool's language", () => {
    const templates = { en: "Join {{title}} {{url}}", hi: "HINDI {{title}} {{url}}" };
    expect(pickTemplate(templates, "hi")).toMatchObject({ language: "hi", source: "exact" });
    expect(pickTemplate(templates, "en")).toMatchObject({ language: "en", source: "exact" });
  });

  it("falls back to English, then to any version, then to the default", () => {
    expect(pickTemplate({ en: "E {{url}}", hi: "H {{url}}" }, "bn")).toMatchObject({ language: "en", source: "english" });
    expect(pickTemplate({ ta: "T {{url}}", hi: "H {{url}}" }, "bn")).toMatchObject({ language: "hi", source: "other" });
    expect(pickTemplate({ hi: "   " }, "hi")).toMatchObject({ language: null, source: "default", text: DEFAULT_POST_TEMPLATE });
    expect(pickTemplate({}, "hi").source).toBe("default");
  });

  it("fills title, url and price — every occurrence, spacing tolerated — and leaves unknown tokens", () => {
    const out = fillTemplate("{{title}} at {{ price }}. {{url}} again {{url}} {{date}}", values);
    expect(out).toBe(`BPSC prelims sprint at ₹99. ${values.url} again ${values.url} {{date}}`);
  });

  it("the default post carries the link, the price and the title", () => {
    const out = fillTemplate(DEFAULT_POST_TEMPLATE, values);
    expect(out).toContain(values.url);
    expect(out).toContain("₹99");
    expect(out.startsWith(values.title)).toBe(true);
  });

  it("prices from integer paise", () => {
    expect(priceForPost(0)).toBe("Free");
    expect(priceForPost(9900)).toBe("₹99");
    expect(priceForPost(129950)).toBe("₹1,299.5");
  });
});

describe("228 addresses", () => {
  // One table, two engines: `promoteChannels.test.ts` runs the same cases
  // through `public.promote_url_ok` in Postgres.
  it.each(URL_CASES.map(([url, expected]) => [url, expected] as [string, boolean]))("isHttpsUrl(%j) is %s", (url, expected) => {
    expect(isHttpsUrl(url)).toBe(expected);
  });

  it("A6: names the problem with a non-https address, a shortener and a broken one", () => {
    expect(channelUrlProblem("http://example.org/x")?.code).toBe("INSECURE_URL");
    expect(channelUrlProblem("https://bit.ly/abc")?.code).toBe("SHORTENER_NOT_ALLOWED");
    expect(channelUrlProblem("https://nope")?.code).toBe("MALFORMED_URL");
    expect(channelUrlProblem("  https://t.me/group  ")).toBeNull();
  });

  it("shows the real hostname, never throws", () => {
    expect(hostnameOf("https://www.Reddit.com/r/bpsc")).toBe("www.reddit.com");
    expect(hostnameOf("not a url")).toBe("not a url");
  });

  it("C15: the copied link carries ?src= with the place reference", () => {
    const id = "6f1c2d3e-4a5b-4c6d-8e7f-0123456789ab";
    const ref = channelRef("ch", id);
    expect(ref).toBe(`ch_${id}`);
    expect(trackedPoolUrl("https://app.example.org/", "camp-1", ref)).toBe(
      `https://app.example.org/campaigns/camp-1?src=ch_${id}`,
    );
    expect(parseChannelRef(` CH_${id.toUpperCase()} `)).toBe(ref);
    expect(parseChannelRef("ch_not-a-uuid")).toBeNull();
    expect(parseChannelRef(42)).toBeNull();
    expect(CHANNEL_REF_PATTERN.test(`my_${id}`)).toBe(true);
  });
});

describe("228 boundary schemas", () => {
  it("refuses an http address for an organiser's own channel", () => {
    const parsed = addMyChannelSchema.safeParse({ label: "My group", url: "http://t.me/x", kind: "telegram" });
    expect(parsed.success).toBe(false);
  });

  it("requires a track for a suggestion, and defaults the join mode", () => {
    expect(suggestChannelSchema.safeParse({ name: "Group", kind: "forum", url: "https://f.example.org/x", verticalTags: [] }).success).toBe(false);
    const ok = suggestChannelSchema.safeParse({ name: "Group", kind: "forum", url: "https://f.example.org/x", verticalTags: ["bpsc", "bpsc"] });
    expect(ok.success && ok.data.joinMode).toBe("open");
    expect(ok.success && ok.data.verticalTags).toEqual(["bpsc"]);
  });

  it("refuses a post version with an unknown placeholder or without {{url}}", () => {
    const base = { name: "Place", kind: "forum", url: "https://f.example.org/x", verticalTags: ["bpsc"] };
    expect(adminChannelSchema.safeParse({ ...base, postTemplates: { en: "{{title}} {{date}} {{url}}" } }).success).toBe(false);
    expect(adminChannelSchema.safeParse({ ...base, postTemplates: { en: "{{title}} only" } }).success).toBe(false);
    expect(adminChannelSchema.safeParse({ ...base, postTemplates: { xx: "{{url}}" } }).success).toBe(false);
    const ok = adminChannelSchema.safeParse({ ...base, postTemplates: { hi: "{{title}} {{url}}" }, joinInstructions: "  " });
    expect(ok.success && ok.data.joinInstructions).toBeNull();
  });

  it("a rejection needs a reason; an approval does not", () => {
    expect(adminReviewSchema.safeParse({ decision: "reject" }).success).toBe(false);
    expect(adminReviewSchema.safeParse({ decision: "reject", reason: "Private group" }).success).toBe(true);
    expect(adminReviewSchema.safeParse({ decision: "approve" }).success).toBe(true);
  });

  it("normalises a status reference to lower case and refuses anything else", () => {
    const id = "6f1c2d3e-4a5b-4c6d-8e7f-0123456789ab";
    const parsed = setStatusSchema.safeParse({ channelRef: `MY_${id.toUpperCase()}`, status: "posted" });
    expect(parsed.success && parsed.data.channelRef).toBe(`my_${id}`);
    expect(setStatusSchema.safeParse({ channelRef: `ch_${id}`, status: "auto_posted" }).success).toBe(false);
  });
});

describe("228 organiser rule", () => {
  it("is the originator, or the partner only once they have accepted", () => {
    const pool = { originatorId: "o", mentorId: "m", status: "open_to_mentors" };
    expect(isOrganizerOf(pool, "o")).toBe(true);
    expect(isOrganizerOf(pool, "m")).toBe(false);
    expect(isOrganizerOf({ ...pool, status: "mentor_accepted" }, "m")).toBe(true);
    expect(isOrganizerOf(pool, "x")).toBe(false);
    expect(isOrganizerOf(pool, null)).toBe(false);
  });
});

/**
 * The vocabularies and limits exist twice — here and as CHECK constraints
 * and literals in migration 228. Read the migration and hold them together.
 */
describe("228 vocabulary agrees with the migration", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase", "migrations", "228_promote_a_pool_in_public_places.sql"),
    "utf8",
  );
  const quoted = (list: readonly string[]) => list.map((v) => `'${v}'`).join(",");

  it("every kind, join mode and status the TypeScript knows is the list Postgres checks", () => {
    const compact = sql.replace(/\s+/g, "");
    expect(compact).toContain(`kindin(${quoted(PROMOTION_KINDS)})`);
    expect(compact).toContain(`join_modein(${quoted(JOIN_MODES)})`);
    expect(compact).toContain(`statusin(${quoted(PROGRESS_STATUSES)})`);
  });

  it("the limits are the same numbers", () => {
    expect(sql).toContain(`v_count >= ${PROMOTE_LIMITS.maxMyChannels}`);
    expect(sql).toContain(`v_recent >= ${PROMOTE_LIMITS.suggestionsPerDay}`);
    expect(sql).toContain(`interval '${PROMOTE_LIMITS.visitDedupeMinutes} minutes'`);
    expect(sql).toContain(`v_recent >= ${PROMOTE_LIMITS.anonymousVisitsPerHour}`);
    expect(sql).toContain(`interval '${PROMOTE_LIMITS.attributionWindowDays} days'`);
    expect(sql).toContain(`length(p_url) between 1 and ${PROMOTE_LIMITS.urlMax}`);
  });

  it("the flag ships off the documented way", () => {
    expect(sql).toMatch(/'enablePromoteChannels',[\s\S]*?'none', false, false, false/);
  });
});
