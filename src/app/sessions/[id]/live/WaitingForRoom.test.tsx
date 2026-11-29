import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...props }, children),
}));

import WaitingForRoom, { formatLastChecked } from "./WaitingForRoom";

const sessionId = "20000000-0000-4000-8000-000000000001";
const scheduledAt = "2026-10-01T09:30:00.000Z";

/** First paint only — effects do not run under `renderToStaticMarkup`. */
function render(questionCount?: number) {
  return renderToStaticMarkup(
    <WaitingForRoom
      sessionId={sessionId}
      scheduledAt={scheduledAt}
      timezone="Asia/Kolkata"
      questionCount={questionCount}
    />
  );
}

describe("formatLastChecked", () => {
  it("reads as 'just now' only while it genuinely is", () => {
    expect(formatLastChecked(0)).toBe("just now");
    expect(formatLastChecked(4_999)).toBe("just now");
    expect(formatLastChecked(5_000)).toBe("5s ago");
  });

  it("counts seconds up to a minute, then minutes", () => {
    expect(formatLastChecked(8_000)).toBe("8s ago");
    expect(formatLastChecked(59_999)).toBe("59s ago");
    expect(formatLastChecked(60_000)).toBe("1m ago");
    expect(formatLastChecked(150_000)).toBe("2m ago");
  });

  it("never reports a negative age from a clock that jumped", () => {
    expect(formatLastChecked(-10_000)).toBe("just now");
  });
});

describe("WaitingForRoom", () => {
  it("keeps the honest claim: the partner has not opened it, we are watching", () => {
    const html = render();
    // `scripts/probe-live-room.mjs` asserts on this exact substring to prove
    // an opened room stopped saying it. Rewording it here without updating
    // the probe would make that check vacuous rather than failing.
    expect(html).toContain("has not opened th");
    expect(html).toContain("nothing is wrong");
    // Never claims the room is opening — only that we are looking.
    expect(html).not.toMatch(/opening now|room is opening|starting the room/i);
  });

  it("says it has not checked yet before the first poll lands", () => {
    // The alternative — "Checked just now" on a page whose first fetch has
    // not returned — is the one dishonest state this line could have.
    const html = render();
    expect(html).toContain("Watching for the room");
    expect(html).not.toContain("Checked just now");
  });

  it("offers the device check as the thing to do with the wait", () => {
    const html = render();
    expect(html).toContain("While you wait");
    expect(html).toContain("Test your camera");
    // `scripts/journey-ui.mjs` ("live-class-join") needs one of these words
    // present while the room is shut.
    expect(html).toMatch(/camera|microphone|mic|device|test/i);
  });

  it("links to the questions only when there are questions to read", () => {
    expect(render(0)).not.toContain("already asked");
    expect(render()).not.toContain("already asked");

    const one = render(1);
    expect(one).toContain("1 question already asked");
    expect(one).not.toContain("1 questions");

    const many = render(4);
    expect(many).toContain("4 questions already asked");
    // #session-questions-title is the anchor that actually exists on the
    // class page; #questions does not resolve.
    expect(many).toContain(`href="/sessions/${sessionId}#session-questions-title"`);
  });

  it("carries no hardcoded palette classes", () => {
    const html = render(3);
    expect(html).not.toMatch(/\b(?:bg|text|border)-(?:sky|slate|blue|gray|grey|zinc|neutral|stone|indigo|emerald|amber)-\d{2,3}\b/);
  });

  it("keeps the pulsing dot decorative, so reduced motion loses nothing", () => {
    const html = render();
    expect(html).toContain("motion-reduce:animate-none");
    // The state is in the words, not the animation.
    expect(html).toMatch(/Watching for the room|Checked /);
  });

  it("clears the 44px tap-target floor on the device-check toggle", () => {
    expect(render()).toContain("min-h-[2.75rem]");
  });
});
