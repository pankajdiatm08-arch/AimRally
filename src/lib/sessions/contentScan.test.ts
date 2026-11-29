import { describe, it, expect } from "vitest";
import {
  scanForOffPlatformContact,
  scanFaqForOffPlatformContact,
  needsContentReview,
  describeFindings,
  contactRefusalMessage,
} from "./contentScan";

const kinds = (...fields: (string | null)[]) =>
  scanForOffPlatformContact(...fields).map((f) => f.kind);

const faqKinds = (...fields: (string | null)[]) =>
  scanFaqForOffPlatformContact(...fields).map((f) => f.kind);

/**
 * The false-positive tests matter more than the true-positive ones. This
 * flags for review rather than blocking precisely because a wrong refusal
 * costs a mentor their listing, and "Payment 101 for freelancers" is a real
 * class title.
 */
describe("off-platform contact scanning", () => {
  describe("catches the vectors the profile-link guard never saw", () => {
    it("finds a UPI handle in a session description", () => {
      const f = scanForOffPlatformContact("Advanced BPSC essays", "Pay to ravi@okaxis for the direct rate");
      expect(f.some((x) => x.kind === "upi_handle")).toBe(true);
    });

    it("finds an Indian mobile number, however it is spaced", () => {
      for (const n of ["9876543210", "98765 43210", "+91 98765-43210"]) {
        expect(scanForOffPlatformContact(`call ${n}`).some((x) => x.kind === "phone_number")).toBe(true);
      }
    });

    it("finds a payment service by name", () => {
      expect(scanForOffPlatformContact("send it on PhonePe").some((x) => x.kind === "payment_host")).toBe(true);
      expect(scanForOffPlatformContact("my Paytm is open").some((x) => x.kind === "payment_host")).toBe(true);
    });

    it("finds an invitation to move the conversation off-platform", () => {
      expect(scanForOffPlatformContact("DM me on WhatsApp").some((x) => x.kind === "messaging_handle")).toBe(true);
      expect(scanForOffPlatformContact("ping me on telegram").some((x) => x.kind === "messaging_handle")).toBe(true);
    });

    it("finds the solicitation itself, which is the thing that costs us money", () => {
      for (const phrase of [
        "you can pay me directly next time",
        "cheaper outside the platform",
        "cash only for repeat sessions",
        "avoid the commission",
        "contact me privately",
      ]) {
        expect(scanForOffPlatformContact(phrase).some((x) => x.kind === "solicitation")).toBe(true);
      }
    });

    it("scans title and description together, so splitting the phrase does not evade it", () => {
      expect(needsContentReview("Direct payment", "options for regulars: 9876543210")).toBe(true);
    });
  });

  describe("does not flag legitimate teaching content", () => {
    it("allows classes that are ABOUT payments", () => {
      for (const title of [
        "Payment gateways for Indian startups",
        "UPI architecture explained",
        "How Razorpay Route settles a marketplace split",
        "Building a WhatsApp Business integration",
        "How Telegram bots work",
      ]) {
        expect(scanForOffPlatformContact(title, null)).toEqual([]);
      }
    });

    it("distinguishes naming a messenger from instructing someone to use it", () => {
      // ⚠️  Regression. The first MESSAGING rule matched a bare \bwhatsapp\b
      //     and flagged the legitimate title above. Naming a product is not
      //     solicitation; telling someone to reach you on it is.
      expect(scanForOffPlatformContact("Building a WhatsApp Business integration")).toEqual([]);
      expect(scanForOffPlatformContact("WhatsApp me on 9876543210")
        .some((x) => x.kind === "messaging_handle")).toBe(true);
    });

    /**
     * ⚠️  ON THE DEFAULT SURFACE ONLY, AND THAT IS THE WHOLE POINT OF THE
     *     SPLIT. A mentor bio saying "I ran support@ for a fintech" and a
     *     session description about deliverability both legitimately carry
     *     an address, and both of those callers REFUSE on a finding. The
     *     FAQ block further down asserts the opposite for the FAQ.
     */
    it("allows ordinary email addresses outside the FAQ", () => {
      expect(scanForOffPlatformContact("questions to support@mentorpool.in")).toEqual([]);
      expect(scanForOffPlatformContact("email me at ravi.upsc@gmail.com")).toEqual([]);
    });

    it("allows numbers that are not phone numbers", () => {
      expect(scanForOffPlatformContact("covers 2024 and 2025 papers, 1200 questions")).toEqual([]);
    });

    it("returns nothing for empty or whitespace input", () => {
      expect(scanForOffPlatformContact(null, undefined, "   ")).toEqual([]);
      expect(needsContentReview()).toBe(false);
    });
  });

  describe("reporting", () => {
    it("deduplicates a handle repeated in both fields", () => {
      const f = scanForOffPlatformContact("ravi@okaxis", "again: ravi@okaxis");
      expect(f.filter((x) => x.kind === "upi_handle")).toHaveLength(1);
    });

    it("truncates the excerpt so the audit trail never holds the whole field", () => {
      const long = `pay me directly ${"x".repeat(200)}`;
      for (const f of scanForOffPlatformContact(long)) {
        expect(f.excerpt.length).toBeLessThanOrEqual(48);
      }
    });

    it("describes findings in one line an admin can triage from", () => {
      expect(describeFindings(scanForOffPlatformContact("pay me directly on 9876543210")))
        .toMatch(/Contains .* and .*\./);
      expect(describeFindings([])).toBe("");
    });

    it("is not stateful across calls — a shared /g regex would skip the second", () => {
      const input = "ravi@okaxis";
      expect(scanForOffPlatformContact(input)).toEqual(scanForOffPlatformContact(input));
    });
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SOCIAL HANDLES — the network the owner actually named
 * ═══════════════════════════════════════════════════════════════════════
 *  `MESSAGING` knew `wa.me/` and `t.me/` and nothing about Instagram, so
 *  "my insta is @ravi_upsc" was unopposed on every free-text surface.
 */
describe("social handles", () => {
  it("finds an Instagram identity, however it is offered", () => {
    for (const text of [
      "my insta is open",
      "insta id: ravikumar",
      "ig handle ravikumar",
      "instagram: ravi_upsc",
      "follow me on Instagram",
      "find us on ig",
      "https://instagram.com/ravi_upsc",
      "instagr.am/ravi",
    ]) {
      expect(kinds(text), text).toContain("social_handle");
    }
  });

  it("finds the other networks that are contact routes, not credentials", () => {
    for (const text of ["my snapchat", "add me on discord", "discord.gg/abcd", "facebook.com/ravi"]) {
      expect(kinds(text), text).toContain("social_handle");
    }
  });

  it("finds a handle-shaped @name with no context at all", () => {
    expect(kinds("ask anything, @ravi_upsc")).toContain("social_handle");
    expect(kinds("@bpsc2024wala")).toContain("social_handle");
  });

  it("finds a plain @name when something nearby says it is a handle", () => {
    expect(kinds("insta @ravikumar")).toContain("social_handle");
  });

  /*
   * ⚠️  THE FALSE-POSITIVE HALF, WHICH MATTERS MORE. The mentor bio route
   *     REFUSES on a finding rather than reviewing it, and "Senior engineer
   *     @Google" is an ordinary way to write a bio.
   */
  describe("does not flag social media as a subject", () => {
    it("allows naming a network", () => {
      for (const title of [
        "Marketing on Instagram for small brands",
        "How to find Instagram influencers",
        "Growing a Facebook page from zero",
        "Building a Discord community",
        "Paying an instalment in three parts",
      ]) {
        expect(scanForOffPlatformContact(title), title).toEqual([]);
      }
    });

    it("allows an @employer with no handle shape and no contact cue", () => {
      expect(scanForOffPlatformContact("Senior engineer @Google, ten years in backend")).toEqual([]);
    });

    it("still does not flag an email or a UPI handle as a social handle", () => {
      expect(kinds("questions to support@mentorpool.in")).not.toContain("social_handle");
      expect(kinds("ravi@okaxis")).not.toContain("social_handle");
    });
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EVASION — a number broken up, or spelled out
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  A SPACED-DIGIT RULE WITHOUT A CUE IS A FALSE-POSITIVE MACHINE.
 *      "Cutoffs were 95 92 88 85 80" is five two-digit groups, ten digits,
 *      starting with a 9 — the same shape as "98 76 54 32 10". The shape
 *      cannot tell them apart and nothing else in the sentence can either,
 *      so a non-canonical shape needs contact intent nearby. Canonical
 *      shapes (ten together, 5+5, 3-3-4) stand alone as they always did.
 */
describe("numbers a creator has tried to disguise", () => {
  it("reads a number broken into pairs when something says to call it", () => {
    for (const text of [
      "call me on 98 76 54 32 10",
      "whatsapp 98-76-54-32-10",
      "my mobile: 98 76 54 32 10",
      "reach me +91 98 76 54 32 10",
    ]) {
      expect(kinds(text), text).toContain("phone_number");
    }
  });

  it("reads a number spelled out in words, with no cue needed", () => {
    expect(kinds("nine eight seven six five four three two one zero"))
      .toContain("phone_number");
    expect(kinds("ring nine-eight-seven-six-five-four-three-two-one-zero"))
      .toContain("phone_number");
  });

  it("keeps every shape the original rule already caught", () => {
    for (const n of ["9876543210", "98765 43210", "+91 98765-43210", "987 654 3210"]) {
      expect(kinds(`call ${n}`), n).toContain("phone_number");
    }
    // Canonical shapes need no cue — this is the behaviour before the
    // evasion handling existed and it must not have narrowed.
    expect(kinds("options for regulars: 9876543210")).toContain("phone_number");
    expect(kinds("seats left, 98765 43210")).toContain("phone_number");
  });

  it("reports one finding per number, not one per spelling", () => {
    const f = scanForOffPlatformContact("call 9876543210", "or +91 98765 43210");
    expect(f.filter((x) => x.kind === "phone_number")).toHaveLength(1);
  });

  describe("does not flag ordinary numbers in teaching content", () => {
    it("allows lists of marks, cutoffs and years", () => {
      for (const text of [
        "cutoffs were 95 92 88 85 80 over the last five years",
        "we cover the 2024 paper and the 2025 paper",
        "₹1,299 per learner, 1200 practice questions",
        "syllabus units 6 7 8 9 10 11 12 are all included",
        "sections 1 2 3 4 5 6 7 8 9 10 of the prelims paper",
      ]) {
        expect(scanForOffPlatformContact(text), text).toEqual([]);
      }
    });

    it("allows a short count of things written as words", () => {
      expect(scanForOffPlatformContact("one two three, then four and five")).toEqual([]);
    });

    /*
     * ⚠️  THE CUE LIST CONTAINS "call", AND A CUE ON ITS OWN MUST DO
     *     NOTHING. It only decides whether a nearby digit run counts.
     */
    it("allows an idiom that happens to contain a cue word", () => {
      for (const text of [
        "we usually call it a day after ninety minutes",
        "the number of seats is fixed at twelve",
        "contact hours are listed in the syllabus",
      ]) {
        expect(scanForOffPlatformContact(text), text).toEqual([]);
      }
    });

    it("allows a run of digits that is not a mobile number", () => {
      expect(scanForOffPlatformContact("call the helpline 1800 123 4567")).toEqual([]);
      expect(scanForOffPlatformContact("GSTIN 27AAACR5055K1Z5 on the invoice")).toEqual([]);
    });
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT THIS DELIBERATELY DOES NOT CATCH, AND WHAT IT OVER-CATCHES
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  ASSERTED, NOT HIDDEN. Two callers now REFUSE on a finding rather
 *      than routing it to review, so every one of these trades costs
 *      somebody something. They are pinned here so that reversing one is
 *      a decision with a failing test attached, rather than a quiet edit
 *      to a regex — which is how `\bwhatsapp\b` came to refuse "Building
 *      a WhatsApp Business integration" in the first place.
 */
describe("known limits, held on purpose", () => {
  /*
   * The whole family of "make repeat business cheaper on platform than
   * off" is a pricing decision, not a scanning one — see the file header.
   * These are the narrower ones this ruleset owns.
   */
  it("GAP: an email address is allowed on the DEFAULT surface", () => {
    expect(scanForOffPlatformContact("email me at ravi.upsc@gmail.com")).toEqual([]);
    // Closed for the FAQ and left open here, on purpose. Legitimate bio and
    // description copy points at support addresses, and this module has no
    // way to know the platform's own domain at runtime — so refusing email
    // on a surface whose owner never asked for it would cost a partner
    // their listing for writing something ordinary. See the FAQ block below.
  });

  it("GAP: a bare @name with no handle shape and no cue is allowed", () => {
    expect(scanForOffPlatformContact("ask @ravi anything")).toEqual([]);
    // This is the exact price of NOT refusing "Senior engineer @Google".
    // Tighten one and the other moves with it.
  });

  it("GAP: only Indian mobile numbers are recognised", () => {
    // "call me" is still caught, by the messaging rule — but the NUMBER
    // is not. India-first, and a rule loose enough for every country's
    // format is a rule loose enough to refuse a list of marks.
    expect(kinds("reach out on +1 415 555 0123")).not.toContain("phone_number");
    expect(scanForOffPlatformContact("our partner in +1 415 555 0123 territory")).toEqual([]);
  });

  it("GAP: a number split in an unusual shape with no cue nearby is allowed", () => {
    expect(scanForOffPlatformContact("here it is: 9 87 654 3210")).toEqual([]);
    // Four groups of 1-2-3-4. Catching it means catching "units 6 7 8 9
    // 10 11 12" too, and that is ordinary syllabus copy.
  });

  it("OVER-REACH: a ten-digit reference number beginning 6-9 is refused", () => {
    expect(kinds("quote reference 9012345678 when you write in"))
      .toContain("phone_number");
    // True before this change too — the original regex had the same
    // property. Recorded because the consequence changed: on the FAQ it
    // is now a refusal rather than a review.
  });

  it("OVER-REACH: naming a payment app is refused even as a teaching subject", () => {
    expect(kinds("we compare Paytm and PhonePe settlement flows"))
      .toContain("payment_host");
    // Razorpay was removed from that list for exactly this reason (V17).
    // The consumer apps stayed, because "just send it on PhonePe" is the
    // sentence the rule exists for.
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE FAQ SURFACE — everything above, PLUS email addresses
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner named "phone number or contact number or insta id" and did
 *  not name email. An address is added here anyway, and only here: it
 *  routes a learner off the platform before they have joined, which is
 *  exactly the harm the instruction exists to prevent, and an FAQ is read
 *  by somebody with no order, no escrow and no dispute route.
 *
 *  ⚠️  THE HALF THAT MATTERS IS THE NEGATIVE HALF. This surface REFUSES,
 *      so a wrong match is a creator told their perfectly ordinary answer
 *      cannot be saved, with no way to guess why.
 */
describe("the FAQ surface adds email addresses", () => {
  it("finds a plain address", () => {
    expect(faqKinds("email me at ravi.upsc@gmail.com")).toContain("email_address");
    expect(faqKinds("write to ravi@gmail.com")).toContain("email_address");
  });

  it("finds an address with a +tag, dots and a multi-label domain", () => {
    expect(faqKinds("ravi+bpsc2024@gmail.com")).toContain("email_address");
    expect(faqKinds("r.k.singh@iitk.ac.in")).toContain("email_address");
    expect(faqKinds("Ravi.Upsc@GMAIL.COM")).toContain("email_address");
  });

  it("finds it in the question as well as the answer", () => {
    expect(faqKinds("Can I write to ravi@gmail.com about this?", "Yes, any time."))
      .toContain("email_address");
  });

  /*
   * ⚠️  EVERY BRANCH HERE NEEDS SOMETHING PROSE DOES NOT CONTAIN — a
   *     spelled "dot", a bracketed "at", or a consumer mail host. The
   *     obvious rule (`WORD at HOST . TLD`) refuses "read more at
   *     bpscwala.in", which is why it is not the rule.
   */
  it("finds an address spelled out to get past a scanner", () => {
    for (const text of [
      "ravi dot upsc at gmail dot com",
      "ravi(at)gmail(dot)com",
      "ravi [at] gmail [dot] com",
      "ravi[at]gmail.com",
      "ravi at gmail.com",
      "ravi at yahoo dot in",
    ]) {
      expect(faqKinds(text), text).toContain("email_address");
    }
  });

  it("still catches everything the default surface catches", () => {
    expect(faqKinds("call me on 9876543210")).toContain("phone_number");
    expect(faqKinds("my insta is @ravi_upsc")).toContain("social_handle");
    expect(faqKinds("pay to ravi@okaxis")).toContain("upi_handle");
  });

  it("reports a UPI handle as a UPI handle, not as an email", () => {
    // `ravi@okaxis` has no dot in its domain, which is the whole reason
    // the email rule requires one. One thing, one name, one sentence.
    expect(faqKinds("pay to ravi@okaxis")).not.toContain("email_address");
  });

  it("names it in the sentence a creator is shown", () => {
    const findings = scanFaqForOffPlatformContact("Write to ravi.upsc@gmail.com if you need anything.");
    expect(describeFindings(findings)).toContain("an email address");
    expect(contactRefusalMessage(findings)).toContain("an email address");
    expect(contactRefusalMessage(findings)).not.toContain("ravi.upsc@gmail.com");
  });

  describe("does not refuse ordinary FAQ answers", () => {
    it("allows marks, times, years and prices", () => {
      for (const text of [
        "the cutoff was 85.5 marks last year",
        "sessions run 7 to 9 pm",
        "BPSC 2024 results are out and we work through both papers",
        "we cover 1200 practice questions across 12 weeks",
        "the fee is per learner and the pool splits it",
      ]) {
        expect(scanFaqForOffPlatformContact(text), text).toEqual([]);
      }
    });

    /*
     * ⚠️  REGRESSION, AND IT SHAPED THE RULE. The first draft let the real
     *     dot carry whitespace and had `me` in the consumer-host list, so
     *     "Look at me. In the second half…" parsed as local="Look",
     *     at, host="me", dot=". ", tld="in" — a refusal on an entirely
     *     ordinary sentence. Both halves of the fix are pinned here.
     */
    it("allows a sentence whose full stop is followed by a short word", () => {
      for (const text of [
        "Look at me. In the second half we do mock papers.",
        "Start at home. Come with two years of papers.",
        "Aim at ninety. Org charts are not on the syllabus.",
      ]) {
        expect(scanFaqForOffPlatformContact(text), text).toEqual([]);
      }
    });

    it("allows 'at' followed by an ordinary noun", () => {
      for (const text of [
        "I teach at Delhi University and have done for six years",
        "we meet at 7 and finish at 9",
        "read more at bpscwala.in for the full syllabus",
        "questions are answered in the class thread, not at all hours",
      ]) {
        expect(scanFaqForOffPlatformContact(text), text).toEqual([]);
      }
    });

    it("leaves the other surfaces exactly as they were", () => {
      for (const text of [
        "email me at ravi.upsc@gmail.com",
        "questions to support@mentorpool.in",
        "ravi dot upsc at gmail dot com",
        "ravi(at)gmail(dot)com",
      ]) {
        expect(scanForOffPlatformContact(text), text).toEqual([]);
      }
    });
  });
});

describe("the refusal sentence", () => {
  it("names what was found and what to do instead", () => {
    const msg = contactRefusalMessage(scanForOffPlatformContact("call me on 9876543210"));
    expect(msg).toContain("a phone number");
    expect(msg).toContain("not been saved");
    expect(msg).toMatch(/say it in words instead/);
  });

  /** The author knows what they typed; a log and a screenshot do not need it. */
  it("never quotes the number back", () => {
    expect(contactRefusalMessage(scanForOffPlatformContact("call me on 9876543210")))
      .not.toContain("9876543210");
  });

  it("is still a whole sentence when there is nothing to name", () => {
    expect(contactRefusalMessage([])).toContain("contains contact details");
  });
});
