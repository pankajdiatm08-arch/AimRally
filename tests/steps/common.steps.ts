/**
 * Steps shared across features. Kept in one file so an assertion on the API
 * envelope reads identically in every scenario that makes one.
 */
import { Then } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import * as db from "../support/db";
import { subject } from "../support/subject";
import { MentorPoolWorld } from "../support/world";
import type { MePayload, Role } from "../support/types";

Then("the response status is {int}", function (this: MentorPoolWorld, expected: number) {
  const { status, body } = this.lastResponse();
  expect(
    status,
    `expected HTTP ${expected} but got ${status} with body ${JSON.stringify(body)}`
  ).toBe(expected);
});

Then("the error code is {string}", function (this: MentorPoolWorld, expected: string) {
  const error = this.lastError();
  expect(error.error.code, `error envelope was ${JSON.stringify(error)}`).toBe(expected);
});

/**
 * Used as a Then by the signup scenario and as a Given by the switching one.
 * Cucumber keeps a single step registry, so this is one definition serving both,
 * and it is an assertion in either position — the switching scenario arranges
 * its starting role in the preceding Given.
 */
Then("my active role is {string}", async function (this: MentorPoolWorld, role: string) {
  const who = await subject(this);

  const profile = await db.getProfile(who.userId);
  expect(profile?.active_role, "profiles.active_role").toBe(role);

  // active_role is a UI hint; the authority is the membership set. Assert both,
  // so this cannot pass on the hint alone.
  const active = (await db.getMemberships(who.userId))
    .filter((m) => m.status === "active")
    .map((m) => m.role);
  expect(active, "active memberships must actually include it").toContain(role as Role);

  if (who.hasSession) {
    await this.api("GET", "/api/me");
    expect(this.lastData<MePayload>().activeRole, "/api/me activeRole").toBe(role);
  }
});
