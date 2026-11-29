/**
 * Typed, fail-fast environment for the e2e harness.
 *
 * Every required variable is reported at once. A harness that dies on the
 * first missing key costs three runs to configure instead of one.
 *
 * Reads .env.local through @next/env so the same Supabase keys the app uses
 * locally drive the tests, with no second copy to keep in sync.
 */
import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), true);

export type E2eEnv = {
  baseUrl: string;
  /**
   * Which driver the app under test is running. `mock` and `pglite` are
   * both LOCAL — neither has a Supabase project, so neither has keys.
   */
  driver: "mock" | "pglite" | "supabase";
  /** Empty on a local driver. Never read unless `driver === "supabase"`. */
  supabaseUrl: string;
  serviceRoleKey: string;
  anonKey: string;
  /** Domain allowlisted for admin actors. Must look like company staff mail. */
  adminEmailDomain: string;
  /** Domain used for ordinary learner/mentor actors. */
  actorEmailDomain: string;
  headless: boolean;
  slowMo: number;
  /** Short id making every actor address unique per run. */
  runId: string;
};

/** Placeholder values in .env.example must not be mistaken for real config. */
function isPlaceholder(value: string): boolean {
  return value.includes("YOUR") || value.startsWith("your-");
}

function read(): E2eEnv {
  const missing: string[] = [];

  const pick = (names: string[]): string => {
    for (const name of names) {
      const raw = process.env[name]?.trim();
      if (raw && !isPlaceholder(raw)) return raw;
    }
    missing.push(names.join(" or "));
    return "";
  };

  /**
   * ⚠️  A LOCAL DRIVER HAS NO KEYS, AND DEMANDING THEM BLOCKED THIS WHOLE
   *     SUITE.
   *
   *     This module threw at IMPORT time when the three Supabase variables
   *     were absent, so `npm run test:e2e` died before Cucumber loaded a
   *     single feature file. The 24 runnable `@smoke` scenarios therefore
   *     could never run on the driver this project is actually developed
   *     against — the suite was configured for an environment that does
   *     not exist yet.
   *
   *     The keys are only genuinely needed when the app is pointed at a
   *     real project, so the requirement is now conditional on the driver.
   *
   *     ⚠️  THE GUARD IS NOT WEAKENED WHERE IT MATTERS. With
   *         `DB_DRIVER=supabase` all three are still mandatory and the same
   *         error still fires: this suite creates and deletes users and
   *         toggles flags, and running it half-configured against a real
   *         project is exactly what that check exists to prevent.
   */
  const rawDriver = (process.env.DB_DRIVER ?? process.env.NEXT_PUBLIC_DB_DRIVER ?? "")
    .trim().toLowerCase();
  const driver: E2eEnv["driver"] =
    rawDriver === "supabase" ? "supabase"
    : rawDriver === "pglite" ? "pglite"
    : rawDriver === "mock" ? "mock"
    // Unset: infer from whether a project is configured, mirroring
    // src/lib/db/client.ts so the harness and the app cannot disagree
    // about which database they are talking to.
    : (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL) ? "supabase"
    : "mock";

  const local = driver !== "supabase";

  const supabaseUrl = local ? "" : pick(["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"]);
  const serviceRoleKey = local ? "" : pick(["SUPABASE_SERVICE_ROLE_KEY"]);
  const anonKey = local ? "" : pick(["SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]);

  if (missing.length > 0) {
    throw new Error(
      `e2e configuration incomplete for DB_DRIVER=${driver}. Missing:\n` +
        missing.map((m) => `  · ${m}`).join("\n") +
        `\n\nThese tests run against a real QA Supabase project with the ` +
        `migrations applied.\nSet them in .env.local (gitignored) or the ` +
        `environment. Never point them at prod.\n` +
        `\nTo run offline instead: set DB_DRIVER=mock and start the app on ` +
        `the same driver.\n`
    );
  }

  return {
    baseUrl: (process.env.E2E_BASE_URL?.trim() || "http://localhost:3000").replace(/\/$/, ""),
    driver,
    supabaseUrl,
    serviceRoleKey,
    anonKey,
    adminEmailDomain: process.env.E2E_ADMIN_EMAIL_DOMAIN?.trim() || "e2e-staff.mentorpool.test",
    actorEmailDomain: process.env.E2E_ACTOR_EMAIL_DOMAIN?.trim() || "e2e.mentorpool.test",
    headless: process.env.E2E_HEADED !== "1",
    slowMo: Number(process.env.E2E_SLOW_MO ?? 0),
    runId: randomUUID().slice(0, 8),
  };
}

export const env: E2eEnv = read();

/**
 * Refuse to run against anything that looks like production.
 *
 * The harness creates and deletes users and toggles feature flags. Pointed at
 * prod it would be destructive, so this is a guard, not a nicety.
 */
export function assertNotProduction(): void {
  const marker = process.env.NEXT_PUBLIC_APP_ENV?.trim().toLowerCase();
  if (marker === "production" || marker === "prod") {
    throw new Error(
      "Refusing to run e2e tests: NEXT_PUBLIC_APP_ENV says production.\n" +
        "This suite writes data and toggles flags. Point it at QA or local."
    );
  }
  if (/\.mentorpool\.(com|in)$/i.test(new URL(env.baseUrl).hostname)) {
    throw new Error(`Refusing to run e2e tests against ${env.baseUrl}.`);
  }
}
