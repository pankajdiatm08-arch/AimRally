/**
 * Feature: Runtime feature flags and verticals.
 *
 * Covers the @p1 @smoke scenario: an admin enables a dormant vertical and it
 * becomes selectable without a deployment.
 *
 * Two timing facts shape these steps:
 *
 *   · getConfig() caches for 30s in-process, so arranging dormancy by writing
 *     the table directly is not enough — the app may still be serving the old
 *     payload. The Given therefore polls until the payload agrees.
 *   · the admin PATCH calls invalidateConfigCache(), so the enable should show
 *     up immediately. The assertion still polls, because "within the cache
 *     window" is the contract and a fixed sleep would either be slow or flaky.
 */
import { Given, Then, When } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { createAdmin, createLearner, signIn } from "../support/actors";
import * as db from "../support/db";
import { env } from "../support/env";
import { HealthMonitor, pollUntil } from "../support/health";
import { interestChip } from "../support/ui";
import { MentorPoolWorld } from "../support/world";
import type { ConfigPayload } from "../support/types";

Given("the vertical {string} is dormant", async function (this: MentorPoolWorld, key: string) {
  const vertical = await db.getVertical(key);
  expect(vertical, `vertical "${key}" is missing — are migrations applied?`).not.toBeNull();
  this.verticalKey = key;

  // Remember the original state so teardown restores it even on failure.
  if (vertical) this.verticalsToRestore.set(key, vertical.enabled);

  if (vertical?.enabled) await db.setVerticalEnabled(key, false);

  await pollUntil(
    async () => {
      const config = await fetchConfig();
      return !config.verticals.some((v) => v.key === key);
    },
    { what: `"${key}" to disappear from /api/config (30s flag cache)` }
  );
});

Given("I am signed in as an admin", async function (this: MentorPoolWorld) {
  const admin = await createAdmin(this);
  await signIn(this, admin);

  const response = await this.api("GET", "/api/admin/flags");
  expect(response.status, `admin should reach the flags console: ${response.raw}`).toBe(200);
});

When(
  "I enable {string} with reason {string}",
  async function (this: MentorPoolWorld, key: string, reason: string) {
    // Watch for a restart across the whole toggle-and-observe window.
    this.healthMonitor = new HealthMonitor();
    this.healthMonitor.start();

    const response = await this.api("PATCH", "/api/admin/flags", {
      scope: "vertical",
      key,
      enabled: true,
      reason,
    });
    expect(response.status, `enable ${key} failed: ${response.raw}`).toBe(200);
    this.verticalKey = key;
  }
);

Then(
  "{string} appears in the config payload within the cache window",
  async function (this: MentorPoolWorld, key: string) {
    // The admin PATCH calls invalidateConfigCache(), so this is usually
    // immediate. The budget still exceeds the 30s cache: in dev, Next can bundle
    // route handlers separately, giving flags.ts more than one module instance
    // and therefore more than one cache — in which case the change lands by
    // expiry rather than by invalidation. Either way the contract holds.
    await pollUntil(
      async () => {
        const config = await fetchConfig();
        return config.verticals.some((v) => v.key === key);
      },
      { what: `"${key}" to appear in the public /api/config payload`, budgetMs: 40_000 }
    );

    const config = await fetchConfig();
    expect(config.degraded, "config must not be in its failed-closed state").toBe(false);
    expect((await db.getVertical(key))?.enabled, "the table agrees").toBe(true);
  }
);

Then("learners can select it as an interest", async function (this: MentorPoolWorld) {
  const key = requireVertical(this);
  const vertical = await db.getVertical(key);
  const label = vertical?.label;
  expect(label, `vertical "${key}" should have a label`).toBeTruthy();

  // A fresh learner, because the admin holds no learner interests picker.
  const learner = await createLearner(this);
  await signIn(this, learner);
  await this.open("/join/learner");

  const chip = interestChip(this.page, label ?? key);
  await expect(chip, `"${label}" should be offered as an interest`).toBeVisible({
    timeout: 20_000,
  });

  // Offered is not enough — it must actually be selectable.
  await chip.click();
  await expect(chip, "the chip should report itself pressed once chosen").toHaveAttribute(
    "aria-pressed",
    "true"
  );
});

Then("no deployment occurred", async function (this: MentorPoolWorld) {
  const monitor = this.healthMonitor;
  expect(monitor, "no health monitor was started by the enable step").toBeDefined();
  if (!monitor) return;

  const report = await monitor.stop();
  this.healthMonitor = undefined;

  expect(report.probes, "the monitor should have taken several probes").toBeGreaterThan(3);
  expect(
    report.failures,
    `the server was interrupted while the flag took effect (first failure: ${report.firstFailure}). ` +
      `A restart or redeploy is the likely cause, which is exactly what this scenario forbids.`
  ).toBe(0);
});

/* ── helpers ─────────────────────────────────────────────────────────── */

/**
 * Fetch /api/config ANONYMOUSLY, deliberately bypassing the browser context.
 *
 * The verticals RLS policy is `enabled = true or is_admin()`, so an admin sees
 * dormant verticals too. Polling the payload with the admin's cookies would
 * make "gate appears in the config payload" pass whether or not the toggle
 * worked. The public payload is the one the scenario is about.
 */
async function fetchConfig(): Promise<ConfigPayload> {
  const response = await fetch(new URL("/api/config", env.baseUrl).toString());
  const text = await response.text();
  expect(response.status, `/api/config: ${text.slice(0, 200)}`).toBe(200);

  const parsed = JSON.parse(text) as { ok: boolean; data?: ConfigPayload };
  if (!parsed.ok || !parsed.data) throw new Error(`/api/config returned ${text.slice(0, 200)}`);
  return parsed.data;
}

function requireVertical(world: MentorPoolWorld): string {
  if (!world.verticalKey) throw new Error("no vertical under test — a Given must name one");
  return world.verticalKey;
}
