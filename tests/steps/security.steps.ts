/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Scenario: A forged role cookie grants nothing
 * ═══════════════════════════════════════════════════════════════════════
 *  The active_role cookie is a performance hint. Every guard re-reads
 *  role_memberships, so tampering with it must buy nothing at all.
 *
 *  A 403 on its own is weak evidence — it is also what you get if the cookie
 *  never arrived, or if the session was never established. So this scenario
 *  proves four things, not one:
 *
 *    1. The tampered cookie really was sent. The Cookie header on the outgoing
 *       request is captured and asserted, so the test cannot pass vacuously.
 *    2. The caller really was authenticated as a learner, not anonymous —
 *       otherwise the 403 would be a 401 in disguise.
 *    3. Reads AND mutations are refused, not just the read named in the feature.
 *    4. Nothing changed: no admin membership appeared and no audit row was
 *       written. A guard that denies the response but performs the write is
 *       still a breach.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { When } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { currentActor } from "../support/actors";
import * as db from "../support/db";
import { env } from "../support/env";
import { MentorPoolWorld } from "../support/world";
import type { MePayload } from "../support/types";

const ADMIN_READ = "/api/admin/flags";

When(
  "I forge the {string} cookie to {string}",
  async function (this: MentorPoolWorld, cookieName: string, forgedValue: string) {
    // Control: the endpoint is already refused before any tampering, and the
    // caller is a real authenticated learner rather than an anonymous visitor.
    const control = await this.api("GET", ADMIN_READ);
    expect(control.status, `control read of ${ADMIN_READ}: ${control.raw}`).toBe(403);

    const me = await this.api("GET", "/api/me");
    expect(me.status, "the forger must be genuinely signed in").toBe(200);
    expect(this.lastData<MePayload>().activeRole, "starts as a learner").toBe("learner");

    await this.context.addCookies([
      {
        name: cookieName,
        value: forgedValue,
        url: env.baseUrl,
        httpOnly: false,
        secure: env.baseUrl.startsWith("https://"),
        sameSite: "Lax",
      },
    ]);

    const planted = (await this.context.cookies()).find((c) => c.name === cookieName);
    expect(planted?.value, `${cookieName} should now be forged in the jar`).toBe(forgedValue);
  }
);

When("I request an admin-only endpoint", async function (this: MentorPoolWorld) {
  const actor = currentActor(this);

  // If the guard IS broken, the attempted toggle below would really flip the
  // vertical. Record its state first so teardown puts it back and the failure
  // stays contained to this scenario.
  const before = await db.getVertical("gate");
  if (before) this.verticalsToRestore.set("gate", before.enabled);

  // Mutations, not just the read: a guard could plausibly protect the list and
  // leak the toggle.
  const toggle = await this.api("PATCH", ADMIN_READ, {
    scope: "vertical",
    key: "gate",
    enabled: true,
    reason: "forged cookie attempt",
  });
  expect(toggle.status, `forged toggle must be refused: ${toggle.raw}`).toBe(403);

  const grant = await this.api("POST", "/api/admin/roles/grant", {
    userId: actor.userId,
    role: "admin",
    reason: "forged cookie attempt",
  });
  expect(grant.status, `forged grant must be refused: ${grant.raw}`).toBe(403);

  // The hint is ignored, not obeyed: the resolved role is still the held one.
  await this.api("GET", "/api/me");
  const me = this.lastData<MePayload>();
  expect(me.activeRole, "a forged hint must not become the active role").toBe("learner");
  expect(me.roles.map((r) => r.role), "no admin membership may be reported").not.toContain("admin");

  // Nothing was written.
  const memberships = await db.getMemberships(actor.userId);
  expect(
    memberships.some((m) => m.role === "admin"),
    `no admin membership may exist: ${JSON.stringify(memberships)}`
  ).toBe(false);

  const grantAudits = await db.findAuditRows({ actorId: actor.userId, action: "role.granted" });
  expect(grantAudits, "a refused grant must not be audited as granted").toEqual([]);

  const gate = await db.getVertical("gate");
  expect(gate?.enabled, "the forged toggle must not have flipped the vertical").toBe(false);

  // The UI half: with the forged cookie in place, the admin console must still
  // refuse to render its contents.
  await this.open("/admin/flags");
  await expect(
    this.page.getByRole("heading", { name: /admin access required/i }),
    "the admin console must deny a forged admin"
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    this.page.getByRole("heading", { name: /feature flags/i }),
    "the console's contents must not render"
  ).toHaveCount(0);

  // The canonical call the scenario's Then steps assert on, issued from the
  // page so the headers the browser really sent can be inspected.
  await this.open("/");
  const response = await this.apiFromPage("GET", ADMIN_READ);

  const sent = response.requestHeaders?.["cookie"];
  expect(sent, "no Cookie header was sent — this test would prove nothing").toBeDefined();

  const cookieHeader = sent ?? "";
  expect(
    cookieHeader,
    `the forged cookie must reach the server, otherwise the 403 proves nothing. ` +
      `Sent: ${cookieHeader}`
  ).toContain("active_role=admin");
  expect(
    cookieHeader,
    "the session cookie must also have been sent, or this is a 401 wearing a 403's clothes"
  ).toMatch(/sb-.*auth-token/);
});
