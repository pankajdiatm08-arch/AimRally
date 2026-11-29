import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The one way a submit-time error is shown.
 *
 * A UI review found refusals rendered two ways across ~100 places — a tinted
 * block in some forms, bare red text in others — so the same kind of failure
 * looked serious on one screen and like a stray caption on the next. The look
 * lives in `.notice-error` (globals.css); this is the single place that
 * applies it, so the two cannot drift apart again.
 *
 * Scope: the answer to pressing a button — a refused send, a failed save.
 * A hint about ONE field stays inline under that field, tied to it with
 * `aria-invalid` and `aria-describedby`, because that is where somebody
 * fixing the field is looking.
 *
 * The icon is `aria-hidden` because the words already say it; it is there so
 * the message is not carried by colour alone. No hooks, so server and client
 * components can both render it.
 */
export default function FormError({
  children,
  className,
}: {
  children: ReactNode;
  /** Layout only — margins, grid placement. The look is not negotiable here. */
  className?: string;
}) {
  return (
    <p role="alert" className={cn("notice-error flex items-start gap-2", className)}>
      <AlertCircle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
