/**
 * Feature: Admin is internal staff only, granted never self-registered.
 *
 * Covers the @p1 @smoke scenario. This is an absence proof, so it is written to
 * fail loudly if a future sprint adds a self-service admin path: the probe list
 * covers the plausible names, and the self-request endpoint is exercised for
 * real rather than assumed to reject.
 */
import { Then, When } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { createLearner, currentActor, signIn } from "../support/actors";
import * as db from "../support/db";
import { MentorPoolWorld } from "../support/world";
import type { HttpMethod } from "../support/world";

/**
 * Paths a self-service admin route would plausibly occupy. Both an API route
 * and a page count: either would be a way in.
 */
const CANDIDATE_PATHS = [
  "/api/register/admin",
  "/api/admin/register",
  "/api/admin/signup",
  "/api/auth/register-admin",
  "/api/roles/request/admin",
  "/join/admin",
  "/admin/register",
  "/admin/signup",
  "/register/admin",
];

When("I look for a public admin registration endpoint", async function (this: MentorPoolWorld) {
  // Authenticated, because a 401 everywhere would prove nothing about whether
  // the route exists. A signed-in learner is the realistic attacker here.
  const actor = await createLearner(this);
  await signIn(this, actor);

  this.probes = [];
  const methods: HttpMethod[] = ["GET", "POST"];
  for (const path of CANDIDATE_PATHS) {
    for (const method of methods) {
      const response = await this.api(method, path, method === "POST" ? {} : undefined);
      this.probes.push({ method, path, status: response.status });
    }
  }

  // The one self-service role endpoint that does exist must refuse "admin".
  await this.api("POST", "/api/roles/request", { role: "admin" });
});

Then("no such route exists", async function (this: MentorPoolWorld) {
  const reachable = this.probes.filter((p) => p.status !== 404 && p.status !== 405);
  expect(
    reachable,
    `these paths answered something other than 404/405: ${JSON.stringify(reachable)}`
  ).toEqual([]);

  // The last call in the When step: requesting the admin role by name.
  const { status } = this.lastResponse();
  expect(status, "requesting role=admin must be rejected at the boundary").toBe(422);

  const actor = currentActor(this);
  const memberships = await db.getMemberships(actor.userId);
  expect(
    memberships.some((m) => m.role === "admin"),
    `no admin membership may exist. Found: ${JSON.stringify(memberships)}`
  ).toBe(false);

  // Nor may the attempt have produced a grant audit trail.
  const audits = await db.findAuditRows({ action: "role.granted", actorId: actor.userId });
  expect(audits, "no role.granted audit row may be written").toEqual([]);
});
