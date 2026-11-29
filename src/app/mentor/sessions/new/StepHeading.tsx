import type { ReactNode } from "react";

/**
 * A numbered form section opening, shared by the single-class and series
 * publish forms (design-system pass, 9 Oct): the number on a SOLID indigo
 * chip (colour pass, 9 Oct — the pale tint chip read as faded), then the
 * heading and its one line. The number is `aria-hidden` because it is a
 * reading aid, not part of the heading's name.
 */
export default function StepHeading({ step, title, children }: { step: number; title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">
        {step}
      </span>
      <div className="min-w-0">
        <h2 className="text-lg font-bold leading-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}
