"use client";
/**
 * Admin navigation.
 *
 * ⚠️  THIS EXISTED NOWHERE. Every admin surface — flags, the operations
 *     queue, the release console, support, verifications, profile links —
 *     had a working page and zero links in the header. Reaching any of them
 *     meant already knowing the URL. An admin signed in normally and had no
 *     way to discover a single one of these screens.
 *
 *     This is navigation only, not authorization: each destination still
 *     enforces its own scope server-side and explains itself when a scope is
 *     missing (`/admin/payouts` says "you need the finance scope" rather
 *     than hiding). Showing every link to every admin and letting the
 *     destination refuse is the same pattern already used everywhere else in
 *     this codebase — a control that vanishes reads as a bug, a control that
 *     explains itself reads as a permission.
 *
 * Built on Radix's DropdownMenu (via shadcn/ui) rather than a hand-rolled
 * open/close div — focus trapping, arrow-key navigation and Escape-to-close
 * come from the primitive instead of being reimplemented per menu.
 */
import Link from "next/link";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import { ChevronDown, ShieldCheck } from "lucide-react";
import { useHasRole } from "@/contexts/IdentityContext";
import { adminConsoles, type ConsoleFlags } from "@/lib/admin/consoles";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";



export default function AdminNav({ consoleFlags = {} }: { consoleFlags?: ConsoleFlags }) {
  const terms = useTerms();
  /**
   * ⚠️  THE LIST MOVED TO `src/lib/admin/consoles.ts`, and is shared with
   *     the `/admin` index page. It was a local `const` here; a second
   *     surface re-declaring twenty entries would drift within a sprint,
   *     and one surface missing a console is the same discoverability
   *     problem this component was built to fix.
   */
  const links = adminConsoles(terms, consoleFlags);
  const isAdmin = useHasRole("admin");
  if (!isAdmin) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex items-center gap-1.5 rounded-xl border border-input bg-background px-2 py-1.5 text-sm font-semibold text-foreground transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:px-3">
        {/*
          Same reason and same fix as the role switcher: at 360px the word
          "Admin" left the product's own name too little room and `truncate`
          cut it to "A…". Below 640px this is a shield icon; the accessible
          name "Admin" is kept at EVERY width (the `sr-only` span is only
          hidden once the visible word is shown), so nothing that finds this
          button by name is affected.
        */}
        <ShieldCheck aria-hidden className="h-4 w-4 sm:hidden" />
        <span className="sr-only sm:hidden">Admin</span>
        <span className="hidden sm:inline">Admin</span>
        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-72 max-h-[calc(100vh-5rem)] overflow-y-auto">
        {/* Everything, in one place, for an admin who knows what they want. */}
        <DropdownMenuItem asChild>
          <Link href="/admin">
            <span className="block text-sm font-bold">All admin consoles</span>
            <span className="block text-xs text-muted-foreground">Grouped index of every staff screen</span>
          </Link>
        </DropdownMenuItem>
        {links.map((l) => (
          <DropdownMenuItem key={l.href} asChild>
            <Link href={l.href}>
              <span className="block text-sm font-semibold">{l.label}</span>
              <span className="block text-xs text-muted-foreground">{l.hint}</span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
