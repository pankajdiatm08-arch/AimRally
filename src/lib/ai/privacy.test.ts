import { describe, expect, it } from "vitest";
import { looksPersonal, MAX_SCRUBBED_CHARS, normalizeForKey, scrubForProvider } from "./privacy";

/**
 * The scrub decides what may leave the system. Strip what is recognisably
 * personal, refuse what still looks it, keep everything else word for word.
 */

const ok = (input: string) => {
  const r = scrubForProvider(input);
  if (!r.ok) throw new Error(`expected the scrub to pass "${input}", it refused: ${r.detail}`);
  return r;
};
const refused = (input: string) => {
  const r = scrubForProvider(input);
  if (r.ok) throw new Error(`expected the scrub to refuse "${input}", it sent: ${r.text}`);
  return r;
};

describe("phones are stripped — in every script", () => {
  it.each([
    ["call me on 98765 43210", "call me on [phone]"],
    ["whatsapp +91 98765-43210 for notes", "whatsapp [phone] for notes"],
    // The run starts at the first digit, so a leading bracket stays; the number does not.
    ["number: (987) 654-3210", "number: ([phone]"],
    ["9876543210 pe call karo", "[phone] pe call karo"],
  ])("%s", (input, expected) => {
    const r = ok(input);
    expect(r.text).toBe(expected);
    expect(r.removed.phones).toBe(1);
  });

  it("Devanagari digits: मुझे ९८७६५४३२१० पर कॉल करें", () => {
    const r = ok("मुझे ९८७६५४३२१० पर कॉल करें");
    expect(r.text).toBe("मुझे [phone] पर कॉल करें");
    expect(r.text).not.toMatch(/\p{Nd}/u);
  });

  it("Devanagari digits split by a space, and Bengali digits", () => {
    expect(ok("नंबर ९८७६५ ४३२१० है").text).toBe("नंबर [phone] है");
    expect(ok("ফোন ৯৮৭৬৫৪৩২১০ করুন").text).toBe("ফোন [phone] করুন");
  });

  it("full-width digits are folded first", () => {
    expect(ok("call ９８７６５４３２１０").text).toBe("call [phone]");
  });

  it("a zero-width space hidden inside the number does not split it", () => {
    expect(ok("call 98765​43210 now").text).toBe("call [phone] now");
  });
});

describe("emails, handles and links are stripped", () => {
  it("an email address", () => {
    const r = ok("mail priya.sharma+prep@gmail.com for the notes");
    expect(r.text).toBe("mail [email] for the notes");
    expect(r.removed.emails).toBe(1);
  });

  it("an @handle and a Reddit u/name", () => {
    const r = ok("DM @priya_s or ping u/sql_learner_99 for the group");
    expect(r.text).toBe("DM [handle] or ping [handle] for the group");
    expect(r.removed.handles).toBe(2);
  });

  it("every link, not only those with a query string", () => {
    const r = ok("join https://chat.whatsapp.com/AbC123 or t.me/bpsc_prep_group or www.example.org/in/priya");
    expect(r.text).toBe("join [link] or [link] or [link]");
    expect(r.removed.links).toBe(3);
  });

  it("wa.me with a number is a link (and the number goes with it)", () => {
    const r = ok("message wa.me/919876543210");
    expect(r.text).toBe("message [link]");
    expect(r.text).not.toMatch(/\d/);
  });
});

