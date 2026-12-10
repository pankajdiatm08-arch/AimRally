"use client";

import Link from "next/link";
import { Clock3, Search, Star, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { AdminConsole, AdminConsoleGroup } from "@/lib/admin/consoles";
import {
  EMPTY_ADMIN_CONSOLE_NAVIGATOR_STATE,
  adminConsoleCount,
  consolesForHrefs,
  filterAdminConsoleGroups,
  normalizeAdminConsoleNavigatorState,
  recordAdminConsoleVisit,
  toggleAdminConsoleFavourite,
  type AdminConsoleNavigatorState,
} from "@/lib/admin/consoleNavigator";

type Props = {
  groups: AdminConsoleGroup[];
  enabled: boolean;
  userId: string;
};

const storagePrefix = "mp.admin-console-navigator.v1:";

function storageKey(userId: string): string {
  return storagePrefix + userId;
}

function ConsoleShortcut({
  console,
  onVisit,
}: {
  console: AdminConsole;
  onVisit: (href: string) => void;
}) {
  return (
    <Link
      href={console.href}
      onClick={() => onVisit(console.href)}
      className="inline-flex min-h-11 items-center rounded-xl border border-input bg-background px-3 text-sm font-semibold text-foreground transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      {console.label}
    </Link>
  );
}

function ConsoleGroups({
  groups,
  className,
  favourites = [],
  onToggleFavourite,
  onVisit,
}: {
  groups: readonly AdminConsoleGroup[];
  className: string;
  favourites?: readonly string[];
  onToggleFavourite?: (href: string) => void;
  onVisit?: (href: string) => void;
}) {
  return (
    <div className={className}>
      {groups.map((group) => (
        <section key={group.title} className="surface-section">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-bold">{group.title}</h2>
            <p className="text-xs text-muted-foreground">
              {group.consoles.length} {group.consoles.length === 1 ? "screen" : "screens"}
            </p>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{group.blurb}</p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {group.consoles.map((console) => {
              const favourite = favourites.includes(console.href);
              if (!onToggleFavourite) {
                return (
                  <Link key={console.href} href={console.href} className="card-interactive group p-4">
                    <p className="font-bold leading-snug transition group-hover:text-primary">{console.label}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{console.hint}</p>
                    <p className="mt-2 font-mono text-[11px] text-muted-foreground">{console.href}</p>
                  </Link>
                );
              }

              return (
                <article key={console.href} className="card-interactive group relative p-4">
                  <Link
                    href={console.href}
                    onClick={() => onVisit?.(console.href)}
                    className="block pr-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    <p className="font-bold leading-snug transition group-hover:text-primary">{console.label}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{console.hint}</p>
                    <p className="mt-2 font-mono text-[11px] text-muted-foreground">{console.href}</p>
                  </Link>
                  <button
                    type="button"
                    aria-label={favourite ? "Remove " + console.label + " from favourites" : "Add " + console.label + " to favourites"}
                    aria-pressed={favourite}
                    onClick={() => onToggleFavourite(console.href)}
                    className={favourite
                      ? "absolute right-3 top-3 grid h-11 w-11 place-items-center rounded-xl border border-primary bg-primary/10 text-primary transition hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                      : "absolute right-3 top-3 grid h-11 w-11 place-items-center rounded-xl border border-input bg-background text-muted-foreground transition hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"}
                  >
                    <Star className={favourite ? "h-4 w-4 fill-current" : "h-4 w-4"} aria-hidden />
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export default function AdminConsoleDirectory({ groups, enabled, userId }: Props) {
  const allowedHrefs = useMemo(
    () => groups.flatMap((group) => group.consoles.map((console) => console.href)),
    [groups],
  );
  const allowedKey = allowedHrefs.join("|");
  const key = storageKey(userId);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<AdminConsoleNavigatorState>(EMPTY_ADMIN_CONSOLE_NAVIGATOR_STATE);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setReady(false);
      return;
    }
    try {
      const raw = window.localStorage.getItem(key);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      setState(normalizeAdminConsoleNavigatorState(parsed, allowedHrefs));
    } catch {
      setState(EMPTY_ADMIN_CONSOLE_NAVIGATOR_STATE);
    }
    setReady(true);
  }, [allowedHrefs, allowedKey, enabled, key]);

  function save(next: AdminConsoleNavigatorState) {
    setState(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Private mode or a full browser store: shortcuts simply remain local
      // to this visit. Navigation and authorization are unaffected.
    }
  }

  function toggleFavourite(href: string) {
    save(toggleAdminConsoleFavourite(state, href, allowedHrefs));
  }

  function recordVisit(href: string) {
    save(recordAdminConsoleVisit(state, href, allowedHrefs));
  }

  if (!enabled) {
    return <ConsoleGroups groups={groups} className="mt-8 space-y-6" />;
  }

  const visibleGroups = filterAdminConsoleGroups(groups, query);
  const matchCount = adminConsoleCount(visibleGroups);
  const favouriteConsoles = consolesForHrefs(groups, state.favourites);
  const recentConsoles = consolesForHrefs(groups, state.recent);

  return (
    <>
      <section className="surface-section mt-6" aria-labelledby="admin-navigator-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Quick access</p>
            <h2 id="admin-navigator-heading" className="mt-1 text-xl font-bold">Find a staff tool</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Search every available console, then pin the few you use most.
            </p>
          </div>
        </div>

        <form role="search" className="relative mt-4" onSubmit={(event) => event.preventDefault()}>
          <label htmlFor="admin-console-search" className="sr-only">Search staff tools</label>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            id="admin-console-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="input min-h-11 w-full pl-10 pr-11"
            placeholder="Search payouts, verification, refunds…"
            autoComplete="off"
          />
          {query !== "" && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear staff tool search"
              className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </form>

        {ready && (favouriteConsoles.length > 0 || recentConsoles.length > 0) && (
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            {favouriteConsoles.length > 0 && (
              <div>
                <div className="flex items-center gap-2">
                  <Star className="h-4 w-4 text-primary" aria-hidden />
                  <h3 className="text-sm font-bold">Favourites</h3>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {favouriteConsoles.map((console) => (
                    <ConsoleShortcut key={console.href} console={console} onVisit={recordVisit} />
                  ))}
                </div>
              </div>
            )}
            {recentConsoles.length > 0 && (
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock3 className="h-4 w-4 text-primary" aria-hidden />
                    <h3 className="text-sm font-bold">Recent</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => save({ ...state, recent: [] })}
                    className="text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    Clear
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {recentConsoles.map((console) => (
                    <ConsoleShortcut key={console.href} console={console} onVisit={recordVisit} />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {ready && favouriteConsoles.length === 0 && recentConsoles.length === 0 && (
          <p className="mt-4 text-sm text-muted-foreground">
            Pin a console with its star. Recently opened tools will appear here on this device.
          </p>
        )}
      </section>

      {query !== "" && (
        <p className="mt-5 text-sm text-muted-foreground" role="status">
          {matchCount === 0 ? "No staff tools match that search." : matchCount + (matchCount === 1 ? " matching staff tool." : " matching staff tools.")}
        </p>
      )}
      <div className="mt-6 max-h-[calc(100vh-18rem)] min-h-0 overflow-y-auto overscroll-contain pr-1">
        <ConsoleGroups
          groups={visibleGroups}
          className="space-y-6"
          favourites={state.favourites}
          onToggleFavourite={toggleFavourite}
          onVisit={recordVisit}
        />
      </div>
    </>
  );
}
