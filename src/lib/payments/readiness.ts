import { parseGateway, PAYMENTS_DRY_RUN, type LiveGateway } from "./provider";
import { PROVIDER_IDS, PROVIDERS, providerKeys } from "./registry";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A FLAG SAYING "ON" MUST NOT IMPLY MONEY IS LIVE
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS HEADER USED TO SAY "A VISIBILITY GAP, NOT A SAFETY ONE". THAT
 *      WAS WRONG, AND THE WRONG PART WAS LOAD-BEARING — it is why nothing
 *      on the money path consulted this function for months.
 *
 *      Raised by the owner's reviewer: "don't let the admin flag itself be
 *      the final authority for high-risk capabilities… this prevents an
 *      admin from accidentally turning on money merely by toggling one
 *      switch."
 *
 *      The old reasoning: `PAYMENTS_DRY_RUN` is a DEPLOY-TIME variable that
 *      defaults to dry run and is not reachable from the console, so an
 *      admin flipping `enablePayments` gets the MOCK aggregator and no real
 *      money moves. All true — and it only covers the case where dry run is
 *      still on. It says nothing about the case the reviewer was actually
 *      worried about: dry run OFF, gateway keys present, and
 *      `RAZORPAY_WEBHOOK_SECRET` missing. There, a real card is charged and
 *      `verifyWebhook` then refuses the capture it cannot verify, so the
 *      payment exists at the bank and nowhere in our database.
 *
 *      `assertPaymentsOn` in `./service.ts` now calls this function and
 *      refuses to open a checkout in that state. This file computes the
 *      condition; that one enforces it. **If you are changing either, they
 *      are a pair** — a reader who finds only this one will conclude, as
 *      the previous header did, that reporting is all it is for.
 *
 *      The console notice remains worth having in its own right: an
 *      operator saw `enablePayments · ON` with no way to know money was
 *      simulated, which is the same family of defect as the flag console
 *      reading "0 of 0 controls".
 *
 *  ⚠️  BOOLEANS ONLY. This is returned to an admin client, so it reports
 *      WHETHER a credential is present and never any part of its value.
 *      Rule 9 — we do not store or surface gateway secrets — and a "first
 *      four characters to help you check" is how a key ends up in a
 *      screenshot.
 */
export type PaymentsReadiness = {
  /** True when money is simulated. The authoritative fact for an operator. */
  dryRun: boolean;
  /**
   * The gateway `PAYMENTS_GATEWAY` selects (unset means razorpay), or null
   * when it names nothing we know — in which case `payments()` throws even
   * in dry run, and checkout refuses.
   */
  gateway: LiveGateway | null;
  /** False for an adapter that is still a placeholder. Live checkout refuses. */
  gatewayImplemented: boolean;
  /** The selected gateway's API credentials are both present. */
  credentialsPresent: boolean;
  /** The selected gateway's webhook secret is present — without it captures cannot be trusted. */
  webhookSecretPresent: boolean;
  /**
   * 285. False when the provider names a sandbox/production variable
   * (`CASHFREE_ENV`) that is unset or unrecognised. Absent means "not
   * applicable", which is how every pre-285 caller and Razorpay read.
   */
  modeKnown?: boolean;
  /**
   * Why money is not live, in the operator's terms. Null when it IS live.
   * Written as a sentence because the person reading it at 9am needs to
   * know what to do, not which constant is false.
   */
  blockedBy: string | null;
};

/**
 * What each gateway needs before it may take real money is in the provider
 * registry (`./registry.ts`): variable names, the hand-made `implemented`
 * claim, and how to read test vs live. It lives there, not on the adapter,
 * so that reporting readiness never loads an adapter. Forgetting to flip
 * `implemented` fails CLOSED (checkout keeps refusing), which is the
 * direction a forgotten step is allowed to fail in.
 */

/**
 * Where the gateway being judged came from (285): the admin console's
 * setting, `PAYMENTS_GATEWAY`, or neither (Razorpay). Only changes the
 * wording, so an operator is sent to the switch that is actually in force.
 */
export type GatewaySource = "setting" | "env" | "default";

const sourceName = (gateway: string, source: GatewaySource): string =>
  source === "setting" ? `The admin console's payment provider (${gateway})` : `PAYMENTS_GATEWAY=${gateway}`;

/**
 * Readiness for one provider, whichever way it was chosen. `paymentsReadiness()`
 * with no argument judges the PAYMENTS_GATEWAY default exactly as it always
 * did; checkout passes the active provider from `./selection`.
 */
