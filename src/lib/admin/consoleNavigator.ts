import type { AdminConsole, AdminConsoleGroup } from "./consoles";

/**
 * Browser-only convenience state for the admin directory. It deliberately
 * contains only route paths, is scoped to one signed-in staff member, and
 * never replaces the server-side authorization on each destination.
 */
export const ADMIN_CONSOLE_NAVIGATOR_MAX_FAVOURITES = 8;
export const ADMIN_CONSOLE_NAVIGATOR_MAX_RECENT = 5;

export type AdminConsoleNavigatorState = {
  favourites: string[];
  recent: string[];
};

export const EMPTY_ADMIN_CONSOLE_NAVIGATOR_STATE: AdminConsoleNavigatorState = {
  favourites: [],
  recent: [],
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function allowedSet(allowedHrefs: Iterable<string>): Set<string> {
  return new Set(allowedHrefs);
}

function cleanHrefs(values: readonly string[], allowed: Set<string>, limit: number): string[] {
  const result: string[] = [];
  for (const value of values) {
    if (!allowed.has(value) || result.includes(value)) continue;
    result.push(value);
    if (result.length === limit) break;
  }
  return result;
}

/**
 * A stale browser value must never manufacture a route. This also lets the
 * directory safely forget consoles which are subsequently feature-gated off.
 */
export function normalizeAdminConsoleNavigatorState(
  value: unknown,
  allowedHrefs: Iterable<string>,
): AdminConsoleNavigatorState {
  const stored = record(value);
  const allowed = allowedSet(allowedHrefs);
  return {
    favourites: cleanHrefs(
      strings(stored?.favourites),
      allowed,
      ADMIN_CONSOLE_NAVIGATOR_MAX_FAVOURITES,
    ),
    recent: cleanHrefs(
      strings(stored?.recent),
      allowed,
      ADMIN_CONSOLE_NAVIGATOR_MAX_RECENT,
    ),
  };
}

export function toggleAdminConsoleFavourite(
  state: AdminConsoleNavigatorState,
  href: string,
  allowedHrefs: Iterable<string>,
): AdminConsoleNavigatorState {
  const normalized = normalizeAdminConsoleNavigatorState(state, allowedHrefs);
  const allowed = allowedSet(allowedHrefs);
  if (!allowed.has(href)) return normalized;

  return {
    ...normalized,
    favourites: normalized.favourites.includes(href)
      ? normalized.favourites.filter((item) => item !== href)
      : [href, ...normalized.favourites].slice(0, ADMIN_CONSOLE_NAVIGATOR_MAX_FAVOURITES),
  };
}

export function recordAdminConsoleVisit(
  state: AdminConsoleNavigatorState,
  href: string,
  allowedHrefs: Iterable<string>,
): AdminConsoleNavigatorState {
  const normalized = normalizeAdminConsoleNavigatorState(state, allowedHrefs);
  const allowed = allowedSet(allowedHrefs);
  if (!allowed.has(href)) return normalized;

  return {
    ...normalized,
    recent: [href, ...normalized.recent.filter((item) => item !== href)]
      .slice(0, ADMIN_CONSOLE_NAVIGATOR_MAX_RECENT),
  };
}

export function filterAdminConsoleGroups(
  groups: readonly AdminConsoleGroup[],
  query: string,
): AdminConsoleGroup[] {
  const needle = query.trim().toLocaleLowerCase("en-IN");
  if (needle === "") return [...groups];

  return groups.flatMap((group) => {
    const groupText = [group.title, group.blurb].join(" ").toLocaleLowerCase("en-IN");
    const consoles = group.consoles.filter((console) => {
      const text = [groupText, console.label, console.hint, console.href]
        .join(" ")
        .toLocaleLowerCase("en-IN");
      return text.includes(needle);
    });
    return consoles.length === 0 ? [] : [{ ...group, consoles }];
  });
}

export function adminConsoleCount(groups: readonly AdminConsoleGroup[]): number {
  return groups.reduce((count, group) => count + group.consoles.length, 0);
}

export function consolesForHrefs(
  groups: readonly AdminConsoleGroup[],
  hrefs: readonly string[],
): AdminConsole[] {
  const byHref = new Map(groups.flatMap((group) => group.consoles.map((console) => [console.href, console])));
  return hrefs.flatMap((href) => {
    const console = byHref.get(href);
    return console ? [console] : [];
  });
}
