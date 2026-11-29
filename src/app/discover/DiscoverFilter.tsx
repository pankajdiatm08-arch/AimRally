"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

/** Long enough not to fetch the page on every keystroke, short enough to feel live. */
const DEBOUNCE_MS = 250;

function queryFor(text: string, origin: string): string {
  const params = new URLSearchParams();
  const needle = text.trim();
  if (needle) params.set("q", needle);
  if (origin) params.set("origin", origin);
  return params.toString();
}

/**
 * Discover's local filter. It narrows what this page already shows, and it
 * applies as you type and as the select changes — the "Apply filter" button
 * is gone, because a filter that waits for a click while its results sit
 * right underneath it reads as broken.
 *
 * ⚠️  THE URL IS STILL THE STATE. Every change becomes `?q=…&origin=…` via
 *     `router.replace`, so the server renders exactly what the old GET form
 *     produced for the same query string and a filtered view is still a
 *     link you can share. Empty values are left out, which the page already
 *     read as "no filter". `replace` rather than `push`: a history entry per
 *     keystroke would make Back useless.
 *
 * ⚠️  STILL A GET FORM UNDERNEATH. Before hydration, or with no script at
 *     all, Enter in the text field submits it as it always did — with one
 *     text field, implicit submission needs no button.
 */
export default function DiscoverFilter({
  q,
  origin,
  partnerCreatedLabel,
  learnerRequestedLabel,
  resultSummary,
  children,
}: {
  q: string;
  origin: string;
  partnerCreatedLabel: string;
  learnerRequestedLabel: string;
  /**
   * What the filter left on the page, in words. The cards change under a
   * screen-reader user without focus moving, so this is how they learn the
   * filter did anything.
   */
  resultSummary: string;
  /** The whole-network search link, kept in the same row. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const [text, setText] = useState(q);
  const [from, setFrom] = useState(origin);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const applied = useRef(queryFor(q, origin));

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  /*
   * A navigation that did not come from this field — "Clear the filters" in
   * the empty state, Back — keeps this component mounted with stale text,
   * so the field would describe a filter the page is not applying. Re-read
   * the URL then, but never while the field has focus: that would overwrite
   * whatever the person is half-way through typing.
   */
  useEffect(() => {
    applied.current = queryFor(q, origin);
    if (document.activeElement !== input.current) setText(q);
    setFrom(origin);
  }, [q, origin]);

  function apply(nextText: string, nextOrigin: string) {
    if (timer.current) clearTimeout(timer.current);
    const query = queryFor(nextText, nextOrigin);
    // A trailing space is not a new filter, and need not cost a render.
    if (query === applied.current) return;
    applied.current = query;
    router.replace(query ? `/discover?${query}` : "/discover", { scroll: false });
  }

  return (
    <>
      <form
        method="get"
        className="mb-6 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          apply(text, from);
        }}
      >
        <div className="min-w-52 flex-1">
          <label className="label" htmlFor="q">Filter this page</label>
          <input
            ref={input}
            id="q"
            name="q"
            value={text}
            onChange={(e) => {
              const next = e.target.value;
              setText(next);
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => apply(next, from), DEBOUNCE_MS);
            }}
            className="input"
            placeholder="Filter the classes and pools shown here"
          />
        </div>
        {/*
          ⚠️  THREE CHOICES ARE TAPS, NOT A DROPDOWN (8 Oct, design-system
              brief + outside review: "Origin: Both ▾" was the browser's own
              picker on a phone, which looks different on every device). With
              three options a bottom sheet would be ceremony; a segmented row
              shows all three at once. Native radios, so arrow keys, focus and
              the form value all work without script. The URL (`?origin=`)
              is unchanged, which is what every probe drives.
        */}
        <fieldset>
          <legend className="label">Show</legend>
          {/* Three equal cells on a phone (the long labels wrapped into a
              ragged second row at 390px); a compact row from `sm`. The
              words are what each choice SHOWS — classes or pools — with the
              origin kept as the accessible description. */}
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-input bg-card p-1 sm:inline-flex">
            {([
              ["", "Both", "Classes and learning pools"],
              ["mentor_created", "Classes", partnerCreatedLabel],
              ["student_requested", "Learning pools", learnerRequestedLabel],
            ] as const).map(([value, label, origin]) => (
              <label
                key={value || "both"}
                title={origin}
                // 44px tall on a phone (the touch-target rule), denser from `sm`.
                className={`inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg px-3 py-1.5 text-center text-sm font-semibold leading-tight transition focus-within:ring-2 focus-within:ring-ring/40 sm:min-h-0 ${
                  from === value ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"
                }`}
              >
                <input
                  type="radio"
                  name="origin"
                  value={value}
                  checked={from === value}
                  onChange={() => {
                    setFrom(value);
                    apply(text, value);
                  }}
                  className="sr-only"
                />
                {label}
                {value && <span className="sr-only">, {origin}</span>}
              </label>
            ))}
          </div>
        </fieldset>
        {children}
      </form>
      {/* Visually hidden. `role="status"` is polite, so the new count is read
          after the keystroke rather than interrupting it. */}
      <p className="sr-only" role="status">{resultSummary}</p>
    </>
  );
}
