"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type ExploreLink = {
  href: string;
  label: string;
  description: string;
  group: "Learn" | "Trust and proof" | "Community" | "Institutions";
};

const GROUPS: ExploreLink["group"][] = ["Learn", "Trust and proof", "Community", "Institutions"];

export default function DesktopExploreMenu({ links }: { links: ExploreLink[] }) {
  if (!links.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-semibold text-foreground transition hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
        Explore <ChevronDown className="h-3.5 w-3.5" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[34rem] max-w-[calc(100vw-2rem)] p-2">
        <div className="grid gap-1 sm:grid-cols-2">
          {GROUPS.map((group, groupIndex) => {
            const items = links.filter((item) => item.group === group);
            if (!items.length) return null;
            return (
              <div key={group} className="rounded-xl p-1">
                {/* The eyebrow's values spelled out, not `.eyebrow` itself:
                    the primitive's own `text-sm font-semibold` are utilities
                    and would outrank a component class. */}
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                  {group}
                </DropdownMenuLabel>
                {items.map((item) => (
                  <DropdownMenuItem key={item.href} asChild className="items-start rounded-lg p-3">
                    <Link href={item.href}>
                      <span className="block text-sm font-bold text-foreground">{item.label}</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{item.description}</span>
                    </Link>
                  </DropdownMenuItem>
                ))}
                {groupIndex === 1 && <DropdownMenuSeparator className="sm:hidden" />}
              </div>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
