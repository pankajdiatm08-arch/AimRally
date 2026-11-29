/**
 * Feature: Separate registration journeys per role.
 *
 * Covers the two @p1 @smoke scenarios: the learner journey asks for learner
 * data and nothing else, and mentor registration refuses an unverified phone.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { createLearner, currentActor, signIn } from "../support/actors";
import * as db from "../support/db";
import { MentorPoolWorld } from "../support/world";
import type { MePayload } from "../support/types";

/* ── The learner journey collects learner data only ──────────────────── */

When("I open {string}", async function (this: MentorPoolWorld, path: string) {
  // The scenario states no precondition, but completing registration needs a
  // session — the endpoint 401s otherwise. Supplied here explicitly so the
  // scenario reads as written and still exercises the real flow.
  if (!this.actor) {
    const actor = await createLearner(this);
    await signIn(this, actor);
  }
  await this.open(path);
});

Then(
  "I am asked for education stage, interests, language and timezone",
  async function (this: MentorPoolWorld) {
    const page = this.page;

    // `visible: true`: each is a SheetSelect (9 Oct) — the native select and
    // its phone trigger both carry the label, and one is `display:none` at
    // any width, so an unfiltered locator is a strict-mode violation.
    await expect(page.getByLabel("Where you are").filter({ visible: true }), "education stage").toBeVisible();
    await expect(page.getByLabel("Preferred language").filter({ visible: true }), "language").toBeVisible();

    // Interests are toggle chips fed by /api/config, so at least one live
    // vertical must be offered.
    const chips = page.locator("button[aria-pressed]");
    await expect(chips.first(), "interest chips").toBeVisible();
    expect(await chips.count(), "number of selectable interests").toBeGreaterThan(0);

    // Timezone is detected and shown as an IANA name, never an offset.
    const timezone = page.getByText(/Timezone detected:/i);
    await expect(timezone, "timezone disclosure").toBeVisible();
    const text = (await timezone.textContent()) ?? "";
    expect(text, "timezone must be an IANA name").toMatch(/[A-Za-z]+\/[A-Za-z_]+/);
    expect(text, "timezone must not be a UTC offset").not.toMatch(/[+-]\d{2}:?\d{2}/);
  }
);

Then(
  "I am not asked for credentials, documents or service status",
  async function (this: MentorPoolWorld) {
    const page = this.page;

    expect(await page.locator('input[type="password"]').count(), "password fields").toBe(0);
    expect(await page.locator('input[type="file"]').count(), "file inputs").toBe(0);
    expect(await page.getByLabel("Service status").count(), "service status control").toBe(0);
    await expect(page.getByText(/service status/i), "service status copy").toHaveCount(0);
    await expect(page.getByText(/sanction letter/i), "sanction letter copy").toHaveCount(0);
  }
);

