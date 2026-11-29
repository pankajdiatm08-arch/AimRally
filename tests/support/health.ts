/**
 * Continuous health monitor.
 *
 * Backs the "no deployment occurred" assertion. A deploy or process restart
 * drops the listening socket, so at least one probe in a 200ms cadence would
 * fail or the reported uptime marker would reset.
 *
 * Being explicit about its limits: this proves the server was not restarted
 * while the flag change took effect. It cannot prove nobody deployed identical
 * code elsewhere. That is the honest ceiling without a build/uptime endpoint,
 * and it is enough to falsify the claim the scenario cares about — that a
 * vertical needs a deployment to appear.
 */
import { env } from "./env";

export type HealthReport = {
  probes: number;
  failures: number;
  firstFailure?: string;
};

/**
 * ⚠️  ONE PROBE AT A TIME, AND EVERY PROBE BOUNDED.
 *
 *     This used to chain each tick onto the last —
 *     `this.inFlight = this.inFlight.then(...)` — so probes drained SERIALLY.
 *     `stop()` awaits that chain, which therefore costs
 *     `probes x latency`: at a 200ms tick over ~40 seconds that is 200
 *     probes, and on a dev server where `/api/health` answers in about a
 *     second, draining takes minutes. The step died on cucumber's 60s
 *     timeout, reported as `function timed out`, with nothing wrong.
 *
 *     Neither was `fetch` bounded, so a single hung request blocked the whole
 *     chain behind it indefinitely.
 *
 *     Now a tick is SKIPPED while one is in flight, which keeps `probes` an
 *     honest count of probes actually taken and stops the queue growing at
 *     all; and each request carries its own deadline. A health endpoint that
 *     takes longer than that is not healthy, so the timeout counts as a
 *     failure — which is precisely what this monitor exists to notice.
 */
export class HealthMonitor {
  private timer?: NodeJS.Timeout;
  private probes = 0;
  private failures = 0;
  private firstFailure?: string;
  private inFlight?: Promise<void>;

  start(intervalMs = 200, timeoutMs = 5_000): void {
    const url = new URL("/api/health", env.baseUrl).toString();
    this.timer = setInterval(() => {
      // Still working on the last one: skip rather than queue behind it.
      if (this.inFlight) return;
      this.inFlight = (async () => {
        this.probes++;
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
          if (!response.ok) {
            this.failures++;
            this.firstFailure ??= `status ${response.status}`;
          }
        } catch (error) {
          this.failures++;
          this.firstFailure ??= error instanceof Error ? error.message : String(error);
        } finally {
          this.inFlight = undefined;
        }
      })();
    }, intervalMs);
  }

  async stop(): Promise<HealthReport> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    // At most ONE outstanding probe, and it carries its own deadline.
    await this.inFlight;
    return { probes: this.probes, failures: this.failures, firstFailure: this.firstFailure };
  }
}

/**
 * Poll until `check` passes or the budget runs out.
 *
 * ⚠️  THE FLAG CACHE IS 5 SECONDS, NOT 30. This said 30s and the budget was
 *     sized for it — `src/lib/config/flags.ts` has `CACHE_MS = 5_000`. The
 *     budget stays generous because it is an upper bound on how long to WAIT,
 *     not a sleep: `pollUntil` returns as soon as the check passes, so an
 *     over-wide budget costs nothing when things work and only shows up when
 *     something is already broken.
 */
export async function pollUntil(
  check: () => Promise<boolean>,
  options: { budgetMs?: number; intervalMs?: number; what: string }
): Promise<void> {
  const budgetMs = options.budgetMs ?? 35_000;
  const intervalMs = options.intervalMs ?? 500;
  const deadline = Date.now() + budgetMs;

  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  const suffix = lastError instanceof Error ? ` Last error: ${lastError.message}` : "";
  throw new Error(`Timed out after ${budgetMs}ms waiting for ${options.what}.${suffix}`);
}
