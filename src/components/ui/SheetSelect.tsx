"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A SELECT THAT IS A BOTTOM SHEET ON A PHONE, NATIVE FROM 640px UP
 * ═══════════════════════════════════════════════════════════════════════
 *  The design-system brief and its review (9 Oct 2026): the browser's own
 *  dropdown looks different on every phone and makes the product feel
 *  unfinished, and a long list (every track, grouped) is cramped in it.
 *
 *  ⚠️  ONE FORM VALUE, ALWAYS THE NATIVE <select>. It keeps `id` and `name`,
 *      so a GET form submits exactly what it did before, `<label htmlFor>`
 *      still names it, and every probe that drives `#vertical` with
 *      `selectOption` at desktop width is unaffected. Below 640px the select
 *      is `display:none` (still submitted) and a button opens the sheet; a
 *      choice writes the select's value.
 *  ⚠️  ACCESSIBLE: the trigger names the field and its current value; the
 *      sheet is a labelled modal dialog of native radios (arrow keys work),
 *      48px rows, Escape and the backdrop close it, focus goes to the chosen
 *      option on open and back to the trigger on close. No motion beyond
 *      appearing, and nothing times out.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

/** `disabled`: shown, never choosable — the native `<option disabled>` (a placeholder, a full slot). */
export type SheetOption = { value: string; label: string; disabled?: boolean };
export type SheetGroup = { label?: string; options: SheetOption[] };

export default function SheetSelect({
  id,
  name,
  label,
  defaultValue = "",
  groups,
  value: controlledValue,
  onValueChange,
  required,
  describedBy,
  ariaLabel,
  disabled,
  className = "",
}: {
  id: string;
  /** Optional: a form that builds its body from state has no use for one. */
  name?: string;
  /** The field's name, shown as the sheet's title ("Track"). */
  label: string;
  defaultValue?: string;
  groups: SheetGroup[];
  /**
   * CONTROLLED MODE (9 Oct 2026, creation forms). The publish and pool forms
   * hold the value in React state and send JSON, so they pass `value` and
   * `onValueChange` together; a GET form like Search passes neither and
   * keeps the uncontrolled behaviour exactly as before.
   */
  value?: string;
  onValueChange?: (value: string) => void;
  required?: boolean;
  /** Forwarded as `aria-describedby` to the select and the phone trigger. */
  describedBy?: string;
  /** For a select named by `aria-label` rather than a `<label htmlFor>`. */
  ariaLabel?: string;
  /** The whole control, as `<select disabled>`: the phone trigger cannot open either. */
  disabled?: boolean;
  /** Width and spacing utilities, applied to BOTH the select and the phone trigger. */
  className?: string;
}) {
  const [internalValue, setInternalValue] = useState(defaultValue);
  const value = controlledValue ?? internalValue;
  const setValue = (next: string) => {
    if (controlledValue === undefined) setInternalValue(next);
    onValueChange?.(next);
  };
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const select = useRef<HTMLSelectElement>(null);

  /*
   * ⚠️  `form.reset()` NEVER REACHED THE UNCONTROLLED VALUE (found while
   *     converting the credential forms, 9 Oct). The browser resets the native
   *     select, then the next render writes the old React state straight back.
   *     So an uncontrolled sheet listens for its own form's reset and returns
   *     to `defaultValue`, exactly as a native select would.
   */
  useEffect(() => {
    if (controlledValue !== undefined) return;
    const form = select.current?.form;
    if (!form) return;
    const onReset = () => setInternalValue(defaultValue);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [controlledValue, defaultValue]);
  const titleId = useId();
  const all = groups.flatMap((g) => g.options);
  const current = all.find((o) => o.value === value)?.label ?? all[0]?.label ?? "";

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden"; // the page must not scroll under the sheet
    const chosen = sheet.current?.querySelector<HTMLInputElement>("input:checked") ?? sheet.current?.querySelector<HTMLInputElement>("input");
    chosen?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = previous; document.removeEventListener("keydown", onKey); };
  }, [open]);

  /*
   * ⚠️  THE VISIBLE LABEL OPENS THE SHEET ON A PHONE (10 Oct 2026). A
   *     `<label htmlFor={id}>` points at the native select, which is
   *     `display:none` below 640px, so tapping "Track" did nothing. Below
   *     640px a click on any label for this control opens the sheet instead;
   *     from 640px up the label keeps focusing the native select as before.
   */
  useEffect(() => {
    const labels = Array.from(document.querySelectorAll<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`));
    const onClick = (e: MouseEvent) => {
      if (disabled || !select.current || getComputedStyle(select.current).display !== "none") return;
      e.preventDefault();
      setOpen(true);
    };
    labels.forEach((l) => l.addEventListener("click", onClick));
    return () => labels.forEach((l) => l.removeEventListener("click", onClick));
  }, [id, disabled]);

  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  return (
    <>
      {/* ⚠️  `required` on a select that is `display:none` below 640px: the
          browser cannot focus it to show its message, so it would refuse the
          submit in silence. When the invalid control is the hidden one, the
          sheet opens instead — the choice is asked for where it can be made. */}
      <select
        ref={select}
        id={id}
        name={name}
        className={`input hidden sm:block ${className}`}
        value={value}
        required={required}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-label={ariaLabel}
        onChange={(e) => setValue(e.target.value)}
        onInvalid={(e) => {
          if (getComputedStyle(e.currentTarget).display !== "none") return; // visible: the browser explains
          e.preventDefault();
          setOpen(true);
        }}
      >
        {groups.map((g, gi) =>
          g.label ? (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
            </optgroup>
          ) : (
            g.options.map((o) => <option key={`${gi}-${o.value}`} value={o.value} disabled={o.disabled}>{o.label}</option>)
          ),
        )}
      </select>

      <button
        ref={trigger}
        type="button"
        className={`input flex items-center justify-between gap-2 text-left sm:hidden ${className}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${ariaLabel ?? label}: ${current}`}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{current}</span>
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
      </button>

      {open && (
        <div className="fixed inset-0 z-50 sm:hidden">
          <div className="absolute inset-0 bg-foreground/40" aria-hidden onClick={close} />
          <div
            ref={sheet}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-3xl bg-card px-4 pb-8 pt-3 shadow-[var(--shadow-3)]"
          >
            <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" />
            <div className="flex items-center justify-between gap-3">
              <p id={titleId} className="text-lg font-bold">{label}</p>
              <button type="button" className="btn-ghost btn-sm" onClick={close}>Done</button>
            </div>
            {groups.map((g, gi) => (
              <fieldset key={g.label ?? `group-${gi}`} className="mt-3">
                {g.label && <legend className="mb-1 text-xs font-semibold text-muted-foreground">{g.label}</legend>}
                {g.options.map((o) => (
                  <label key={o.value} className={`flex min-h-12 items-center justify-between gap-3 border-b border-border py-2 text-base ${o.disabled ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer"}`}>
                    <span className={value === o.value ? "font-semibold text-primary" : ""}>{o.label}</span>
                    <input
                      type="radio"
                      name={`${id}-sheet`}
                      value={o.value}
                      checked={value === o.value}
                      disabled={o.disabled}
                      onChange={() => { setValue(o.value); close(); }}
                      className="h-5 w-5 shrink-0 accent-brand"
                    />
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
