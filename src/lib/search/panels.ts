/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  WHICH SEARCH PANEL RENDERS — AS A FUNCTION, SO IT CAN BE CHECKED
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  `/search` has two engines and a fallback notice, and each decided for
 *  itself whether to appear:
 *
 *      unified  = smartEnabled && !freeOnly
 *      classic  = deepSearchEnabled && (!smartEnabled || freeOnly)
 *      notice   = !deepSearchEnabled && !smartEnabled
 *
 *  ⚠️  THOSE THREE CONDITIONS DO NOT COVER THEIR INPUT SPACE, AND NOTHING
 *      SAID SO. With smart recommendations ON, deep search OFF and "free
 *      classes only" ticked, every one of them is false: free-only is served
 *      by classic search alone, classic is gated behind a flag that is off,
 *      and the notice excused itself because smart search was "on" — while
 *      rendering nothing. The visitor got a filter form above empty space.
 *
 *      It is the kind of gap that is invisible in review, because each
 *      condition is individually reasonable. It is only wrong as a SET, and
 *      a set of three booleans over three inputs has eight cases — small
 *      enough to check exhaustively, which is what `panels.test.ts` does.
 *
 *      Extracted here rather than left inline precisely so that test can
 *      exist: a condition buried in JSX in a server component cannot be
 *      enumerated, and enumeration is the whole point.
 *
 *  ⚠️  THE INVARIANT: at least one panel is always shown. A page that
 *      renders nothing is indistinguishable from a page that is broken, and
 *      a learner cannot tell "no free classes exist" from "this is faulty".
 */
export type SearchFlags = {
  /** `enableSmartRecommendations` — the explainable recommendation feed. */
  smartEnabled: boolean;
  /** `enableDeepSearch` — classic class search, the only price-aware engine. */
  deepSearchEnabled: boolean;
  /** The "Free classes only" checkbox. */
  freeOnly: boolean;
};

export type SearchPanels = {
  /** Explainable recommendations. Cannot filter by price. */
  unified: boolean;
  /** Classic class search. The only engine that honours `freeOnly`. */
  classic: boolean;
  /** The fallback notice, shown when neither engine will render. */
  notice: boolean;
  /**
   * True when the notice is up BECAUSE free-only asked for an engine that is
   * switched off — the one case that deserves its own wording, since the
   * visitor can fix it by clearing the filter.
   */
  noticeIsFreeOnlyGap: boolean;
};

export function searchPanels({ smartEnabled, deepSearchEnabled, freeOnly }: SearchFlags): SearchPanels {
  const unified = smartEnabled && !freeOnly;
  const classic = deepSearchEnabled && (!smartEnabled || freeOnly);

  /*
   * "Nothing above me rendered", not a guess at which flags produce that.
   * Guessing is exactly what left the third combination uncovered.
   *
   * `!deepSearchEnabled` rather than `!classic`: when deep search IS on, the
   * classic section renders its own empty state, which is a better answer
   * than this notice.
   */
  const notice = !unified && !deepSearchEnabled;

  return {
    unified,
    classic,
    notice,
    noticeIsFreeOnlyGap: notice && freeOnly && smartEnabled,
  };
}
