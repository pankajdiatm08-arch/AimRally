/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DEPLOYMENT ENVIRONMENT — one definition, read by every seam
 * ═══════════════════════════════════════════════════════════════════════
 *  Five things gate on "are we in production?": the database driver, the
 *  payments provider, the SMS provider, the notification dispatcher, and
 *  the mock sign-in route. Each of them used to re-read
 *  `process.env.NEXT_PUBLIC_APP_ENV` and compare it to the literal string
 *  `"production"`.
 *
 *  ⚠️  THAT COMPARISON IS WHY THIS FILE EXISTS.
 *
 *      Set NEXT_PUBLIC_APP_ENV=prod — or forget it — and every one of
 *      those checks fails silently, in two directions at once:
 *
 *        · Payments stay in DRY RUN. Checkout appears to work and no money
 *          is ever taken.
 *        · The mock-driver guard does not fire, so a **production deploy
 *          can boot on the CSV mock** and serve real users from files that
 *          reset on every restart.
 *
 *      Neither announces itself. Both are discovered by a customer.
 *
 *  No imports. Deliberately: this is read by browser-reachable modules as
 *  well as server ones, and anything it pulled in would be pulled in with
 *  it.
 * ═══════════════════════════════════════════════════════════════════════
 */

export type AppEnv = "development" | "qa" | "production";

/**
 * Recognised spellings. An UNRECOGNISED value throws rather than
 * defaulting — a typo in an environment variable should stop a deploy, not
 * quietly downgrade it to development.
 */
const ALIASES: Record<string, AppEnv> = {
  "": "development",
  dev: "development",
  develop: "development",
  development: "development",
  local: "development",
  test: "development",
  qa: "qa",
  staging: "qa",
  stage: "qa",
  prod: "production",
  production: "production",
  live: "production",
};

function resolve(): AppEnv {
  const raw = (process.env.NEXT_PUBLIC_APP_ENV ?? "").trim().toLowerCase();
  const found = ALIASES[raw];
  if (found) return found;

  throw new Error(
    `Refusing to start: NEXT_PUBLIC_APP_ENV="${process.env.NEXT_PUBLIC_APP_ENV}" is not recognised. ` +
    `Use one of: ${[...new Set(Object.values(ALIASES))].join(", ")}. ` +
    "An unrecognised value used to be treated as development, which let a " +
    "production deploy boot on the in-memory mock with payments in dry run."
  );
}

export const APP_ENV: AppEnv = resolve();
export const IS_PRODUCTION = APP_ENV === "production";
export const IS_DEVELOPMENT = APP_ENV === "development";

/**
 * A dry-run switch that is OFF in production unless explicitly forced.
 *
 * The shape every provider needs: default to dry run everywhere except
 * production, allow an explicit `false` to go live early (QA against a
 * gateway's test keys), and allow an explicit `true` to stay in dry run
 * even in production — which is what a staged rollout needs on day one.
 */
export function dryRunDefault(varName: string): boolean {
  const explicit = process.env[varName];
  if (explicit === "false") return false;
  if (explicit === "true") return true;
  return !IS_PRODUCTION;
}
