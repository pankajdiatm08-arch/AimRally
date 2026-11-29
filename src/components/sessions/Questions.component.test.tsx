import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...props }, children),
}));

import Questions from "./Questions";

const sessionId = "20000000-0000-4000-8000-000000000001";

describe("Questions component", () => {
  it("shows a transparent, bounded pre-join question workflow to a prospective learner", () => {
    const html = renderToStaticMarkup(
      <Questions
        sessionId={sessionId}
        questions={[]}
        canAsk={false}
        canAskPreJoin
        signedIn
        isPartner={false}
        preJoinEnabled
        maxOpenPerLearner={2}
        anonymityAllowed
      />
    );
    expect(html).toContain("Ask before you join");
    expect(html).toContain("Up to 2 unanswered questions");
    expect(html).toContain("One per minute, five per day");
    expect(html).toContain("Links, contact details and promotional messages are refused");
    expect(html).toContain("Public if answered");
  });

  it("shows sign-in instead of a composer to an anonymous visitor", () => {
    const html = renderToStaticMarkup(
      <Questions
        sessionId={sessionId}
        questions={[]}
        canAsk={false}
        canAskPreJoin={false}
        signedIn={false}
        isPartner={false}
        preJoinEnabled
        maxOpenPerLearner={2}
        anonymityAllowed
      />
    );
    expect(html).toContain("Sign in to ask");
    expect(html).toContain(`/login?next=/sessions/${sessionId}`);
    expect(html).not.toContain("Post question");
  });

  it("renders answered pre-join questions without a prospect identity", () => {
    const html = renderToStaticMarkup(
      <Questions
        sessionId={sessionId}
        questions={[{
          id: "q1", body: "Will the class include practical troubleshooting?",
          anonymous: true, askerName: null, askerId: null, upvotes: 3,
          answer: "Yes, with a reusable checklist.", answeredAt: new Date().toISOString(),
          voted: false, kind: "pre_join", mine: false, canVote: false,
          moderationStatus: "visible", createdAt: new Date().toISOString(),
        }]}
        canAsk={false}
        canAskPreJoin={false}
        signedIn={false}
        isPartner={false}
        preJoinEnabled
        maxOpenPerLearner={2}
        anonymityAllowed
      />
    );
    expect(html).toContain("Asked before joining");
    expect(html).toContain("Yes, with a reusable checklist.");
    expect(html).not.toContain("Learner One");
  });

  /*
   * 201 — an admin can require that every asker is named, because anonymity
   * invites spam. Asserted in BOTH directions: a control that is absent
   * always is indistinguishable from one broken by a typo, which is the
   * same vacuity trap as `probe:flag-ui` exists for.
   */
  describe("enableAnonymousQuestions", () => {
    const composer = (anonymityAllowed: boolean) =>
      renderToStaticMarkup(
        <Questions
          sessionId={sessionId}
          questions={[]}
          canAsk
          canAskPreJoin={false}
          signedIn
          isPartner={false}
          preJoinEnabled
          maxOpenPerLearner={2}
          anonymityAllowed={anonymityAllowed}
        />
      );

    it("offers to ask without a name when anonymity is allowed", () => {
      const html = composer(true);
      expect(html).toContain("Ask without my name");
      // 9 Oct: plain words replaced "the projection removes your identity".
      expect(html).toContain("Others see your question but not your name.");
      expect(html).not.toContain("Your name will be shown");
    });

    it("removes the option and SAYS SO when an admin has switched it off", () => {
      const html = composer(false);
      expect(html).not.toContain("Ask without my name");
      expect(html).not.toContain('type="checkbox"');
      // Told before they type, not after they post.
      expect(html).toContain("Your name will be shown");
    });
  });
});
