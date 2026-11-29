/**
 * Feature: Role switching and guards.
 *
 * Covers the two @p1 @smoke scenarios. The forged-cookie scenario shares the
 * "I hold only the role" step defined here and is asserted in security.steps.ts.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { addRole, createLearner, currentActor, signIn } from "../support/actors";
import * as db from "../support/db";
import { ACTIVE_ROLE_COOKIE, roleSwitcherTrigger } from "../support/ui";
import { MentorPoolWorld } from "../support/world";
import type { MePayload, Role } from "../support/types";

Given("I hold only the role {string}", async function (this: MentorPoolWorld, role: string) {
  if (role !== "learner") {
    // Every other single-role shape needs a revocation this step does not do;
    // failing is better than arranging something the scenario did not ask for.
    throw new Error(`unsupported single-role arrangement "${role}" — extend this step first`);
  }

  const actor = await createLearner(this);
  await signIn(this, actor);

  const memberships = await db.getMemberships(actor.userId);
  expect(
    memberships.map((m) => `${m.role}:${m.status}`),
    "arrangement: exactly one active learner membership"
  ).toEqual(["learner:active"]);
});

Given(
  "I hold {string} and {string}, both active",
  async function (this: MentorPoolWorld, first: string, second: string) {
    const actor = await createLearner(this);
    for (const role of [first, second]) {
      await addRole(actor.userId, role as Role, "active");
    }
    await signIn(this, actor);

    const active = (await db.getMemberships(actor.userId))
      .filter((m) => m.status === "active")
      .map((m) => m.role)
      .sort();
    expect(active, "arrangement: both roles active").toEqual([first, second].sort());

    // Pin the starting role through the real switch endpoint. Without this the
    // active role would be whichever membership the database returned first,
    // and the following "my active role is ..." assertion would be a coin toss.
    const response = await this.api("POST", "/api/roles/switch", { role: first });
    expect(response.status, `switch to ${first} failed: ${response.raw}`).toBe(200);
  }
);

When("I open any page", async function (this: MentorPoolWorld) {
  await this.open("/");
});

Then("no role switcher is rendered", async function (this: MentorPoolWorld) {
  const page = this.page;

  /**
   * Prove the page rendered as an authenticated visitor first. A signed-out
   * page has no switcher either, and would pass this scenario vacuously.
   *
   * !!  ASSERT THE SIGNED-IN MARKER, NOT THE ABSENCE OF A "SIGN IN" LINK.
   *
   *     This used to be `getByRole("link", {name: "Sign in"}).toHaveCount(0)`
   *     and it failed — correctly, as it turned out, but for a reason it was
   *     not testing: `SiteFooter` rendered "Sign in" UNCONDITIONALLY, so a
   *     signed-in learner got that link in the footer of every page. The
   *     product half of that is fixed too.
   *
   *     Absence of a link is a weak proxy for authentication either way: any
   *     new "Sign in to do X" prompt anywhere on the page would break it
   *     again, and a page that failed to render at all would satisfy it. The
   *     sign-out control only exists for somebody signed in, so assert that.
   */
  await expect(
    page.getByRole("button", { name: /sign out/i }).or(page.getByRole("link", { name: /sign out/i })),
    "should be signed in, so a sign-out control is present"
  ).toHaveCount(1);
  /**
   * !!  SCOPED TO THE HEADER. `getByRole("link", {name: "Discover"})` matches
   *     TWO links — the header nav and the footer's "Explore" column — so it
   *     failed on Playwright's strict mode, reported as "shell rendered"
   *     against a shell that had rendered perfectly.
   *
   *     Scoping is better than `.first()` here: the claim being made is "the
   *     signed-in header rendered", and the footer renders either way.
   */
  await expect(
    page.locator("header").getByRole("link", { name: "Discover" }),
    "the signed-in header should have rendered",
  ).toBeVisible();

  await expect(roleSwitcherTrigger(page), "single-role users see no switcher").toHaveCount(0);
});

