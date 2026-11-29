"use client";
/**
 * Pick topics from what exists, or type something that does not.
 *
 * Three decisions worth knowing about:
 *
 * 1. **Typing a new topic is a first-class action, not a fallback.** The
 *    "add" affordance appears as soon as the text does not exactly match
 *    a suggestion — before the search returns, not after it fails. A
 *    picker that makes you wait for "no results" to discover you may
 *    invent one teaches people that inventing one is unusual.
 *
 * 2. **Suggestions are ranked by use, and that is shown.** "used by 12"
 *    is the difference between guessing at the platform's vocabulary and
 *    seeing it.
 *
 * 3. **Removal is one click and never confirmed.** Chips are cheap; a
 *    confirmation dialog on removing a word is theatre.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Suggestion = { slug: string; label: string; usageCount: number };

/** Mirrors `topic_slug` in migration 026 so the client can dedupe locally. */
function slugify(label: string): string {
  return label.trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function TopicPicker({
  value,
  onChange,
  max = 20,
  label = "Topics",
  hint = "Pick what fits, or type your own — anything at all.",
}: {
  /** Labels, not slugs: the user typed words and should see words back. */
  value: string[];
  onChange: (next: string[]) => void;
  max?: number;
  label?: string;
  hint?: string;
}) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [similar, setSimilar] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  // The exact query text a "no, mine is different" click was for. Compared
  // rather than a plain boolean so the prompt comes straight back the
  // moment the person types something else.
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const chosen = useMemo(() => new Set(value.map(slugify)), [value]);
  const full = value.length >= max;

  useEffect(() => {
    // Debounced: a keystroke should not be a request.
    const id = setTimeout(async () => {
      try {
        const res = await fetch(`/api/topics?q=${encodeURIComponent(query)}`);
        const json = await res.json();
        if (json.ok) {
          setSuggestions(json.data.suggestions ?? []);
          setSimilar(json.data.similar ?? []);
        }
      } catch {
        // A failed lookup must not stop somebody typing their own.
        setSuggestions([]);
        setSimilar([]);
      }
    }, 180);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    const onClickAway = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClickAway);
    return () => document.removeEventListener("mousedown", onClickAway);
  }, []);

  const add = useCallback((raw: string) => {
    const text = raw.trim();
    if (!text || full) return;
    const slug = slugify(text);
    if (!slug || chosen.has(slug)) { setQuery(""); return; }
    onChange([...value, text]);
    setQuery("");
  }, [chosen, full, onChange, value]);

  const remove = (label: string) => onChange(value.filter((v) => v !== label));

  const typedSlug = slugify(query);
  // Offer creation whenever the typed text is not already an exact
  // suggestion — without waiting for the search to come back empty.
  const canCreate =
    typedSlug.length >= 2 &&
    !chosen.has(typedSlug) &&
    !suggestions.some((s) => s.slug === typedSlug);

  // "pointers in c" typed while "c-pointers" already exists: `similar`
  // catches it, `suggestions` (a substring match on the whole phrase)
  // does not. Only worth surfacing when creation is actually on the table
  // and the near-match is not already chosen or dismissed for this text.
  const dupeMatch = canCreate
    ? similar.find((s) => s.slug !== typedSlug && !chosen.has(s.slug))
    : undefined;
  const showDupe = Boolean(dupeMatch) && dismissedFor !== query;

  // Shown prominently above instead, not twice.
  const unchosen = suggestions.filter((s) => !chosen.has(s.slug) && s.slug !== dupeMatch?.slug);

  return (
    <div ref={boxRef} className="relative">
      <label className="label" htmlFor="topic-input">{label}</label>
      <p className="mb-2 text-xs text-muted-foreground">{hint}</p>

      {value.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2">
          {value.map((t) => (
            <li key={t}>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/5 px-3 py-1 text-sm font-semibold">
                {t}
                <button
                  type="button"
                  onClick={() => remove(t)}
                  aria-label={`Remove ${t}`}
                  className="rounded-full px-1 text-muted-foreground hover:text-foreground"
                >
                  ×
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <input
        id="topic-input"
        className="input"
        value={query}
        disabled={full}
        placeholder={full ? `That is ${max} — plenty.` : "Search or type a topic"}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); add(query); }
          if (e.key === "Escape") setOpen(false);
          // Backspace on an empty box removes the last chip — the
          // convention everywhere else this pattern appears.
          if (e.key === "Backspace" && query === "" && value.length > 0) {
            remove(value[value.length - 1]!);
          }
        }}
        // A bare input has an implicit role of `textbox`, which does not
        // support aria-expanded — the announcement would be dropped.
        // `combobox` is the correct role for a typeahead and is what makes
        // the suggestion list discoverable to a screen reader at all.
        role="combobox"
        aria-expanded={open}
        aria-controls="topic-suggestions"
        aria-autocomplete="list"
      />

      {open && !full && (showDupe || unchosen.length > 0 || canCreate) && (
        <ul
          id="topic-suggestions"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-card shadow-lg"
        >
          {showDupe && dupeMatch && (
            <li className="border-b border-urgent/30 bg-urgent/10 p-3">
              <p className="text-sm text-urgent">
                Did you mean <strong>{dupeMatch.label}</strong>?
                {dupeMatch.usageCount > 0 && ` Already used by ${dupeMatch.usageCount}.`}
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => add(dupeMatch.label)}
                  className="btn-primary px-3 py-1 text-xs"
                >
                  Use this instead
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedFor(query)}
                  className="btn-ghost px-3 py-1 text-xs"
                >
                  No, mine is different
                </button>
              </div>
            </li>
          )}
          {canCreate && (
            <li>
              <button
                type="button"
                onClick={() => add(query)}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-primary/5"
              >
                <span>Add <strong>{query.trim()}</strong></span>
                <span className="text-xs text-muted-foreground">new topic</span>
              </button>
            </li>
          )}
          {unchosen.map((s) => (
            <li key={s.slug}>
              <button
                type="button"
                onClick={() => add(s.label)}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-primary/5"
              >
                <span>{s.label}</span>
                {s.usageCount > 0 && (
                  <span className="text-xs text-muted-foreground">used by {s.usageCount}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-1 text-xs text-muted-foreground">
        {value.length} of {max}
      </p>
    </div>
  );
}
