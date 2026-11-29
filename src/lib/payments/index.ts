/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PAYMENTS SEAM
 * ═══════════════════════════════════════════════════════════════════════
 *  One entry point. Which aggregator is underneath is configuration, and
 *  the mock behaves like the real one — including signing its webhooks —
 *  so the whole money path is exercised offline rather than stubbed.
 *
 *      PAYMENTS_DRY_RUN=true            mock aggregator (default outside production)
 *      PAYMENTS_DRY_RUN=false           a real adapter:
 *        NEW checkouts                    the admin console's active provider (285),
 *                                         else PAYMENTS_GATEWAY, else Razorpay
 *                                         — `activeCheckoutGateway()` in ./selection
 *        EVERYTHING ABOUT AN ORDER        the provider that created it (`order.gateway`)
 *                                         — `providerForGateway()` in ./selection
 *        `payments()`                     the PAYMENTS_GATEWAY default, as before
 *        an unknown PAYMENTS_GATEWAY      THROWS, in dry run too
 *
 *  Production additionally refuses to take money at all unless the
 *  `enablePayments` flag is on, and `paymentsReadiness()` refuses checkout
 *  on a gateway that is not ready.
 *
 *  The provider list is ./registry.ts. Adding a provider is the checklist
 *  in docs/PAYMENTS_GATEWAY_SWITCH.md, "Adding a provider".
 * ═══════════════════════════════════════════════════════════════════════
 */
import {
  configuredGateway, mockProvider, PAYMENTS_DRY_RUN,
  type LiveGateway, type PaymentProvider,
} from "./provider";
import { placeholderAdapter } from "./placeholder";

let instance: PaymentProvider | null = null;

/** An adapter that is provably the gateway it is filed under. */
export type Adapter<G extends LiveGateway> = PaymentProvider & { readonly gateway: G };

/**
 * Lazy, so nothing gateway-shaped is constructed in dry run and only the
 * adapters actually used are ever loaded.
 *
 * ⚠️  TYPED SO THE WIRING CANNOT BE WRONG, BECAUSE NO TEST CAN EXECUTE IT.
 *     `require` here resolves only under the Next bundler; under vitest it
 *     is Node's own and cannot load a .ts file. So the mapping is checked
 *     by the compiler instead: a missing gateway, or `cashfree` pointed at
 *     the Razorpay adapter, is a type error rather than a silent swap.
 *
 * ⚠️  A NEW ADAPTER REPLACES ITS `placeholderAdapter(...)` LINE HERE — one
 *     line, its own file. That and `implemented: true` in registry.ts and
 *     the id patterns in a migration are the three locks; see the doc.
 */
const LOADERS: { [G in LiveGateway]: () => Adapter<G> } = {
  razorpay: () => (require("./razorpay") as typeof import("./razorpay")).razorpayProvider,
  cashfree: () => (require("./cashfree") as typeof import("./cashfree")).cashfreeProvider,
  payu: () => placeholderAdapter("payu"),
  instamojo: () => placeholderAdapter("instamojo"),
  easebuzz: () => placeholderAdapter("easebuzz"),
};

/** The live adapter for a gateway, ignoring dry run. Callers decide dry run first. */
export function loadAdapter<G extends LiveGateway>(gateway: G): Adapter<G> {
  return LOADERS[gateway]();
}

/**
 * The selection rule, with the loader injectable so tests can drive the live
 * branches without `require`. Production always passes the default.
 */
export function selectProvider(
  dryRun: boolean,
  load: <G extends LiveGateway>(gateway: G) => Adapter<G> = loadAdapter,
): PaymentProvider {
  /*
   * Validated BEFORE the dry-run check, so an unrecognised PAYMENTS_GATEWAY
   * fails in QA (which runs dry) instead of passing there and failing on
   * the first real checkout.
   */
  const gateway = configuredGateway();
  return dryRun ? mockProvider : load(gateway);
}

/**
 * The PAYMENTS_GATEWAY default provider (the mock in dry run). Unchanged by
 * 285, and still what payouts use. Checkout and anything about an existing
 * order go through ./selection instead.
 */
export function payments(): PaymentProvider {
  if (instance) return instance;
  // A throw is not cached: the next call re-reads the environment.
  instance = selectProvider(PAYMENTS_DRY_RUN);
  return instance;
}

export {
  PAYMENTS_DRY_RUN, PLATFORM_FEE_BPS, signMockWebhook, verifyHmac,
  configuredGateway, parseGateway, LIVE_GATEWAYS, PaymentGatewayNotConfiguredError,
} from "./provider";
export type {
  CheckoutCustomer, CheckoutHandoff, CreatedOrder, LiveGateway, PaymentGateway, PaymentProvider,
  SelfCheckResult, WebhookHeaders, WebhookVerdict,
} from "./provider";
