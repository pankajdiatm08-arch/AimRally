"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  "WHAT ARE YOU PREPARING FOR?" — INLINE, NEVER A POP-UP
 * ═══════════════════════════════════════════════════════════════════════
 *  Behind `enableLandingFieldChoice` (252, OFF). The decision is in
 *  `@/lib/landing/fieldChoice`; this only renders it.
 *
 *  ⚠️  PART OF THE PAGE, ON PURPOSE. Not a modal, overlay, carousel or timer:
 *      search engines demote mobile pages that cover content on arrival,
 *      a carousel shows one option at a time so nobody can compare, and a
 *      self-dismissing prompt fails WCAG 2.2.1. It scrolls away like any
 *      section and ignoring it changes nothing.
 *  ⚠️  A TAP REORDERS THE PAGE WITHOUT A RELOAD: the cookie is written here
 *      and `router.refresh()` re-renders the server page with it — no
 *      navigation, scroll kept, and the live region says what changed.
 *  ⚠️  "SOMETHING ELSE" IS NOT A DEAD END: a text box to search, and "Start a
 *      learning pool" — which is how this product works where supply is thin.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  encodeField, FIELD_COOKIE, FIELD_COOKIE_MAX_AGE, FIELD_SEEN_COOKIE,
  type FieldOption, type FieldPreference,
} from "@/lib/landing/fieldChoice";

function writeCookie(name: string, value: string, maxAge: number) {
  // First-party, a field name only — never personal data. `SameSite=Lax`
  // so a shared link still carries it; `Secure` is added on https.
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
}

export default function FieldChoice({
  options,
  preference,
  prefillPoolTitle = false,
}: {
  options: FieldOption[];
  /** What the page already knows (a saved tap, or a clue from a shared link). */
  preference: FieldPreference | null;
  /** 289: keep an exact uncatalogued goal through the pool/auth journey. */
  prefillPoolTitle?: boolean;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(preference === null);
  const [category, setCategory] = useState<FieldOption["category"] | "other" | null>(
    preference ? preference.category : null,
  );
  const [announce, setAnnounce] = useState("");
  const [busy, setBusy] = useState(false);
  const [otherGoal, setOtherGoal] = useState("");

  function choose(choice: { category: FieldOption["category"] } | { trackKey: string }, words: string) {
    writeCookie(FIELD_COOKIE, encodeField(choice), FIELD_COOKIE_MAX_AGE);
    setAnnounce(`Showing only ${words}.`);
    setBusy(true);
    // Narrowing to one track completes the choice: collapse to "Showing … ·
    // Change". A broad field keeps the chips open for the optional narrowing.
    if ("trackKey" in choice) setAsking(false);
    router.refresh();
    // The refresh re-renders the server page; the busy state only stops a
    // double tap mid-render and clears on the next paint.
    setTimeout(() => setBusy(false), 600);
  }

  function change() {
    // Clears BOTH: "Change" means "ask me again", not "go back to a guess".
    writeCookie(FIELD_COOKIE, "", 0);
    writeCookie(FIELD_SEEN_COOKIE, "", 0);
    setAsking(true);
    setCategory(null);
    setAnnounce("Choose what you want to achieve.");
    router.refresh();
  }

  const chosen = options.find((o) => o.category === category) ?? null;
  const typedPoolGoal = otherGoal.trim();
  const poolHref = prefillPoolTitle && typedPoolGoal
    ? `/campaigns/new?title=${encodeURIComponent(typedPoolGoal)}`
    : "/campaigns/new";

  return (
    <section aria-labelledby="field-choice-q" className="card p-4 sm:p-5" data-field-choice={asking ? "asking" : "showing"}>
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>
      {/* "Showing BPSC" with a SEPARATE Change button — not a status joined to
          a link with a dot (the wireframe's State 3). Shown whenever the page
          knows the field, including straight after a tap; the page below
          carries ONLY that field (filtered, not reordered). */}
      {preference && (
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accent px-4 py-3 ${asking ? "mb-4" : ""}`} data-field-showing="">
          <p id={asking ? undefined : "field-choice-q"} className="text-sm">
            Showing only <strong className="text-accent-foreground">{preference.label}</strong>
            {preference.source === "seen" && (
              // A comma, not a dash (9 Oct review: the em-dash is a generated-UI tell).
              <span className="text-muted-foreground">, from the {preference.seenFrom === "pool" ? "learning pool" : "class"} you opened</span>
            )}
          </p>
          <button type="button" className="btn-ghost btn-sm" onClick={change}>Change</button>
        </div>
      )}
      {asking && (
        <>
          <h2 id="field-choice-q" className="text-lg font-bold">What do you want to achieve?</h2>
          <p className="mt-1 text-content text-muted-foreground">Choose a starting point, or search for an exact goal.</p>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="What do you want to achieve?">
            {options.map((o) => (
              <button
                key={o.category}
                type="button"
                aria-pressed={category === o.category}
                disabled={busy}
                onClick={() => { setCategory(o.category); choose({ category: o.category }, o.label); }}
                className={`min-h-11 rounded-xl px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
                  category === o.category ? "bg-primary text-primary-foreground" : "border border-input bg-card text-foreground hover:border-primary/50"
                }`}
              >
                {o.label}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={category === "other"}
              onClick={() => setCategory("other")}
              className={`min-h-11 rounded-xl px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
                category === "other" ? "bg-primary text-primary-foreground" : "border border-input bg-card text-foreground hover:border-primary/50"
              }`}
            >
              Something else
            </button>
          </div>

          {/* Optional narrowing: the page already reordered on the first tap. */}
          {chosen && chosen.tracks.length > 1 && (
            <div className="mt-4 border-t border-dashed border-border pt-4">
              <p className="text-sm text-muted-foreground">Which one? Optional.</p>
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={`Which ${chosen.label.toLowerCase()}?`}>
                {chosen.tracks.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={preference?.trackKey === t.key}
                    disabled={busy}
                    onClick={() => choose({ trackKey: t.key }, t.label)}
                    className={`min-h-11 rounded-lg px-3 py-1.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
                      preference?.trackKey === t.key ? "bg-primary text-primary-foreground" : "border border-input bg-card text-foreground hover:border-primary/50"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {category === "other" && (
            <div className="mt-4 border-t border-dashed border-border pt-4">
              <form action="/search" method="get">
                <label htmlFor="field-choice-other" className="text-sm text-muted-foreground">Tell us what you want to learn.</label>
                <input id="field-choice-other" name="q" className="input mt-2" value={otherGoal} maxLength={160}
                  onChange={(event) => setOtherGoal(event.target.value)} placeholder="e.g. spoken English for interviews" />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="submit" className="btn-primary">Search</button>
                  <Link href={poolHref} className="btn-accent">Start a learning pool</Link>
                </div>
              </form>
            </div>
          )}
        </>
      )}
    </section>
  );
}