Then(
  "on completion I land on {string} with active role {string}",
  async function (this: MentorPoolWorld, path: string, role: string) {
    const page = this.page;
    const actor = currentActor(this);

    await page.getByLabel("Your name").fill("Ravi Kumar");
    await page.locator("button[aria-pressed]").first().click();

    /**
     * ⚠️  THE BUTTON IS NOT CALLED "Continue", AND IT IS DISABLED UNTIL THE
     *     FORM IS COMPLETE. THIS STEP KNEW NEITHER.
     *
     *     `JoinLearnerForm`'s submit reads "Build my learning home" and is
     *     `disabled={busy || !ready}`, where `ready` wants a main field, a
     *     goal, a level and an answer to every required adaptive question.
     *     Clicking a name that does not exist produced
     *     `locator.click: Timeout 30000ms exceeded — waiting for
     *     getByRole('button', { name: 'Continue' })`, which reads like a
     *     broken registration page and is a stale fixture.
     *
     *     Filled GENERICALLY and matched by REGEX for the same reason the
     *     equivalent journey does: the required set is DATA — the adaptive
     *     questions come from the database — so a hard-coded list of fields
     *     or an exact button label stops being true the moment an admin adds
     *     a question or the copy is reworded. This step has now been broken
     *     by exactly that twice.
     */
    /**
     * !!  BY NAME, AND SCOPED TO `main`. `button.btn-primary` FIRST() WAS THE
     *     HEADER.
     *
     *     The layout header carries its own `.btn-primary` controls, and they
     *     come first in DOM order — so `.first()` found an enabled header
     *     button, `toBeEnabled` passed, the click did something harmless, and
     *     the page sat on `/join/learner` with no error to show for it. That
     *     is the worst shape of test failure: everything green until a final
     *     assertion about somewhere the test never went.
     *
     *     Matched by accessible name with a regex — "Build my learning home",
     *     or "Saving…" mid-flight — so a copy change does not break it the
     *     way the literal "Continue" did.
     */
    const submit = page
      .locator("main")
      .getByRole("button", { name: /build my learning home|saving/i });

    const fillPass = async () => {
      for (const sel of await page.locator("select").all()) {
        if ((await sel.inputValue()) !== "") continue;
        const values = await sel
          .locator("option")
          .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value).filter((v) => v !== ""));
        // `force`: a SheetSelect hides its native <select> below 640px (9 Oct).
        if (values.length > 0) await sel.selectOption(values[0]!, { force: true });
      }
      for (const input of await page.locator('input[id^="focus-"], input[id^="q-"]').all()) {
        if ((await input.inputValue()) !== "") continue;
        const id = await input.getAttribute("id");
        if (!id) continue;
        const label = await page.locator(`label[for="${id}"]`).first().textContent().catch(() => "");
        if ((label ?? "").includes("(optional)")) continue;
        await input.fill("Scenario fixture");
      }
    };

    /**
     * In rounds, because choosing a field and a goal makes the form FETCH the
     * adaptive questions for that pair, which then render as new required
     * controls. One pass cannot finish this form, and neither can a person.
     */
    for (let round = 0; round < 3; round += 1) {
      await fillPass();
      for (let waited = 0; waited < 8_000; waited += 250) {
        if (!(await submit.isDisabled().catch(() => true))) break;
        await page.waitForTimeout(250);
      }
      if (!(await submit.isDisabled().catch(() => true))) break;
    }

    await expect(
      submit,
      "the registration form never became submittable - a required field was not filled"
    ).toBeEnabled({ timeout: 10_000 });
    await submit.click();

    /**
     * ⚠️  WHERE YOU LAND IS A FEATURE FLAG, AND THE SCENARIO NAMES ONE PATH.
     *
     *     `/api/register/learner` answers
     *
     *         redirectTo: enablePersonalizedLearnerHome ? "/" : "/discover"
     *
     *     so with the personalised home ON a learner correctly lands on `/`,
     *     and this step failed with "should navigate to /discover" against a
     *     product doing exactly the right thing.
     *
     *     Resolved by asking the flag rather than by turning it off. Forcing
     *     it off would make the assertion true again and stop it meaning
     *     anything — a test that arranges its way out of the behaviour it is
     *     describing. What the scenario actually cares about is that
     *     registration COMPLETES and lands you on your own home with the
     *     learner role, and both destinations satisfy that.
     *
     *     The `.feature` file still says "/discover", which is true only
     *     while the flag is off. That wording is a product decision to make,
     *     not one to silently paper over here.
     */
    /**
     * !!  IF THE SUBMIT WAS REFUSED, SAY WHAT IT SAID.
     *
     *     `JoinLearnerForm` catches a failed POST and renders the message
     *     instead of navigating, so a refusal looks identical to "the page
     *     did not navigate" — which sent me hunting the URL matcher when the
     *     server had answered a plain reason. Read the message first, so the
     *     failure names its own cause.
     */
    /**
     * !!  POLL FOR THE OUTCOME. READING IMMEDIATELY REPORTS NEITHER.
     *
     *     A first version read the error paragraph 2s after the click and
     *     concluded "no refusal message was shown" — while the POST was still
     *     in flight. The form WAS about to render one. Waiting for either
     *     outcome (navigation, or a message) is the only honest read.
     */
    let refusal: string | null = null;
    for (let waited = 0; waited < 15_000; waited += 250) {
      if (!page.url().includes("/join/learner")) break;
      refusal = await page.locator("p.text-destructive").first().textContent().catch(() => null);
      if (refusal && refusal.trim().length > 0) break;
      await page.waitForTimeout(250);
    }
    expect(
      refusal?.trim() ?? "",
      `registration was refused rather than completing: ${refusal}`
    ).toBe("");

    const config = await this.api("GET", "/api/config");
    const flags = (config.body as unknown as { data?: { flags?: Record<string, boolean> } })?.data?.flags ?? {};
    const personalised = flags.enablePersonalizedLearnerHome === true;
    const expected = personalised ? "/" : path;

    await expect(
      page,
      `should navigate to ${expected} but stayed on ${page.url()} ` +
      `(enablePersonalizedLearnerHome is ${personalised ? "ON, so home is /" : "OFF, so home is " + path}; ` +
      `no refusal message was shown, so the POST either never fired or answered without navigating)`
    ).toHaveURL(
      // The personalised home is the site root, so match "ends with a bare
      // slash or nothing" rather than a path fragment — `/$` alone would also
      // match `/discover/`.
      expected === "/"
        ? /^https?:\/\/[^/]+\/?$/
        : new RegExp(`${expected.replace(/\//g, "\\/")}$`),
      { timeout: 20_000 }
    );

    const me = await this.api("GET", "/api/me");
    expect(me.status).toBe(200);
    expect(this.lastData<MePayload>().activeRole, "/api/me activeRole").toBe(role);

    expect((await db.getProfile(actor.userId))?.active_role, "profiles.active_role").toBe(role);
  }
);

/* ── Mentor registration requires a verified phone ───────────────────── */

Given("my phone number is not verified", async function (this: MentorPoolWorld) {
  const actor = await createLearner(this);
  await signIn(this, actor);

  // Explicit rather than relying on the column default, so the arrangement
  // survives a change to that default.
  await db.setPhoneVerified(actor.userId, false, null);
  const profile = await db.getProfile(actor.userId);
  expect(profile?.phone_verified, "arrangement: phone must be unverified").toBe(false);
});

When("I submit mentor registration", async function (this: MentorPoolWorld) {
  // Deliberately schema-valid: an invalid body would be rejected at the Zod
  // boundary with 422 and never reach the phone check under test.
  await this.api("POST", "/api/register/mentor", {
    fullName: "Anita Sharma",
    domain: "bpsc",
    bio: "Cleared BPSC in 2025.",
    serviceStatus: "selected_not_joined",
    preferredLanguage: "hi",
    timezone: "Asia/Kolkata",
  });
});

Then(
  "the message explains phone verification is required",
  async function (this: MentorPoolWorld) {
    const { error } = this.lastError();
    expect(error.message, "message should name phone verification").toMatch(/verify.*phone/i);
    expect(error.field, "field should point at phone").toBe("phone");

    // The refusal must also leave no trace of a mentor application.
    const actor = currentActor(this);
    const memberships = await db.getMemberships(actor.userId);
    expect(
      memberships.some((m) => m.role === "mentor"),
      "a rejected application must not create a mentor membership"
    ).toBe(false);
    expect(await db.getMentorProfile(actor.userId), "no mentor_profiles row").toBeNull();
  }
);
