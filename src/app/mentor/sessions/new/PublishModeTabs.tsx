import Link from "next/link";

/**
 * Shared by the single-class and series publish pages — same two tabs, either way.
 *
 * A segmented control, not two buttons (design-system pass, 9 Oct): the
 * selected half used to be a full `btn-primary`, so every publish screen
 * opened with a filled indigo button that competed with the form's one
 * real submit. The page's own `<h1>` ("Publish a class" / "Publish a
 * series") states the mode in words, so the fill is not the only signal.
 *
 * Rendered inside the indigo page band (colour pass, 9 Oct): the white
 * control reads clearly on it, and the band's own spacing replaces the
 * bottom margin it carried on the canvas.
 */
const SEGMENT =
  "inline-flex min-h-[2.75rem] items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring/40";

export default function PublishModeTabs({ mode }: { mode: "single" | "series" }) {
  return (
    <div className="flex w-fit gap-1 rounded-xl border border-input bg-card p-1 shadow-[var(--shadow-1)]">
      <Link
        href="/mentor/sessions/new"
        className={`${SEGMENT} ${mode === "single" ? "bg-primary text-primary-foreground" : "text-accent-foreground hover:bg-accent"}`}
      >
        One class
      </Link>
      <Link
        href="/mentor/sessions/new/series"
        className={`${SEGMENT} ${mode === "series" ? "bg-primary text-primary-foreground" : "text-accent-foreground hover:bg-accent"}`}
      >
        Recurring series
      </Link>
    </div>
  );
}
