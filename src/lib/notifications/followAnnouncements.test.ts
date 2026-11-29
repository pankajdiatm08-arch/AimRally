import { describe, expect, it } from "vitest";
import { renderTemplate } from "./templates";
import { notificationHref } from "./href";
import { EVENT_TONE, TONE_LABEL } from "./tone";
import { EVENT_CATEGORY } from "./types";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FOLLOWING SOMEBODY MEANS HEARING WHAT THEY MAKE
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  `mentor_published` announced a new SESSION and nothing else, so a
 *  learner who followed a partner heard nothing when that partner opened a
 *  learning pool or published an article — the two other things a partner
 *  publishes. Requested by the product owner in exactly those terms.
 *
 *  A campaign and an article are genuinely different objects: a pool
 *  carries money, a floor and an expiry and needs a partner to accept it;
 *  an article carries none of those. The copy has to reflect that, or a
 *  follower taps through to a page expecting the wrong thing.
 */

const MENTOR = { mentorName: "Anita Qualifier" };

describe("a followed partner opening a learning pool", () => {
  const payload = { ...MENTOR, campaignTitle: "LIC AAO reasoning intensive", verticalLabel: "Bank PO" };

  it("names the person and the pool", () => {
    const m = renderTemplate("mentor_published_campaign", payload);
    expect(m.subject).toContain("Anita Qualifier");
    expect(m.body).toContain("LIC AAO reasoning intensive");
  });

  it("calls it a POOL, not a class", () => {
    /*
     * The distinction is not pedantic. A pool has no seat to buy yet — it
     * runs once enough people join — so "a new class" would send the
     * follower looking for a checkout that does not exist.
     */
    const m = renderTemplate("mentor_published_campaign", payload);
    expect(m.subject.toLowerCase()).toContain("pool");
    expect(m.subject.toLowerCase()).not.toContain("class");
  });

  it("says what joining actually does", () => {
    const m = renderTemplate("mentor_published_campaign", payload);
    expect(m.body).toMatch(/enough people join|closer/i);
  });

  it("links to the pool, where the join control is", () => {
    expect(notificationHref("mentor_published_campaign", "c-1")).toBe("/campaigns/c-1");
  });
});

describe("a followed partner publishing an article", () => {
  const payload = { ...MENTOR, noteTitle: "Why Group D steno carries more reasoning" };

  it("names the person and the article", () => {
    const m = renderTemplate("mentor_published_note", payload);
    expect(m.subject).toContain("Anita Qualifier");
    expect(m.body).toContain("Why Group D steno carries more reasoning");
  });

  it("promises nothing to pay and nothing to join", () => {
    /*
     * An article is the quietest thing in the product: no money, no seat,
     * no deadline. Copy that implied otherwise would make the calmest
     * notification read like a sales prompt.
     */
    const m = renderTemplate("mentor_published_note", payload);
    expect(m.body).toMatch(/nothing to pay/i);
    expect(m.body).not.toMatch(/₹|pay now|seat/i);
  });

  it("links to the article", () => {
    expect(notificationHref("mentor_published_note", "n-1")).toBe("/notes/n-1");
  });
});

describe("all three follow announcements behave as one family", () => {
  const FOLLOW_EVENTS = [
    "mentor_published",
    "mentor_published_campaign",
    "mentor_published_note",
  ] as const;

  it("none of them reads as DONE", () => {
    /*
     * ⚠️  `mentor_published` WAS `positive`, WHICH RENDERS THE WORD "Done".
     *
     *     "DONE · Anita has published a new class" is the same defect as
     *     the confirmed-seat notice that said Done while asking for
     *     ₹1,299: nothing of the READER's is finished. They asked to hear
     *     from somebody and they are hearing from them.
     */
    for (const event of FOLLOW_EVENTS) {
      expect(TONE_LABEL[EVENT_TONE[event]], event).toBe("Update");
    }
  });

  it("every one is OPTIONAL, so unfollowing and opting out both work", () => {
    /*
     * `feed`, not `transactional`. The preferences page can silence these,
     * which is the whole difference between a follow and a receipt — and
     * the transactional notices are visibly locked for the same reason.
     */
    for (const event of FOLLOW_EVENTS) {
      expect(EVENT_CATEGORY[event], event).toBe("feed");
    }
  });

  it("every one says why it arrived and how to stop it", () => {
    // An unsolicited-looking message with no visible way out is what turns
    // a follow into spam.
    const payloads = {
      mentor_published: { ...MENTOR, sessionTitle: "A class" },
      mentor_published_campaign: { ...MENTOR, campaignTitle: "A pool" },
      mentor_published_note: { ...MENTOR, noteTitle: "An article" },
    };
    for (const event of FOLLOW_EVENTS) {
      const m = renderTemplate(event, payloads[event]);
      expect(m.body, event).toMatch(/because you follow them/i);
      expect(m.body, event).toMatch(/stop any time/i);
    }
  });

  it("falls back to a person-shaped phrase when the name is missing", () => {
    // Never "undefined published something", and never a bare id.
    for (const event of FOLLOW_EVENTS) {
      const m = renderTemplate(event, {});
      expect(m.subject, event).not.toMatch(/undefined|null/);
      expect(m.body, event).not.toMatch(/undefined|null/);
    }
  });
});
