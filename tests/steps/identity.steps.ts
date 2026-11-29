/**
 * Feature: Unified identity with role memberships.
 *
 * Covers the two @p1 @smoke scenarios: automatic learner membership on signup,
 * and one identity accumulating a second role without losing learner history.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { createAdmin, createLearner, currentActor, signIn, signUp } from "../support/actors";
import * as db from "../support/db";
import { env } from "../support/env";
import { MentorPoolWorld } from "../support/world";
import type { MePayload, MembershipStatus } from "../support/types";

/* ── New signup becomes a learner automatically ──────────────────────── */

Given("no account exists for {string}", async function (this: MentorPoolWorld, literal: string) {
  // The feature names a fixed address. A fixed address shared across runs and
  // parallel workers is a contention bug, so it is mapped to a run-scoped
  // equivalent that keeps the local part recognisable in the QA project.
  const localPart = literal.split("@")[0] ?? "actor";
  const email = `${localPart}+${env.runId}@${env.actorEmailDomain}`;
  this.signupEmail = email;

  // Genuinely ensure absence rather than assuming it.
  const existing = await db.findProfileByEmail(email);
  if (existing) await db.deleteAuthUser(existing.id);

  expect(await db.findProfileByEmail(email), `${email} should not exist yet`).toBeNull();
});

When("I sign up with that email", async function (this: MentorPoolWorld) {
  const email = requireSignupEmail(this);
  await signUp(this, email);
});

Then("a profile is created", async function (this: MentorPoolWorld) {
  const email = requireSignupEmail(this);
  const profile = await db.findProfileByEmail(email);
  expect(profile, `no profiles row for ${email}`).not.toBeNull();
  expect(profile?.email?.toLowerCase()).toBe(email.toLowerCase());
});

Then(
  "I hold the role {string} with status {string}",
  async function (this: MentorPoolWorld, role: string, status: string) {
    const memberships = await db.getMemberships(await signedUpUserId(this));
    const match = memberships.find((m) => m.role === role);
    expect(match, `no ${role} membership. Found: ${JSON.stringify(memberships)}`).toBeDefined();
    expect(match?.status).toBe(status as MembershipStatus);
  }
);

Then("a learner profile row exists", async function (this: MentorPoolWorld) {
  const learner = await db.getLearnerProfile(await signedUpUserId(this));
  expect(learner, "no learner_profiles row").not.toBeNull();
});

// "my active role is {string}" lives in common.steps.ts: the switching feature
// uses the same sentence as a Given, and Cucumber has one step registry.

Then("I hold no other role", async function (this: MentorPoolWorld) {
  const memberships = await db.getMemberships(await signedUpUserId(this));
  expect(
    memberships.map((m) => `${m.role}:${m.status}`).sort(),
    "a new signup must hold exactly one membership"
  ).toEqual(["learner:active"]);
});

/* ── One identity, two roles, history preserved ──────────────────────── */

Given(
  "I am a learner with interests {string} and {string}",
  async function (this: MentorPoolWorld, first: string, second: string) {
    const actor = await createLearner(this);
    await signIn(this, actor);
    this.interests = [first, second];

    // Both must be live verticals, or registration would rightly reject them
    // and the scenario would fail for the wrong reason.
    for (const key of this.interests) {
      const vertical = await db.getVertical(key);
      expect(vertical?.enabled, `vertical "${key}" must be enabled for this scenario`).toBe(true);
    }
  }
);

