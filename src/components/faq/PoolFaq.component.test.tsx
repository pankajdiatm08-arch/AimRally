/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE FAQ SECTION, ACTUALLY RENDERED
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  WHY THIS FILE EXISTS AT ALL. Everything else covering 214 runs
 *      below React: SQL probes, mock RPCs, pure rule functions. None of
 *      them would notice a component that throws on first render — which
 *      is exactly how migration 065's defect reached production and stayed
 *      invisible, because the throw happened during server render and HTTP
 *      stayed 200 the whole time.
 *
 *      `renderToStaticMarkup` is the cheapest thing that executes the
 *      component. It is weaker than a browser journey and it is not
 *      nothing.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PoolFaq from "./PoolFaq";
import type { FaqForParent } from "@/lib/db/types";

const BASE: FaqForParent = {
  found: true,
  parent: "campaign",
  enabled: true,
  authorRole: null,
  canManage: false,
  locked: false,
  facts: {
    free: false,
    pricePaise: 29900,
    scheduledAt: "2026-11-04T13:30:00.000Z",
    timezone: "Asia/Kolkata",
    durationMinutes: 90,
    mode: "video",
    partnerName: "Asha Verma",
    verifiedTitle: "BPSC 2024 Mains Qualifier",
    refundTier: "standard",
    refundFarHours: 168,
    refundNearHours: 48,
    refundBpsFar: 10000,
    refundBpsMid: 5000,
    refundBpsNear: 0,
    refundBpsNoShow: 0,
    nonDeliveryBps: 10000,
    certificatesEnabled: false,
  },
  entries: [],
};

const render = (faq: Partial<FaqForParent>) =>
  renderToStaticMarkup(
    <PoolFaq endpoint="/api/campaigns/x/faq" initial={{ ...BASE, ...faq }} />,
  );

describe("what a visitor sees", () => {
  it("renders the generated entries with no creator entries at all", () => {
    const html = render({});
    expect(html).toContain("Can I get my money back?");
    expect(html).toContain("Who is teaching this?");
    expect(html).toContain("BPSC 2024 Mains Qualifier");
  });

  /** The whole reason the generated entries are not editable. */
  it("states the full non-delivery refund", () => {
    expect(render({})).toContain("every rupee back");
  });

  /**
   * ⚠️  UNCONDITIONAL. No flag, no prop, no creator control. 214 routes
   *     outcome-guarantee language to review rather than blocking it
   *     BECAUSE this sentence is what carries the position.
   */
  it("carries the disclaimer on every rendering", () => {
    for (const variant of [{}, { entries: [] }, { canManage: true }, { locked: true }]) {
      expect(render(variant)).toContain(
        "guarantee selection, rank, employment or earnings",
      );
    }
  });

  it("renders nothing when the flag is off", () => {
    expect(render({ enabled: false })).toBe("");
  });

  it("renders nothing for a parent that does not exist", () => {
    expect(render({ found: false })).toBe("");
  });

  /** No "nothing here yet" placeholder on a page somebody decides to pay from. */
  it("shows no empty-state copy when the creator has written nothing", () => {
    const html = render({});
    expect(html).not.toContain("No questions yet");
    expect(html).not.toContain("Nothing here yet");
  });

  it("offers no editing control to somebody who is not a creator", () => {
    const html = render({ entries: [entry()] });
    expect(html).not.toContain("Add a question");
    expect(html).not.toContain(">Remove<");
  });
});

function entry(over: Partial<FaqForParent["entries"][number]> = {}) {
  return {
    id: "e1",
    question: "How much prior knowledge do I need?",
    answer: "None at all. We start from the syllabus.",
    authorRole: "originator" as const,
    sortOrder: 10,
    reviewStatus: "published" as const,
    reviewReason: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    mine: false,
    ...over,
  };
}

describe("attribution and review state", () => {
  it("names the organiser and the partner differently", () => {
    expect(render({ entries: [entry()] })).toContain("Added by the pool organiser");
    expect(render({ entries: [entry({ id: "e2", authorRole: "partner" })] }))
      .toContain("Answered by the Learning Partner");
  });

  it("marks an entry under review, with the reason, for its creator", () => {
    const html = render({
      canManage: true,
      entries: [entry({ reviewStatus: "pending_review", reviewReason: "Contains a phone number." })],
    });
    expect(html).toContain("Being checked");
    expect(html).toContain("Contains a phone number.");
  });
});

describe("the creator's own view", () => {
  it("offers the add control and states how many of the fifteen are used", () => {
    const html = render({ canManage: true, entries: [entry()] });
    expect(html).toContain("Add a question");
    expect(html).toContain("1 of 15 used");
  });

  it("disables the add control at fifteen and says why", () => {
    const entries = Array.from({ length: 15 }, (_, i) =>
      entry({ id: `e${i}`, question: `Question number ${i} here` }),
    );
    const html = render({ canManage: true, entries });
    expect(html).toContain("15 of 15 used");
    expect(html).toContain("Remove one to add another");
    expect(html).toMatch(/Add a question[\s\S]{0,40}$|disabled=""/);
  });

  /**
   * ⚠️  DISABLED AND EXPLAINED, NOT HIDDEN. A creator who cannot find the
   *     edit button concludes the product is broken; one who is told why
   *     reads it as a rule — and the message has to say that ADDING is
   *     still possible, or they stop entirely.
   */
  it("explains the payment lock rather than removing the controls", () => {
    /*
     * ⚠️  `mine: true`, AND THAT IS NOT A FORMALITY. Migration 221 made the
     *     Edit and Remove controls render only for an entry the viewer
     *     WROTE (`entry.mine`) — the label beside it is built from the
     *     frozen `author_role`, so editing the other party's answer rewrote
     *     a sentence still credited to them. This test used the default
     *     fixture (`mine: false`), so after 221 it asserted on controls that
     *     were correctly no longer there. The component was right and the
     *     test was stale; the fixture now says whose entry it is.
     */
    const html = render({ canManage: true, locked: true, entries: [entry({ mine: true })] });
    expect(html).toContain("Somebody has paid having read these");
    expect(html).toContain("still add a new question");
    expect(html).toContain("Locked: somebody has paid having read this answer.");
    expect(html).toContain("Edit");
  });

  /**
   * 221's other half, which had no coverage at all: a creator looking at the
   * OTHER party's entry is TOLD why there is no Edit button, rather than being
   * handed a control that can only fail — or shown a list where some rows have
   * one and some do not, which reads as a bug.
   */
  it("says why somebody else's entry cannot be edited, instead of offering a control that fails", () => {
    const theirs = render({ canManage: true, entries: [entry({ mine: false })] });
    expect(theirs).toContain("Only whoever wrote this can change it");
    // `aria-label="Remove the question: …"` exists only on EntryControls.
    expect(theirs).not.toContain("Remove the question:");

    const mine = render({ canManage: true, entries: [entry({ mine: true })] });
    expect(mine).toContain("Remove the question:");
    expect(mine).not.toContain("Only whoever wrote this can change it");
  });
});
