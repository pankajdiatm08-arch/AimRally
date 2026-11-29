import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  accountIdentityKey,
  contactRouteStrength,
  daysSince,
  detectInterests,
  explicitIntent,
  keepOnlyAccountedContacts,
  signalKey,
  sourceConfidence,
  strongIdentifier,
} from "./normalise";
import type { ContactPoint } from "./types";

describe("signal and account keys", () => {
  it("are stable, so re-reading the same page inserts nothing", () => {
    expect(signalKey("youtube", "abc")).toBe(signalKey("youtube", "abc"));
    expect(accountIdentityKey("reddit", "rahul")).toBe(accountIdentityKey("reddit", "rahul"));
  });

  it("are namespaced by platform, so two platforms never collide", () => {
    expect(signalKey("youtube", "abc")).not.toBe(signalKey("reddit", "abc"));
    expect(accountIdentityKey("youtube", "rahul")).not.toBe(
      accountIdentityKey("reddit", "rahul")
    );
  });

  it("normalise case and whitespace on the account, because platforms do not", () => {
    expect(accountIdentityKey("reddit", " Rahul ")).toBe(accountIdentityKey("reddit", "rahul"));
  });
});

describe("strongIdentifier — the only thing allowed to merge two people", () => {
  it("lowercases and trims an email", () => {
    expect(strongIdentifier("email", "  Anand@Example.ORG ")).toBe("email:anand@example.org");
  });

  it("reduces a phone number to its last ten digits, whatever the formatting", () => {
    const expected = "phone:9000000001";
    expect(strongIdentifier("phone", "+91 90000 00001")).toBe(expected);
    expect(strongIdentifier("phone", "09000000001")).toBe(expected);
    expect(strongIdentifier("phone", "(+91)-9000-000-001")).toBe(expected);
    expect(strongIdentifier("whatsapp", "919000000001")).toBe(expected);
  });

  it("refuses anything under ten digits rather than guessing", () => {
    expect(strongIdentifier("phone", "12345")).toBeNull();
    expect(strongIdentifier("phone", "")).toBeNull();
  });

  /**
   * ⚠️  THE LOAD-BEARING NEGATIVE CASE.
   *
   *     A profile URL identifies an ACCOUNT, and a website can be shared
   *     by a whole company. If either produced a dedupe key, two
   *     colleagues at the same firm would be merged into one person —
   *     and under DPDP, conflating two people's records is a worse
   *     failure than holding two records for one person.
   */
  it("never treats a profile URL or a website as a person", () => {
    expect(strongIdentifier("profile", "https://www.reddit.com/user/rahul/")).toBeNull();
    expect(strongIdentifier("website", "https://acme.example.org")).toBeNull();
    expect(strongIdentifier("telegram", "https://t.me/rahul")).toBeNull();
  });
});

describe("the TypeScript dedupe rule matches the one in migration 215", () => {
  /**
   * ⚠️  TWO COPIES OF A RULE DRIFT. This reads the migration and asserts
   *     the SQL still contains the two normalisations this file
   *     implements. It is a coarse check — it cannot execute plpgsql —
   *     but it fails loudly if somebody changes the last-ten-digits rule
   *     on one side only, which is the specific drift that would start
   *     merging strangers.
   */
  const sql = readFileSync(
    join(process.cwd(), "supabase", "migrations", "215_leadops_consented_leads_and_the_growth_scope.sql"),
    "utf8"
  );

  it("normalises email by lowercasing, on both sides", () => {
    expect(sql).toContain("'email:' || lower(btrim(p_value))");
  });

  it("uses the last ten digits for a phone, on both sides", () => {
    expect(sql).toContain("right(regexp_replace(p_value, '[^0-9]', '', 'g'), 10)");
    expect(sql).toContain(">= 10");
  });

  it("returns null for every other kind, on both sides", () => {
    // The `else null end` arm of leadops_dedupe_key.
    expect(sql).toMatch(/else\s+null\s+end/);
  });
});