Given(
  "my learner profile records education stage {string}",
  async function (this: MentorPoolWorld, stage: string) {
    const actor = currentActor(this);
    const interests = this.interests ?? [];

    /**
     * Arranged through the real registration endpoint rather than a direct
     * insert: this is the path that must preserve history later.
     *
     * ⚠️  THE LEARNING FOCUS IS REQUIRED BY THE SERVICE, NOT BY THE SCHEMA.
     *
     *     `learnerRegistrationSchema` marks `primaryVerticalKey`,
     *     `currentLevel` and `currentGoalCode` `.optional()`, so a request
     *     without them parses cleanly and is then refused at runtime with
     *     `422 ONBOARDING_REQUIRED — "Choose your main field, current level
     *     and target goal"`. This step predated that requirement and had been
     *     failing for it, which reads like a broken identity model and is in
     *     fact a stale fixture.
     *
     *     Sent from `interests` rather than hard-coded, so the focus always
     *     agrees with the interests the scenario declared — a mismatch would
     *     be a different, more confusing failure.
     */
    const primaryVerticalKey = interests[0];
    const currentGoalCode = "exam";

    /**
     * ⚠️  AND THE ADAPTIVE QUESTIONS FOR THAT (vertical, goal) PAIR TOO.
     *
     *     Supplying the focus alone moves the refusal on to
     *     `ONBOARDING_ANSWER_REQUIRED` — the questions are DATA, fetched for
     *     the chosen pair, so which ones are required is not knowable from
     *     this file. Answering them is asked for here the same way the UI
     *     asks: fetch the config, then answer whatever came back as required.
     *
     *     Deliberately generic rather than a hard-coded list of keys. The set
     *     comes from `onboarding.questions` in the database and an admin can
     *     add one, at which point a hard-coded fixture would start failing for
     *     a reason that has nothing to do with identity.
     */
    const config = await this.api(
      "GET",
      `/api/onboarding/config?vertical=${encodeURIComponent(primaryVerticalKey ?? "")}&goal=${currentGoalCode}`
    );
    type Question = {
      key: string;
      answerType: "text" | "single_select" | "multi_select" | "boolean";
      required: boolean;
      options: string[];
    };
    /**
     * `ApiEnvelope` is a union of success and error, so `.data` needs
     * narrowing rather than an optional chain — an error body has no `data`
     * at all. Cast through `unknown` once, here, rather than loosening the
     * envelope type for every other caller.
     */
    const body = config.body as unknown as { data?: { questions?: Question[] } };
    const questions = body?.data?.questions ?? [];
    const onboardingAnswers: Record<string, unknown> = {};
    for (const q of questions) {
      if (!q.required) continue;
      if (q.answerType === "boolean") onboardingAnswers[q.key] = true;
      else if (q.answerType === "multi_select") onboardingAnswers[q.key] = q.options.slice(0, 1);
      else if (q.answerType === "single_select") onboardingAnswers[q.key] = q.options[0];
      else onboardingAnswers[q.key] = "Scenario fixture";
    }

    const response = await this.api("POST", "/api/register/learner", {
      fullName: "History Preserved",
      educationStage: stage,
      interests: interests.map((verticalKey) => ({ verticalKey })),
      preferredLanguage: "hi",
      timezone: "Asia/Kolkata",
      primaryVerticalKey,
      currentLevel: 2,
      currentGoalCode,
      onboardingAnswers,
    });
    expect(
      response.status,
      `learner registration failed: ${JSON.stringify(response.body)}`
    ).toBe(201);

    const learner = await db.getLearnerProfile(actor.userId);
    expect(learner?.education_stage).toBe(stage);
    expect(
      (await db.getLearnerInterests(actor.userId)).map((i) => i.vertical_key).sort()
    ).toEqual([...interests].sort());
  }
);

When("my mentor verification is approved", async function (this: MentorPoolWorld) {
  const learner = currentActor(this);

  // Approval is an admin action through the real grant endpoint. Signing in as
  // the admin replaces the session, so the learner is restored afterwards.
  const admin = await createAdmin(this);
  await signIn(this, admin);

  const response = await this.api("POST", "/api/admin/roles/grant", {
    userId: learner.userId,
    role: "mentor",
    reason: "verified offline at BHU",
  });
  expect(response.status, `grant failed: ${JSON.stringify(response.body)}`).toBe(200);

  await signIn(this, learner);
});

Then(
  "I hold both {string} and {string} with status {string}",
  async function (this: MentorPoolWorld, first: string, second: string, status: string) {
    const actor = currentActor(this);
    const memberships = await db.getMemberships(actor.userId);

    for (const role of [first, second]) {
      const match = memberships.find((m) => m.role === role);
      expect(match, `no ${role} membership in ${JSON.stringify(memberships)}`).toBeDefined();
      expect(match?.status, `${role} status`).toBe(status as MembershipStatus);
    }

    // The API the UI reads must agree with the table.
    const me = await this.api("GET", "/api/me");
    expect(me.status).toBe(200);
    const payload = this.lastData<MePayload>();
    const held = payload.roles.filter((r) => r.status === status).map((r) => r.role).sort();
    expect(held).toEqual([first, second].sort());
  }
);

Then(
  "my learner interests are still {string} and {string}",
  async function (this: MentorPoolWorld, first: string, second: string) {
    const interests = await db.getLearnerInterests(currentActor(this).userId);
    expect(interests.map((i) => i.vertical_key).sort()).toEqual([first, second].sort());
  }
);

Then("my education stage is still {string}", async function (this: MentorPoolWorld, stage: string) {
  const learner = await db.getLearnerProfile(currentActor(this).userId);
  expect(learner?.education_stage).toBe(stage);
});

Then("I have only one login", async function (this: MentorPoolWorld) {
  const actor = currentActor(this);

  // One auth user, one profile, and every membership hanging off that same id.
  expect(await db.countAuthUsersWithEmail(actor.email), "auth users").toBe(1);

  const profile = await db.findProfileByEmail(actor.email);
  expect(profile?.id, "profile id must match the auth user").toBe(actor.userId);

  const memberships = await db.getMemberships(actor.userId);
  expect(memberships.length).toBeGreaterThan(1);
  expect(
    memberships.every((m) => m.user_id === actor.userId),
    "all memberships belong to one identity"
  ).toBe(true);
});

/* ── helpers ─────────────────────────────────────────────────────────── */

function requireSignupEmail(world: MentorPoolWorld): string {
  if (!world.signupEmail) {
    throw new Error('no signup email — the "no account exists" step must run first');
  }
  return world.signupEmail;
}

async function signedUpUserId(world: MentorPoolWorld): Promise<string> {
  const profile = await db.findProfileByEmail(requireSignupEmail(world));
  if (!profile) throw new Error(`no profile for ${world.signupEmail}`);
  return profile.id;
}