export function gatewayReadiness(
  gateway: LiveGateway,
  source: GatewaySource = "env",
  env: Record<string, string | undefined> = process.env,
  dryRun: boolean = PAYMENTS_DRY_RUN,
): PaymentsReadiness {
  const spec = PROVIDERS[gateway];
  const { credentialsPresent, webhookSecretPresent } = providerKeys(gateway, env);
  const gatewayImplemented = spec.implemented;
  // A provider that names a sandbox/production variable must have it set:
  // guessing points live keys at a sandbox, or worse (rule 7).
  const modeKnown = spec.modeVariable === null || spec.mode(env) !== null;
  const who = sourceName(gateway, source);

  /*
   * Order matters: report the reason that is actually in force. Saying
   * "credentials missing" to somebody running a deliberate dry run sends
   * them looking for a problem they do not have — and saying it about a
   * placeholder adapter sends them to fetch keys that would not help.
   */
  const blockedBy = dryRun
    ? "PAYMENTS_DRY_RUN is set, so the mock aggregator is in use and no real money moves." +
      (gatewayImplemented
        ? ""
        : ` ${who} selects a placeholder adapter, so turning dry run off would refuse every checkout.`)
    : !gatewayImplemented
      ? `${who} selects an adapter that is still a placeholder, so checkout refuses. ` +
        "See docs/PAYMENTS_GATEWAY_SWITCH.md."
      : !credentialsPresent
        ? `${spec.credentials.join(" / ")} are not configured in this environment.`
        : !webhookSecretPresent
          ? `${spec.webhookSecret} is not configured, so captures could not be verified.`
          : !modeKnown
            ? `${spec.modeVariable} must say sandbox or production; it is not guessed.`
            : null;

  return {
    dryRun,
    gateway,
    gatewayImplemented,
    credentialsPresent,
    webhookSecretPresent,
    modeKnown,
    blockedBy,
  };
}

export function paymentsReadiness(active?: { gateway: LiveGateway | null; source: GatewaySource }): PaymentsReadiness {
  const gateway = active ? active.gateway : parseGateway(process.env.PAYMENTS_GATEWAY);

  /*
   * ⚠️  AN UNKNOWN GATEWAY IS REPORTED, NOT THROWN. This function also feeds
   *     the admin flag console, and a throw here would take the whole
   *     console down at the moment an operator most needs it. The raw value
   *     is not echoed either: this payload reaches a browser, and an env
   *     value is not ours to show (the server log carries it — see
   *     `configuredGateway`).
   */
  if (!gateway) {
    return {
      dryRun: PAYMENTS_DRY_RUN,
      gateway: null,
      gatewayImplemented: false,
      credentialsPresent: false,
      webhookSecretPresent: false,
      blockedBy: active?.source === "setting"
        ? "The admin console's payment provider could not be read, so no payment can start. It is never guessed."
        : `PAYMENTS_GATEWAY is set to a value that is not a recognised gateway (${PROVIDER_IDS.join(", ")}), ` +
          "so no payment can start — not even a simulated one.",
    };
  }

  return gatewayReadiness(gateway, active?.source ?? "env");
}

/**
 * Whether `assertPaymentsOn` must refuse to open a checkout. Kept beside the
 * computation so the rule and the facts it reads cannot drift apart.
 *
 * ⚠️  NOT `blockedBy !== null`. Dry run populates `blockedBy` too, because
 *     it answers an operator's question; treating it as a refusal would
 *     break every local and QA checkout.
 */
export function refusesCheckout(r: PaymentsReadiness): boolean {
  // `payments()` throws on an unknown gateway even in dry run — refuse here,
  // with the learner-safe code, instead of letting that surface as a 500.
  if (r.gateway === null) return true;
  // The mock moves no money, whichever gateway is named.
  if (r.dryRun) return false;
  return !(r.gatewayImplemented && r.credentialsPresent && r.webhookSecretPresent && r.modeKnown !== false);
}

/**
 * The flag keys whose stored value an operator could misread as "money is
 * live". Used by the console to attach the readiness notice.
 *
 * Deliberately a list rather than a `category === "money"` test: several
 * money-category flags are internal accounting that is genuinely live
 * without a gateway — `enableReconciliation` reconciles against the mock
 * provider and is useful today — and labelling those "blocked" would be
 * the same lie in the other direction.
 */
export const LIVE_MONEY_FLAGS: readonly string[] = [
  "enablePayments",
  "enablePayouts",
  "enableTdsDeductions",
  "enableAutomaticPayoutRelease",
  "enablePayoutOnboarding",
  "enableThirdPartyPayment",
  "enableChapterPurchase",
  "enableLateJoinRequests",
] as const;
