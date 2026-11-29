/**
 * All eight flag combinations for `/search`, enumerated.
 *
 * The defect this exists for: smart recommendations ON, deep search OFF,
 * "free classes only" ticked — every panel false, so the page rendered a
 * filter form above empty space. Each condition was individually reasonable;
 * they were only wrong as a set, which is why the check has to be exhaustive
 * rather than a test per case somebody thought of.
 */
import { describe, expect, it } from "vitest";
import { searchPanels, type SearchFlags } from "./panels";

const ALL: SearchFlags[] = [false, true].flatMap((smartEnabled) =>
  [false, true].flatMap((deepSearchEnabled) =>
    [false, true].map((freeOnly) => ({ smartEnabled, deepSearchEnabled, freeOnly }))
  )
);

const describeFlags = (f: SearchFlags) =>
  `smart=${f.smartEnabled} deep=${f.deepSearchEnabled} freeOnly=${f.freeOnly}`;

describe("search panels", () => {
  it("covers all eight combinations", () => {
    expect(ALL).toHaveLength(8);
  });

  /**
   * THE INVARIANT. A page that renders nothing is indistinguishable from a
   * page that is broken — the learner cannot tell "no free classes exist"
   * from "this is faulty", and neither can support.
   */
  it.each(ALL)("always shows something: $smartEnabled/$deepSearchEnabled/$freeOnly", (flags) => {
    const p = searchPanels(flags);
    expect(
      p.unified || p.classic || p.notice,
      `nothing would render for ${describeFlags(flags)}`
    ).toBe(true);
  });

  it("is the exact combination that used to render nothing", () => {
    const p = searchPanels({ smartEnabled: true, deepSearchEnabled: false, freeOnly: true });
    expect(p.unified).toBe(false);   // recommendations cannot filter by price
    expect(p.classic).toBe(false);   // the price-aware engine is switched off
    expect(p.notice).toBe(true);     // so the notice must speak
    expect(p.noticeIsFreeOnlyGap).toBe(true);
  });

  it("does not nag about free-only when deep search can actually serve it", () => {
    const p = searchPanels({ smartEnabled: true, deepSearchEnabled: true, freeOnly: true });
    expect(p.classic).toBe(true);
    expect(p.notice).toBe(false);
  });

  it("prefers recommendations when no price filter is asked for", () => {
    const p = searchPanels({ smartEnabled: true, deepSearchEnabled: true, freeOnly: false });
    expect(p.unified).toBe(true);
    // Both engines at once would show the same classes twice under two
    // different headings.
    expect(p.classic).toBe(false);
  });

  it("falls back to classic search when recommendations are off", () => {
    const p = searchPanels({ smartEnabled: false, deepSearchEnabled: true, freeOnly: false });
    expect(p.classic).toBe(true);
    expect(p.notice).toBe(false);
  });

  it("shows the generic notice, not the free-only one, when both engines are off", () => {
    for (const freeOnly of [false, true]) {
      const p = searchPanels({ smartEnabled: false, deepSearchEnabled: false, freeOnly });
      expect(p.notice).toBe(true);
      // Clearing the filter would not help — there is no engine either way.
      expect(p.noticeIsFreeOnlyGap).toBe(false);
    }
  });
});
