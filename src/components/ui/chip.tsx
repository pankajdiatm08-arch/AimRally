"use client";
/**
 * A chip is a VALUE — a filter, a tag, a selected topic. `Badge` is a status
 * label the user cannot act on; this one they can.
 *
 * ⚠️  THREE SHAPES, AND THE HTML DIFFERS FOR EACH. A chip that only displays
 *     is a `<span>`; one that toggles a filter is a `<button aria-pressed>`;
 *     one that can be removed is a button with its own labelled remove
 *     control. Rendering all three as a styled div — the usual shortcut — is
 *     what makes a filter bar unusable by keyboard and silent to a screen
 *     reader.
 */
import * as React from "react";
import { X } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const chipVariants = cva(
  "inline-flex items-center gap-1 rounded-full border text-xs font-medium transition " +
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-1",
  {
    variants: {
      tone: {
        default: "border-border bg-muted text-foreground",
        brand: "border-primary/30 bg-accent text-accent-foreground",
        // Reserved for something that genuinely expires.
        urgent: "border-transparent bg-urgent text-urgent-foreground",
        success: "border-transparent bg-success text-success-foreground",
      },
      size: {
        // Display chips can be small; interactive ones get the touch floor
        // applied below, because a 20px tap target fails on a phone.
        sm: "px-2.5 py-0.5",
        md: "px-3 py-1",
      },
    },
    defaultVariants: { tone: "default", size: "sm" },
  }
);

type ChipBaseProps = VariantProps<typeof chipVariants> & { className?: string };

/** A value the user cannot act on. */
export function Chip({
  tone, size, className, children,
}: ChipBaseProps & { children: React.ReactNode }) {
  return <span className={cn(chipVariants({ tone, size }), className)}>{children}</span>;
}

/**
 * A filter. `aria-pressed` is what tells a screen reader this is a toggle and
 * whether it is on — without it the control announces as a plain button and
 * the user cannot tell which filters are active.
 */
export function ToggleChip({
  pressed, onPressedChange, tone, size, className, children, disabled,
}: ChipBaseProps & {
  pressed: boolean;
  onPressedChange: (next: boolean) => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        chipVariants({ tone: pressed ? "brand" : tone, size }),
        "min-h-[2rem] cursor-pointer disabled:pointer-events-none disabled:opacity-50",
        pressed ? "ring-1 ring-primary/40" : "hover:border-primary/40 hover:bg-accent",
        className
      )}
    >
      {children}
    </button>
  );
}

/**
 * A chosen value with a remove control.
 *
 * ⚠️  THE REMOVE BUTTON IS ITS OWN BUTTON WITH ITS OWN LABEL. Nesting it
 *     inside a clickable chip makes "remove" and "select" the same target,
 *     and a screen reader announces one control that does two things.
 */
export function RemovableChip({
  onRemove, removeLabel, tone, size, className, children,
}: ChipBaseProps & {
  onRemove: () => void;
  /** e.g. "Remove BPSC filter" — never just "Remove". */
  removeLabel: string;
  children: React.ReactNode;
}) {
  return (
    <span className={cn(chipVariants({ tone, size }), "pr-1", className)}>
      {children}
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        className="ml-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full
                   hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2
                   focus-visible:ring-ring/50"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </span>
  );
}
