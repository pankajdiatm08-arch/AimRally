"use client";
/**
 * A labelled select.
 *
 * ⚠️  A BOTTOM SHEET ON A PHONE, THE NATIVE `<select>` FROM 640px UP (9 Oct
 *     2026). This file used to argue for the native control everywhere — the
 *     platform's wheel is fast and accessible. The owner's design brief and
 *     five outside reviews decided the other way for phones: the native
 *     dropdown looks different on every handset and makes the product feel
 *     unfinished. `SheetSelect` keeps the native `<select>` as the one form
 *     value (still labelled, still driven by `selectOption` at desktop
 *     width) and opens a labelled sheet of native radios below 640px, so the
 *     accessibility argument the old comment made still holds.
 *
 * ⚠️  THE LABEL IS REQUIRED, not optional-with-a-placeholder. A select whose
 *     only description is its first option announces as "combobox" and
 *     nothing else.
 */
import * as React from "react";
import SheetSelect from "./SheetSelect";

export type SelectOption = { value: string; label: string; disabled?: boolean };

export function Select({
  label, value, onValueChange, options, id, hint, error, className,
  placeholder, disabled, required,
}: {
  label: string;
  value: string;
  onValueChange: (next: string) => void;
  options: SelectOption[];
  id?: string;
  hint?: string;
  error?: string | null;
  className?: string;
  /** Renders as a disabled first option, so "nothing chosen" is a real state. */
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const generated = React.useId();
  const selectId = id ?? generated;
  const describedBy = [hint ? `${selectId}-hint` : null, error ? `${selectId}-error` : null]
    .filter(Boolean).join(" ") || undefined;
  const all = placeholder ? [{ value: "", label: placeholder, disabled: true }, ...options] : options;

  return (
    <div className={className}>
      <label htmlFor={selectId} className="label">
        {label}{required && <span aria-hidden className="ml-0.5 text-destructive">*</span>}
      </label>
      <SheetSelect
        id={selectId}
        label={label}
        value={value}
        onValueChange={onValueChange}
        groups={[{ options: all }]}
        disabled={disabled}
        required={required}
        describedBy={describedBy}
        className="bg-card"
      />
      {hint && !error && (
        <p id={`${selectId}-hint`} className="mt-1 text-xs text-muted-foreground">{hint}</p>
      )}
      {error && (
        <p id={`${selectId}-error`} role="alert" className="mt-1 text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
