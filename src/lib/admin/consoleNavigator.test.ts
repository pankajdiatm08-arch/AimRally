import { describe, expect, it } from "vitest";
import type { AdminConsoleGroup } from "./consoles";
import {
  ADMIN_CONSOLE_NAVIGATOR_MAX_FAVOURITES,
  EMPTY_ADMIN_CONSOLE_NAVIGATOR_STATE,
  adminConsoleCount,
  consolesForHrefs,
  filterAdminConsoleGroups,
  normalizeAdminConsoleNavigatorState,
  recordAdminConsoleVisit,
  toggleAdminConsoleFavourite,
} from "./consoleNavigator";

const groups: AdminConsoleGroup[] = [
  {
    title: "Money",
    blurb: "Funds, refunds and charges.",
    consoles: [
      { href: "/admin/payouts", label: "Release payouts", hint: "Held funds" },
      { href: "/admin/refunds", label: "Refund controls", hint: "Refund rules" },
    ],
  },
  {
    title: "Trust and safety",
    blurb: "Human review work.",
    consoles: [
      { href: "/admin/verifications", label: "Verifications", hint: "Credential review" },
    ],
  },
];

const hrefs = groups.flatMap((group) => group.consoles.map((console) => console.href));

describe("admin console navigator state", () => {
  it("forgets malformed, duplicate and no-longer-visible browser values", () => {
    expect(normalizeAdminConsoleNavigatorState({
      favourites: ["/admin/payouts", "/admin/payouts", "/admin/nope", 42],
      recent: "not an array",
    }, hrefs)).toEqual({
      favourites: ["/admin/payouts"],
      recent: [],
    });
  });

  it("pins and unpins only destinations from the shared registry", () => {
    const pinned = toggleAdminConsoleFavourite(
      EMPTY_ADMIN_CONSOLE_NAVIGATOR_STATE,
      "/admin/payouts",
      hrefs,
    );
    expect(pinned.favourites).toEqual(["/admin/payouts"]);
    expect(toggleAdminConsoleFavourite(pinned, "/admin/payouts", hrefs).favourites).toEqual([]);
    expect(toggleAdminConsoleFavourite(pinned, "/admin/nope", hrefs)).toEqual(pinned);
  });

  it("caps favourites and records the most recently opened destination first", () => {
    const extendedHrefs = Array.from(
      { length: ADMIN_CONSOLE_NAVIGATOR_MAX_FAVOURITES + 2 },
      (_, index) => "/admin/tool-" + index,
    );
    let state = EMPTY_ADMIN_CONSOLE_NAVIGATOR_STATE;
    for (const href of extendedHrefs) state = toggleAdminConsoleFavourite(state, href, extendedHrefs);
    expect(state.favourites).toHaveLength(ADMIN_CONSOLE_NAVIGATOR_MAX_FAVOURITES);
    expect(state.favourites[0]).toBe("/admin/tool-9");

    let recent = EMPTY_ADMIN_CONSOLE_NAVIGATOR_STATE;
    for (const href of hrefs) recent = recordAdminConsoleVisit(recent, href, hrefs);
    recent = recordAdminConsoleVisit(recent, "/admin/payouts", hrefs);
    expect(recent.recent).toEqual(["/admin/payouts", "/admin/verifications", "/admin/refunds"]);
  });
});

describe("admin console navigator search", () => {
  it("searches the one shared registry by label, hint, route and group", () => {
    expect(filterAdminConsoleGroups(groups, "credential")[0]?.consoles.map((item) => item.href))
      .toEqual(["/admin/verifications"]);
    expect(filterAdminConsoleGroups(groups, "money")[0]?.consoles.map((item) => item.href))
      .toEqual(["/admin/payouts", "/admin/refunds"]);
    expect(filterAdminConsoleGroups(groups, "/admin/refunds")[0]?.consoles.map((item) => item.href))
      .toEqual(["/admin/refunds"]);
  });

  it("keeps original grouping when no search is active and resolves shortcuts in saved order", () => {
    expect(filterAdminConsoleGroups(groups, "")).toEqual(groups);
    expect(adminConsoleCount(groups)).toBe(3);
    expect(consolesForHrefs(groups, ["/admin/verifications", "/admin/payouts"]).map((item) => item.label))
      .toEqual(["Verifications", "Release payouts"]);
  });
});
