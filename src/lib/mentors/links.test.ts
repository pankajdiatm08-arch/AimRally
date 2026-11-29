import { describe, expect, it } from "vitest";
import { MAX_PROFILE_LINKS, validateProfileLink } from "./links";

/**
 * The first table mirrors the Scenario Outline in S12.2 exactly, so the
 * spec and the test cannot drift apart. The rest cover the ways an
 * allowlist is normally defeated.
 */
describe("profile link allowlist — the spec's table", () => {
  const cases: [string, "accepted" | "rejected", string?][] = [
    ["https://www.linkedin.com/in/someone", "accepted"],
    ["https://youtube.com/@someone", "accepted"],
    ["https://github.com/someone", "accepted"],
    ["https://x.com/someone", "accepted"],
    ["https://bit.ly/xyz", "rejected", "SHORTENER_NOT_ALLOWED"],
    ["http://linkedin.com/in/someone", "rejected", "INSECURE_URL"],
    ["https://pay.example.com/someone", "rejected", "OFFPLATFORM_CONTACT_NOT_ALLOWED"],
    ["https://wa.me/919900000000", "rejected", "OFFPLATFORM_CONTACT_NOT_ALLOWED"],
  ];

  for (const [url, outcome, code] of cases) {
    it(`${outcome}: ${url}`, () => {
      const result = validateProfileLink(url);
      expect(result.ok).toBe(outcome === "accepted");
      if (!result.ok && code) expect(result.code).toBe(code);
    });
  }
});

describe("shorteners", () => {
  it("refuses a platform's OWN shortener — first-party still hides the destination", () => {
    const linkedin = validateProfileLink("https://lnkd.in/abc123");
    expect(linkedin.ok).toBe(false);
    if (!linkedin.ok) expect(linkedin.code).toBe("SHORTENER_NOT_ALLOWED");

    const youtube = validateProfileLink("https://youtu.be/dQw4w9WgXcQ");
    expect(youtube.ok).toBe(false);
    if (!youtube.ok) expect(youtube.code).toBe("SHORTENER_NOT_ALLOWED");
  });

  it("explains that the destination must be visible", () => {
    const r = validateProfileLink("https://tinyurl.com/abc");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message.toLowerCase()).toContain("hide");
  });
});

describe("off-platform payment and contact", () => {
  it("refuses known payment and tipping hosts", () => {
    for (const url of [
      "https://razorpay.com/pay/mentor",
      "https://buymeacoffee.com/someone",
      "https://paypal.me/someone",
      "https://topmate.io/someone",
    ]) {
      const r = validateProfileLink(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.code, url).toBe("OFFPLATFORM_CONTACT_NOT_ALLOWED");
    }
  });

  it("refuses messaging hosts", () => {
    for (const url of ["https://t.me/someone", "https://chat.whatsapp.com/xyz"]) {
      const r = validateProfileLink(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.code, url).toBe("OFFPLATFORM_CONTACT_NOT_ALLOWED");
    }
  });

  it("catches payment intent on an unknown domain via its hostname labels", () => {
    for (const url of [
      "https://pay.example.com/someone",
      "https://checkout.example.in/mentor",
      "https://upi.example.org/handle",
    ]) {
      const r = validateProfileLink(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.code, url).toBe("OFFPLATFORM_CONTACT_NOT_ALLOWED");
    }
  });

  it("states why: payment protection, refunds and dispute protection", () => {
    const r = validateProfileLink("https://wa.me/919900000000");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      // 284: not "escrow" — under the seller model the platform holds the
      // payment as the seller, which is not escrow.
      expect(r.message).toContain("payment protection");
      expect(r.message).not.toContain("escrow");
      expect(r.message).toContain("refunds");
    }
  });
});

describe("the ways an allowlist is normally defeated", () => {
  it("refuses a lookalike suffix — the classic allowlist bypass", () => {
    for (const url of [
      "https://linkedin.com.evil.tld/in/someone",
      "https://github.com.attacker.io/someone",
      "https://notlinkedin.com/in/someone",
    ]) {
      const r = validateProfileLink(url);
      expect(r.ok, url).toBe(false);
    }
  });

  it("refuses embedded credentials and explicit ports", () => {
    expect(validateProfileLink("https://user:pass@github.com/someone").ok).toBe(false);
    expect(validateProfileLink("https://github.com:8443/someone").ok).toBe(false);
  });

  it("refuses IP literals", () => {
    expect(validateProfileLink("https://203.0.113.10/someone").ok).toBe(false);
  });

  it("refuses non-http schemes outright", () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD4=",
      "upi://pay?pa=someone@bank",
    ]) {
      expect(validateProfileLink(url).ok, url).toBe(false);
    }
  });
});