When("I switch to {string}", async function (this: MentorPoolWorld, role: string) {
  const page = this.page;

  await this.api("GET", "/api/me");
  this.sessionUserIdBefore = this.lastData<MePayload>().user.id;

  await this.open("/");
  const trigger = roleSwitcherTrigger(page);
  await expect(trigger, "switcher should be present for multi-role users").toBeVisible();
  await trigger.click();

  /**
   * `data-role`, NOT the visible label. `RoleBadge` renders `terms.partner`
   * for the mentor role, so this menu says "Partner" — and matching on
   * /mentor/i found no item at all and reported "element(s) not found", which
   * reads like a broken menu rather than a renamed one. The vocabulary is
   * product copy and is meant to change; the role is not.
   */
  const item = page.locator(`[role="menuitem"][data-role="${role}"]`);
  await expect(item, `menu item for ${role}`).toBeVisible();
  await expect(item, `${role} must be selectable`).toBeEnabled();

  /**
   * !!  WAIT FOR THE SWITCH TO ACTUALLY HAPPEN, NOT JUST FOR THE CLICK.
   *
   *     `await item.click()` resolves when the click is DISPATCHED.
   *     `RoleSwitcher.pick()` then fetches `/api/roles/switch` and navigates,
   *     so the very next step raced it: it read `/api/me` before the server
   *     had set `active_role` and failed with `/api/me activeRole`,
   *     expected "mentor" received "learner".
   *
   *     That reads as "switching does not work". It does — verified directly:
   *     `POST /api/roles/switch` answers
   *     `{activeRole:"mentor", redirectTo:"/mentor"}` and sets the cookie.
   *     The step was simply asking too early.
   *
   *     Waiting on the RESPONSE rather than sleeping means this stays correct
   *     on a slow driver — pglite is several times slower than the mock, which
   *     is exactly the sort of difference a fixed timeout hides until it does
   *     not.
   */
  const [switched] = await Promise.all([
    page.waitForResponse(
      (res) => res.url().includes("/api/roles/switch") && res.request().method() === "POST",
      { timeout: 20_000 },
    ),
    item.click(),
  ]);
  expect(switched.status(), "POST /api/roles/switch").toBe(200);

  // And let the navigation it triggers settle, so the next step reads the
  // page the switch landed on rather than the one it left.
  await page.waitForLoadState("domcontentloaded").catch(() => {});
});

Then("my active role becomes {string}", async function (this: MentorPoolWorld, role: string) {
  const actor = currentActor(this);

  await this.api("GET", "/api/me");
  expect(this.lastData<MePayload>().activeRole, "/api/me activeRole").toBe(role);

  // The hint cookie follows, and the server-side column follows too.
  const cookies = await this.context.cookies();
  const hint = cookies.find((c) => c.name === ACTIVE_ROLE_COOKIE);
  expect(hint?.value, `${ACTIVE_ROLE_COOKIE} cookie`).toBe(role);
  expect((await db.getProfile(actor.userId))?.active_role, "profiles.active_role").toBe(role);
});

Then("I land on {string}", async function (this: MentorPoolWorld, path: string) {
  await expect(this.page, `should land on ${path}`).toHaveURL(
    new RegExp(`${path.replace(/\//g, "\\/")}$`),
    { timeout: 20_000 }
  );
});

Then("the navigation shows mentor items", async function (this: MentorPoolWorld) {
  const page = this.page;

  /**
   * !!  READ THE `aria-label`, NOT THE BADGE TEXT.
   *
   *     This asserted `toContainText(/mentor/i)` on the trigger, which renders
   *     `<RoleBadge>` — whose label is `terms.partner`, i.e. "Partner". So it
   *     could never match, for exactly the reason the menu item could not:
   *     the vocabulary is `terms`-driven product copy.
   *
   *     The accessible name is `Switch role — currently <role>`, built from
   *     the RAW role. It is both what a screen reader announces and stable
   *     against a copy change.
   */
  await expect(
    roleSwitcherTrigger(page),
    "the switcher should report mentor as the current role",
  ).toHaveAttribute("aria-label", /currently mentor/i);

  // And the mentor surface itself rendered, not the access-denied variant that
  // the guard returns when the role is not held.
  await expect(page.getByRole("heading", { name: /your dashboard/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /mentor access needed/i })).toHaveCount(0);
});

Then("my session is unchanged", async function (this: MentorPoolWorld) {
  const before = this.sessionUserIdBefore;
  expect(before, "no user id captured before the switch").toBeDefined();

  const response = await this.api("GET", "/api/me");
  expect(response.status, "session must still be valid").toBe(200);
  expect(this.lastData<MePayload>().user.id, "same identity after switching").toBe(before);

  /**
   * Assert the session cookie still exists, not that its bytes are identical:
   * Supabase may legitimately rotate the token mid-scenario, and "not signed
   * out" is about identity continuity, not byte equality.
   *
   * ⚠️  THE COOKIE'S NAME DEPENDS ON THE DRIVER, AND THIS ONLY KNEW ONE.
   *
   *     It matched `sb-…auth-token` only, so under `DB_DRIVER=pglite` — where
   *     there is no GoTrue and the session is the `mock_uid` + `mock_boot`
   *     pair — it failed with "supabase auth cookie should still be present"
   *     against a session that was perfectly intact. The scenario was fine;
   *     the assertion was describing one environment as though it were the
   *     only one.
   *
   *     Named cookies rather than "any cookie", so a scenario that really did
   *     sign the person out still fails.
   */
  const sessionCookies = (await this.context.cookies()).filter(
    (c) =>
      (c.name.startsWith("sb-") && c.name.includes("auth-token")) ||
      c.name === "mock_uid"
  );
  expect(
    sessionCookies.length,
    "a session cookie should still be present (sb-…auth-token on Supabase, mock_uid on a local driver)"
  ).toBeGreaterThan(0);
});