describe("what still looks personal is refused, never sent", () => {
  it.each([
    ["pay to priya@okaxis", "a UPI id"],
    ["upi: rahul.k@ybl please", "a UPI id with a dot in the name"],
    ["write to priya.sharma1998 @gmail.com", "an address with a space before the @"],
    ["write to priya@ gmail.com", "an address with a space after the @"],
    ["write to priya @ gmail.com", "an address with spaces both sides"],
  ])("%s (%s)", (input) => {
    const r = refused(input);
    expect(r.reason).toBe("looks_personal");
  });

  it("a UPI id built from a phone number loses the number before anything is sent", () => {
    const r = scrubForProvider("gpay 9876543210@paytm for the fee");
    expect(JSON.stringify(r)).not.toMatch(/9876543210/);
  });

  it("a plain @handle after a word is still a handle, not an address", () => {
    expect(ok("DM me @priya_s for notes").text).toBe("DM me [handle] for notes");
  });

  it.each([
    "write to priya dot sharma at gmail dot com",
    "priya [at] gmail [dot] com",
    "mail priya (at) yahoo (dot) in",
  ])("an email spelled out in words: %s", (input) => {
    expect(refused(input).detail).toBe("an email address spelled out in words");
  });

  it.each([
    ["my roll number is 12345678", 8],
    ["roll no 123456789 batch b", 9],
    ["card 4111 1111 1111 1111", 16],
    ["अनुक्रमांक १२३४५६७८", 8],
  ])("a run of 8+ digits that is not a phone: %s", (input, n) => {
    expect(refused(input).detail).toBe(`a run of ${n} digits`);
  });

  it("a PAN and an IFSC", () => {
    expect(refused("my pan is ABCDE1234F").detail).toBe("a PAN");
    expect(refused("ifsc SBIN0001234 for the transfer").detail).toBe("an IFSC");
  });

  it("nothing left once contacts are removed is refused as empty", () => {
    expect(scrubForProvider("98765 43210 @priya https://x.example.org")).toMatchObject({ ok: false, reason: "empty" });
    expect(scrubForProvider("   ")).toMatchObject({ ok: false, reason: "empty" });
  });
});

describe("what is not personal is kept word for word", () => {
  it.each([
    "Looking for B.Tech/BCA placement prep in Hindi",
    "M.Sc/M.Tech entrance coaching",
    "B.Com/BBA students preparing for CA foundation",
    "M.Com/MBA finance interview practice",
    "B.Sc.IT/BCA final year projects",
  ])("a qualification with a slash is not a link: %s", (input) => {
    const r = ok(input);
    expect(r.text).toBe(input);
    expect(r.removed.links).toBe(0);
  });

  it("dates and year ranges are not personal", () => {
    expect(ok("exam on 12-10-2025, batch 2025-26").text).toBe("exam on 12-10-2025, batch 2025-26");
    expect(ok("from 2025.10.12").text).toBe("from 2025.10.12");
  });

  it("short numbers stay: a price, a rank, a year", () => {
    expect(ok("₹499 for 12 sessions, top 100 rank, 2026 batch").text).toBe("₹499 for 12 sessions, top 100 rank, 2026 batch");
  });

  it("Hindi, Hinglish and Tamil text passes untouched", () => {
    for (const s of ["BPSC mains ke liye answer writing group chahiye", "मुझे BPSC की तैयारी के लिए समूह चाहिए", "TNPSC குரூப் 4 பயிற்சி வேண்டும்"]) {
      expect(ok(s).text).toBe(s);
    }
  });

  it("ZWJ and ZWNJ inside words are kept", () => {
    const s = "क्‍ष और क्‌ष";
    expect(ok(s).text).toBe(s);
  });

  it("long text is cut at a word boundary and says so", () => {
    const r = ok("word ".repeat(2000));
    expect(r.truncated).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(MAX_SCRUBBED_CHARS);
    expect(r.text.endsWith("word")).toBe(true);
  });
});

describe("looksPersonal — for instructions we wrote", () => {
  it("passes plain instructions and catches contacts without stripping them", () => {
    expect(looksPersonal("Return JSON with concepts and terms.")).toBeNull();
    expect(looksPersonal("Email ops@example.com when unsure")).toBe("an email address");
    expect(looksPersonal("Call 98765 43210")).toBe("a phone-length number");
    expect(looksPersonal("Reference 12345678")).toBe("a run of 8 digits");
  });
});

describe("the cache key's view of a text", () => {
  it("ignores case, width and spacing", () => {
    expect(normalizeForKey("  SQL   Case\tInterviews ")).toBe("sql case interviews");
    expect(normalizeForKey("ＳＱＬ")).toBe("sql");
  });

  it("is deterministic, so the same input always scrubs to the same text", () => {
    const a = scrubForProvider("call 98765 43210 about B.Tech/BCA");
    const b = scrubForProvider("call 98765 43210 about B.Tech/BCA");
    expect(a).toEqual(b);
  });
});
