"use client";
/**
 * The hamburger menu shown below the `md` breakpoint.
 *
 * ⚠️  DOES NOT ALSO HOST AdminNav OR RoleSwitcher. Both are already
 *     independent Radix DropdownMenus, and nesting one inside another's
 *     content is a known-fragile pattern in Radix — an inner trigger's
 *     outside-click handling can dismiss the outer menu. They stay as
 *     their own sibling triggers in the mobile header row instead; both
 *     render NOTHING for the common single-role, non-admin account (their
 *     own early returns), so the row they add to is empty for most people.
 *     This menu carries only the plain links.
 */
import Link from "next/link";
import { Menu } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type NavLink = { href: string; label: string };

export default function MobileMenu({
  links, children,
}: {
  links: NavLink[];
  /** Trailing items after a separator — sign in/out, whatever the caller needs. */
  children?: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Open menu"
        // 44px target, 20px glyph. `h-9 w-9` is 36x36 and sits outside the
        // shared `.btn` floor, so it never picked up the coarse-pointer
        // override that takes `.btn-sm` back to 44px. The target grows and
        // the icon does not — a bigger drawing is not the fix.
        className="grid h-11 w-11 place-items-center rounded-lg border border-input text-foreground transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <Menu className="h-5 w-5" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {links.map((l) => (
          <DropdownMenuItem key={l.href} asChild>
            <Link href={l.href}>{l.label}</Link>
          </DropdownMenuItem>
        ))}
        {children && (
          <>
            <DropdownMenuSeparator />
            {children}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