describe("profile-shaped paths", () => {
  it("accepts real profile shapes", () => {
    for (const url of [
      "https://www.linkedin.com/in/ravi-kumar",
      "https://linkedin.com/company/mentorpool",
      "https://youtube.com/@ravi",
      "https://youtube.com/channel/UCabcdef",
      "https://github.com/ravi-kumar",
      "https://twitter.com/ravi",
    ]) {
      expect(validateProfileLink(url).ok, url).toBe(true);
    }
  });

  it("refuses content URLs on an allowlisted host", () => {
    for (const url of [
      "https://github.com/someone/repo/issues/1",
      "https://youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.linkedin.com/feed/update/12345",
    ]) {
      const r = validateProfileLink(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.code, url).toBe("INVALID_PROFILE_PATH");
    }
  });
});

describe("kaggle, credly and researchgate — same allowlist model as the original four", () => {
  it("accepts a kaggle profile and a kaggle dataset", () => {
    expect(validateProfileLink("https://www.kaggle.com/someone").ok).toBe(true);
    const dataset = validateProfileLink("https://kaggle.com/datasets/someone/gate-cse-questions");
    expect(dataset.ok).toBe(true);
    if (dataset.ok) expect(dataset.platform).toBe("kaggle");
  });

  it("accepts a credly badge and a credly user profile", () => {
    expect(validateProfileLink("https://credly.com/badges/abc123").ok).toBe(true);
    expect(validateProfileLink("https://www.credly.com/users/someone").ok).toBe(true);
  });

  it("accepts a researchgate profile and a publication", () => {
    expect(validateProfileLink("https://researchgate.net/profile/Someone-Name").ok).toBe(true);
    expect(validateProfileLink("https://www.researchgate.net/publication/123_a-thesis").ok).toBe(true);
  });

  it("still requires a profile-shaped path on these platforms", () => {
    const r = validateProfileLink("https://credly.com/organizations/some-org/badges");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("INVALID_PROFILE_PATH");
  });
});

describe("website — the generic tier for a personal site, thesis PDF or degree certificate host", () => {
  it("accepts an arbitrary https host that isn't a shortener, payment or messaging domain", () => {
    const r = validateProfileLink("https://my-portfolio.dev/thesis.pdf");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.platform).toBe("website");
  });

  it("keeps the query string, unlike a named platform, since a document link often needs one", () => {
    const r = validateProfileLink("https://drive.example.com/file/d/abc123/view?usp=sharing");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.url).toBe("https://drive.example.com/file/d/abc123/view?usp=sharing");
  });

  it("still refuses a shortener or payment host even though the allowlist no longer applies", () => {
    expect(validateProfileLink("https://bit.ly/thesis").ok).toBe(false);
    expect(validateProfileLink("https://razorpay.com/pay/someone").ok).toBe(false);
  });

  it("refuses a hostname that puts a known brand's name inside a label, rather than accepting it as a generic website", () => {
    for (const url of [
      "https://notlinkedin.com/in/someone",
      "https://github.com.evil.tld/someone",
      "https://mycredly.example.com/badge",
    ]) {
      const r = validateProfileLink(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.code, url).toBe("PLATFORM_NOT_ALLOWED");
    }
  });
});

describe("normalisation", () => {
  it("drops query and fragment so nothing is smuggled past review", () => {
    const r = validateProfileLink("https://github.com/someone?utm_source=x#frag");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.url).toBe("https://github.com/someone");
  });

  it("lowercases the hostname and strips a trailing slash", () => {
    const r = validateProfileLink("https://GitHub.com/Someone/");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.hostname).toBe("github.com");
      expect(r.url).toBe("https://github.com/Someone");
    }
  });

  it("maps twitter.com to the x platform", () => {
    const r = validateProfileLink("https://twitter.com/someone");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.platform).toBe("x");
  });

  it("reports the hostname so the UI can show the destination", () => {
    const r = validateProfileLink("https://www.linkedin.com/in/someone");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.hostname).toBe("www.linkedin.com");
  });
});

describe("limits", () => {
  it("caps at eight links — one per named platform plus a spare", () => {
    expect(MAX_PROFILE_LINKS).toBe(8);
  });

  it("refuses an absurdly long URL", () => {
    expect(validateProfileLink("https://github.com/" + "a".repeat(400)).ok).toBe(false);
  });

  it("refuses empty input", () => {
    expect(validateProfileLink("").ok).toBe(false);
    expect(validateProfileLink("   ").ok).toBe(false);
  });
});
