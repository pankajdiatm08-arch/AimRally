"use client";
/**
 * The search box, as a real control rather than a styled input.
 *
 * ⚠️  IT IS A `type="search"` INSIDE A `role="search"` FORM. That is what
 *     lets a screen-reader user jump straight to it, and what makes Enter
 *     submit on a phone keyboard (which shows "Search" instead of "Go").
 *
 * ⚠️  SUGGESTIONS FOLLOW THE COMBOBOX PATTERN, NOT A DIV THAT APPEARS.
 *     Arrow keys move through options, Enter takes the active one, Escape
 *     closes without clearing what was typed, and `aria-activedescendant`
 *     tells the screen reader which option is highlighted. A dropdown you can
 *     only use with a mouse is the single most common broken search on the
 *     web.
 *
 * ⚠️  THE CLEAR BUTTON IS A BUTTON. On a phone the native `×` on
 *     `type="search"` is inconsistent and tiny; this one is 44px and labelled.
 */
import * as React from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type SearchSuggestion = { id: string; label: string; hint?: string };

export function SearchBox({
  value, onValueChange, onSubmit, suggestions = [], onSelectSuggestion,
  placeholder = "Search", label = "Search", busy = false, className, autoFocus,
}: {
  value: string;
  onValueChange: (next: string) => void;
  onSubmit?: (value: string) => void;
  suggestions?: SearchSuggestion[];
  onSelectSuggestion?: (suggestion: SearchSuggestion) => void;
  placeholder?: string;
  /** Visible-to-screen-readers name. Never rely on the placeholder for this. */
  label?: string;
  busy?: boolean;
  className?: string;
  autoFocus?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const inputId = React.useId();
  const listId = `${inputId}-suggestions`;

  const visible = open && suggestions.length > 0;

  React.useEffect(() => { setActive(-1); }, [suggestions]);

  function keyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!visible) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      const chosen = suggestions[active];
      if (chosen) { onSelectSuggestion?.(chosen); setOpen(false); }
    } else if (e.key === "Escape") {
      // Closes the list and keeps the text — losing what they typed is the
      // behaviour people hate most here.
      setOpen(false);
    }
  }

  return (
    <form
      role="search"
      className={cn("relative", className)}
      onSubmit={(e) => { e.preventDefault(); setOpen(false); onSubmit?.(value); }}
    >
      <label htmlFor={inputId} className="sr-only">{label}</label>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <input
        id={inputId}
        type="search"
        role="combobox"
        aria-expanded={visible}
        aria-controls={visible ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        onChange={(e) => { onValueChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        // A blur that closes immediately would fire before a click on an
        // option registers, so the option would never be selectable by mouse.
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={keyDown}
        className="input pl-9 pr-10"
      />

      {value.length > 0 && (
        <button
          type="button"
          onClick={() => { onValueChange(""); setOpen(false); }}
          aria-label="Clear search"
          className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center
                     justify-center rounded-full text-muted-foreground hover:bg-muted
                     focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}

      {/* Announced politely so a screen reader hears the count without being
          interrupted on every keystroke. */}
      <p aria-live="polite" className="sr-only">
        {busy ? "Searching" : visible ? `${suggestions.length} suggestions` : ""}
      </p>

      {visible && (
        <ul
          id={listId}
          role="listbox"
          className="card-raised absolute z-30 mt-1 max-h-72 w-full overflow-auto p-1"
        >
          {suggestions.map((s, i) => (
            <li
              key={s.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // onMouseDown, not onClick: mousedown fires before the input's
              // blur, so the selection is not lost to the closing list.
              onMouseDown={(e) => { e.preventDefault(); onSelectSuggestion?.(s); setOpen(false); }}
              onMouseEnter={() => setActive(i)}
              className={cn(
                "flex cursor-pointer items-baseline justify-between gap-3 rounded-lg px-3 py-2 text-sm",
                i === active ? "bg-accent text-accent-foreground" : "hover:bg-muted"
              )}
            >
              <span className="font-semibold">{s.label}</span>
              {s.hint && <span className="shrink-0 text-xs text-muted-foreground">{s.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