describe("keepOnlyAccountedContacts", () => {
  it("drops a route with no stated basis rather than defaulting one", () => {
    const kept = keepOnlyAccountedContacts([
      { kind: "email", value: "a@example.org", consentBasis: "they_told_us" },
      { kind: "phone", value: "+919000000001" },
    ]);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.kind).toBe("email");
  });

  it("drops an empty value", () => {
    expect(
      keepOnlyAccountedContacts([
        { kind: "email", value: "   ", consentBasis: "they_told_us" },
      ])
    ).toHaveLength(0);
  });

  it("deduplicates the same route arriving twice in one payload", () => {
    const kept = keepOnlyAccountedContacts([
      { kind: "email", value: "A@example.org", consentBasis: "they_told_us" },
      { kind: "email", value: "a@example.org", consentBasis: "public_profile" },
    ]);
    expect(kept).toHaveLength(1);
  });

  it("copes with undefined and an empty list", () => {
    expect(keepOnlyAccountedContacts(undefined)).toEqual([]);
    expect(keepOnlyAccountedContacts([])).toEqual([]);
  });
});

describe("detectInterests", () => {
  it("finds the India-first exam tracks this product is built around", () => {
    const out = detectInterests("Preparing for BPSC prelims, need a study plan");
    expect(out[0]?.domain).toBe("government-exams");
    expect(out[0]?.evidence).toContain("bpsc");
  });

  it("never reports certainty", () => {
    const out = detectInterests(
      "upsc bpsc ssc bank po railway exam government exam prelims mains"
    );
    expect(out[0]!.confidence).toBeLessThan(1);
    expect(out[0]!.confidence).toBeLessThanOrEqual(0.95);
  });

  it("returns nothing for text about nothing we teach", () => {
    expect(detectInterests("nice video, thanks")).toEqual([]);
  });

  it("orders by confidence, strongest first", () => {
    const out = detectInterests("jee neet cbse, and a bit of resume help");
    expect(out.length).toBeGreaterThan(1);
    expect(out[0]!.confidence).toBeGreaterThanOrEqual(out[1]!.confidence);
  });
});

describe("explicitIntent counts supply as well as demand", () => {
  it("scores a request for teaching as fully explicit", () => {
    expect(explicitIntent("Looking for a mentor for BPSC")).toBe(1);
  });

  it("scores an OFFER to teach the same", () => {
    // A marketplace that only scored demand would miss half its supply.
    expect(explicitIntent("I can teach BPSC on weekends")).toBe(1);
    expect(explicitIntent("We are hiring a coach")).toBe(1);
  });

  it("scores a vaguer learning question lower, not zero", () => {
    expect(explicitIntent("How do I learn this?")).toBe(0.6);
  });

  it("scores unrelated chatter at the floor", () => {
    expect(explicitIntent("great video")).toBe(0.2);
  });

  it("returns zero for no text at all", () => {
    expect(explicitIntent("   ")).toBe(0);
  });
});

describe("contactRouteStrength", () => {
  const route = (consentBasis: ContactPoint["consentBasis"], kind: ContactPoint["kind"] = "email"): ContactPoint =>
    ({ kind, value: "x@example.org", consentBasis });

  it("is highest when they gave it to us directly", () => {
    expect(contactRouteStrength([route("they_told_us")])).toBe(1);
    expect(contactRouteStrength([route("they_messaged_us")])).toBe(1);
  });

  it("is lower for an authorised export than for a direct gift", () => {
    expect(contactRouteStrength([route("authorised_export")])).toBeLessThan(1);
  });

  it("is lower again for a public profile only", () => {
    expect(
      contactRouteStrength([route("public_profile", "profile")])
    ).toBeLessThan(contactRouteStrength([route("authorised_export")]));
  });

  it("is near zero with no usable route at all", () => {
    expect(contactRouteStrength([])).toBeLessThan(0.2);
  });
});

describe("sourceConfidence", () => {
  it("trusts an authorised export and an OAuth integration more than a public read", () => {
    expect(sourceConfidence("authorized_export")).toBeGreaterThan(sourceConfidence("public_api"));
    expect(sourceConfidence("oauth")).toBeGreaterThan(sourceConfidence("public_api"));
  });
});

describe("daysSince", () => {
  it("is zero for now and never negative for a future date", () => {
    const now = Date.parse("2026-09-30T00:00:00.000Z");
    expect(daysSince("2026-09-30T00:00:00.000Z", now)).toBe(0);
    expect(daysSince("2026-10-30T00:00:00.000Z", now)).toBe(0);
  });

  it("is infinite for an unparseable date, so it scores as no evidence", () => {
    expect(daysSince("not a date")).toBe(Number.POSITIVE_INFINITY);
  });
});
