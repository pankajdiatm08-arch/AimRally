/**
 * Shared locators and UI constants.
 *
 * Locators live here rather than inline so a markup change is a one-line fix
 * across the suite.
 *
 * These target semantics, not styling: the switcher is found by its ARIA
 * popup contract rather than a class name. If the team would rather pin it
 * harder, add data-testid="role-switcher" to the trigger in
 * src/components/identity/RoleSwitcher.tsx and change the one line below —
 * no test file needs to know.
 */
import type { Locator, Page } from "@playwright/test";

/** Mirrors ACTIVE_ROLE_COOKIE in src/lib/auth/guards.ts. */
export const ACTIVE_ROLE_COOKIE = "active_role";

/**
 * The role switcher's trigger button in the header.
 *
 * ⚠️  `button[aria-haspopup="menu"]` MATCHED FOUR BUTTONS AND FAILED ON ALL
 *     OF THEM. Explore, this switcher, its compact twin and "Open menu" all
 *     open Radix menus, so every role-switching scenario died on Playwright's
 *     strict-mode violation — a message about four elements, which reads like
 *     a duplicate-render bug and is really just an over-broad selector.
 *
 * ⚠️  AND `:visible` IS NOT OPTIONAL HERE. `layout.tsx` renders `RoleSwitcher`
 *     TWICE — once for the wide header, once compact — and hides one by
 *     viewport. Both are in the DOM at every width, so matching on the
 *     attribute alone still returns two and strict mode still refuses. The
 *     one the user can actually click is the visible one, which is also the
 *     only one a test should be asserting about.
 *
 * `data-role-switcher` rather than the accessible name on purpose: the button
 * IS now properly named ("Switch role — currently learner", which a screen
 * reader needs), but that wording is `terms`-driven and may legitimately
 * change, and a test should not break when copy is retuned.
 */
export function roleSwitcherTrigger(page: Page): Locator {
  return page.locator("[data-role-switcher]:visible");
}

/** An interest chip on /join/learner. Chips carry aria-pressed. */
export function interestChips(page: Page): Locator {
  return page.locator("button[aria-pressed]");
}

export function interestChip(page: Page, label: string): Locator {
  return interestChips(page).filter({ hasText: label });
}
