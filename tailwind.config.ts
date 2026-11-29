import type { Config } from "tailwindcss";

/**
 * shadcn/ui's token structure, layered ON TOP of the existing brand palette
 * rather than replacing it — every page already uses `text-ink`,
 * `bg-brand`, `border-ink-faint` etc., and none of that changes. The new
 * `hsl(var(--x))` tokens are what shadcn's own primitives (Button, Dialog,
 * Select…) and the updated `.btn/.card/.input` utility classes in
 * globals.css read from — one set of CSS variables, defined once.
 */
export default {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: "#14162e", soft: "#2a2d52", faint: "#e5e6ef" },
        // The deep indigo since 8 Oct (was #4b3fd4); `soft` is its tint.
        brand: { DEFAULT: "#1c2763", deep: "#131b48", soft: "#e9ecf6" },

        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: { DEFAULT: "hsl(var(--primary))", foreground: "hsl(var(--primary-foreground))" },
        secondary: { DEFAULT: "hsl(var(--secondary))", foreground: "hsl(var(--secondary-foreground))" },
        destructive: { DEFAULT: "hsl(var(--destructive))", foreground: "hsl(var(--destructive-foreground))" },
        muted: { DEFAULT: "hsl(var(--muted))", foreground: "hsl(var(--muted-foreground))" },
        accent: { DEFAULT: "hsl(var(--accent))", foreground: "hsl(var(--accent-foreground))" },
        popover: { DEFAULT: "hsl(var(--popover))", foreground: "hsl(var(--popover-foreground))" },
        card: { DEFAULT: "hsl(var(--card))", foreground: "hsl(var(--card-foreground))" },
        // Reserved for things that genuinely expire, and for a confirmed good
        // outcome. Not general-purpose emphasis — a UI that shouts constantly
        // is one nobody hears.
        urgent: { DEFAULT: "hsl(var(--urgent))", foreground: "hsl(var(--urgent-foreground))" },
        success: { DEFAULT: "hsl(var(--success))", foreground: "hsl(var(--success-foreground))" },
        // Marigold: something is forming (seats, a pool, the action that
        // fills one). A FILL only, with ink on it; `deep` is its text/edge.
        forming: {
          DEFAULT: "hsl(var(--forming))",
          foreground: "hsl(var(--forming-foreground))",
          tint: "hsl(var(--forming-tint))",
          deep: "hsl(var(--forming-deep))",
        },
      },
      // Brand as TEXT is a shade brighter than brand as fill — see
      // `--primary-text` in globals.css. `bg-`/`border-`/`ring-primary` keep
      // the deep indigo; only `text-primary` (and its variants) move.
      textColor: {
        primary: { DEFAULT: "hsl(var(--primary-text))", foreground: "hsl(var(--primary-foreground))" },
      },
      boxShadow: {
        // Elevation as three named steps, so "raised" means one thing.
        1: "var(--shadow-1)",
        2: "var(--shadow-2)",
        3: "var(--shadow-3)",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      fontFamily: { sans: ["ui-sans-serif", "system-ui", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"] },
      // 12 Oct: the brand face (Anek Latin) is drawn narrow, and Tailwind's
      // default `tight` (-0.025em) closed its word spaces — the owner could not
      // read the headings. `tight`/`tighter` keep their names (used across the
      // app) but no longer squeeze.
      letterSpacing: { tighter: "-0.005em", tight: "0em" },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config;
