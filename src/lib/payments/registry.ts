/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PAYMENT PROVIDER REGISTRY — THE ONE LIST OF GATEWAYS THIS CODE KNOWS
 * ═══════════════════════════════════════════════════════════════════════
 *  Owner decision, 16 Oct 2026: if Razorpay ever rejects or suspends the
 *  account, the active provider must be switchable BY NAME in the admin
 *  console, in production, without a deploy. Every provider the code can
 *  name is listed here, once, with everything the rest of the system needs
 *  to know about it WITHOUT loading its adapter:
 *
 *    · whether its adapter is implemented (a hand-made claim — see below);
 *    · how the browser is handed to it (`modal`, `redirect`, `form_post`);
 *    · which environment variables hold its keys and webhook secret
 *      (NAMES only — values never leave the server, rule 9);
 *    · how to tell its test mode from its live mode;
 *    · the path its webhooks must be registered at;
 *    · the hosts its browser handoff needs in the CSP.
 *
 *  Pure data and pure functions. Imported by the admin console, readiness,
 *  the webhook routes and client code, so it must never import an adapter,
 *  the database or `next/*`.
 *
 *  ⚠️  `implemented` IS A CLAIM MADE BY HAND, AND FORGETTING TO MAKE IT
 *      FAILS CLOSED. An unimplemented provider is listed (so the console can
 *      show it) but unselectable: readiness refuses checkout on it, the
 *      admin switch refuses to select it, and its placeholder adapter
 *      refuses every money call and trusts no webhook. Flip it only when
 *      every method in `PaymentProvider` is real and tested — see "Adding a
 *      provider" in docs/PAYMENTS_GATEWAY_SWITCH.md.
 *
 *  ⚠️  THE DATABASE HAS ITS OWN HALF (`payment_gateways`, migration 285):
 *      the id formats a capture / refund id must match. A provider whose row
 *      has no patterns can have nothing recorded against it, whatever this
 *      file says. Both halves are required; either missing fails closed.
 * ═══════════════════════════════════════════════════════════════════════
 */

export const PROVIDER_IDS = ["razorpay", "cashfree", "payu", "instamojo", "easebuzz"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/**
 * How the browser reaches the provider's payment page.
 *
 *   modal      a JS SDK opens a sheet over our page (Razorpay, Cashfree)
 *   redirect   the browser navigates to a hosted payment page (Instamojo, Easebuzz)
 *   form_post  the browser POSTs a signed form to the provider (PayU)
 */
export type HandoffKind = "modal" | "redirect" | "form_post";

export type ProviderMode = "test" | "live";

type Env = Record<string, string | undefined>;

export type ProviderSpec = {
  readonly id: ProviderId;
  /** What an operator reads. Never shown to a learner. */
  readonly label: string;
  /** Every `PaymentProvider` method is real and unit-tested. See the header. */
  readonly implemented: boolean;
  readonly handoff: HandoffKind;
  /** API credential variable names. All required. */
  readonly credentials: readonly string[];
  /** The variable whose value signs this provider's webhooks (may repeat a credential). */
  readonly webhookSecret: string;
  /** The variable that says sandbox or production, when the provider uses one. */
  readonly modeVariable: string | null;
  /** Header carrying the webhook signature, or null when the signature is in the body. */
  readonly webhookSignatureHeader: string | null;
  /** Path to register in the provider's dashboard, appended to NEXT_PUBLIC_APP_URL. */
  readonly webhookPath: string;
  /**
   * Hosts the browser handoff loads from or talks to. `next.config.mjs`
   * cannot import TypeScript, so its CSP is written by hand and
   * `registry.test.ts` asserts it contains every implemented provider's hosts.
   */
  readonly csp: {
    readonly script: readonly string[];
    readonly connect: readonly string[];
    readonly frame: readonly string[];
    readonly form: readonly string[];
  };
  /** Test or live, read from the environment; null when it cannot be told (fails closed). */
  mode(env: Env): ProviderMode | null;
};

const present = (env: Env, name: string): boolean => {
  const v = env[name];
  return typeof v === "string" && v.trim().length > 0;
};

/**
 * `sandbox`/`test` or `production`/`live`. Anything else — including unset —
 * is null, and a provider whose mode is null is not ready. Guessing "test"
 * would point live keys at a sandbox host; guessing "live" would be worse.
 */
export function modeFromVariable(env: Env, name: string): ProviderMode | null {
  const v = (env[name] ?? "").trim().toLowerCase();
  if (v === "sandbox" || v === "test") return "test";
  if (v === "production" || v === "prod" || v === "live") return "live";
  return null;
}

const NO_CSP = { script: [], connect: [], frame: [], form: [] } as const;

export const PROVIDERS: { readonly [K in ProviderId]: ProviderSpec & { readonly id: K } } = {
  razorpay: {
    id: "razorpay",
    label: "Razorpay",
    implemented: true,
    handoff: "modal",
    credentials: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"],
    webhookSecret: "RAZORPAY_WEBHOOK_SECRET",
    modeVariable: null,
    webhookSignatureHeader: "x-razorpay-signature",
    // The URL already registered in the Razorpay dashboard. Kept, not moved:
    // re-registering is an ops step nobody should have to do to switch away.
    webhookPath: "/api/payments/webhook",
    csp: {
      script: ["https://checkout.razorpay.com"],
      connect: ["https://api.razorpay.com", "https://lumberjack.razorpay.com"],
      frame: ["https://api.razorpay.com", "https://checkout.razorpay.com"],
      form: [],
    },
    // Razorpay encodes the mode in the key id itself.
    mode(env) {
      const key = (env.RAZORPAY_KEY_ID ?? "").trim();
      if (key.startsWith("rzp_test_")) return "test";
      if (key.startsWith("rzp_live_")) return "live";
      return null;
    },
  },
  cashfree: {
    id: "cashfree",
    label: "Cashfree Payments",
    // FALSE UNTIL cashfree.test.ts EXISTS AND THE SANDBOX WALK-THROUGH HAS RUN
    // (docs/PAYMENTS_GATEWAY_SWITCH.md §4). The adapter is written; this is
    // the lock that keeps it unselectable until it is proven (rule 7).
    implemented: false,
    handoff: "modal",
    credentials: ["CASHFREE_APP_ID", "CASHFREE_SECRET_KEY"],
    // Cashfree signs PG webhooks with the API secret key; there is no
    // separate webhook secret to issue (their docs, "Verify signature").
    webhookSecret: "CASHFREE_SECRET_KEY",
    modeVariable: "CASHFREE_ENV",
    webhookSignatureHeader: "x-webhook-signature",
    webhookPath: "/api/payments/webhook/cashfree",
    csp: {
      script: ["https://sdk.cashfree.com"],
      connect: ["https://sdk.cashfree.com", "https://api.cashfree.com", "https://sandbox.cashfree.com"],
      frame: ["https://sdk.cashfree.com", "https://api.cashfree.com", "https://sandbox.cashfree.com"],
      form: ["https://api.cashfree.com", "https://sandbox.cashfree.com"],
    },
    mode: (env) => modeFromVariable(env, "CASHFREE_ENV"),
  },
  /*
   * ── SLOTS. Listed so the console can name them; refused everywhere else. ──
   * Variable names and handoff kinds are our choice, from the providers'
   * public integration guides, and are for the adapter author to confirm.
   */
  payu: {
    id: "payu",
    label: "PayU",
    implemented: false,
    handoff: "form_post",
    credentials: ["PAYU_MERCHANT_KEY", "PAYU_MERCHANT_SALT"],
    webhookSecret: "PAYU_MERCHANT_SALT",
    modeVariable: "PAYU_ENV",
    webhookSignatureHeader: null,
    webhookPath: "/api/payments/webhook/payu",
    csp: NO_CSP,
    mode: (env) => modeFromVariable(env, "PAYU_ENV"),
  },
  instamojo: {
    id: "instamojo",
    label: "Instamojo",
    implemented: false,
    handoff: "redirect",
    credentials: ["INSTAMOJO_CLIENT_ID", "INSTAMOJO_CLIENT_SECRET"],
    webhookSecret: "INSTAMOJO_PRIVATE_SALT",
    modeVariable: "INSTAMOJO_ENV",
    webhookSignatureHeader: null,
    webhookPath: "/api/payments/webhook/instamojo",
    csp: NO_CSP,
    mode: (env) => modeFromVariable(env, "INSTAMOJO_ENV"),
  },
  easebuzz: {
    id: "easebuzz",
    label: "Easebuzz",
    implemented: false,
    handoff: "redirect",
    credentials: ["EASEBUZZ_KEY", "EASEBUZZ_SALT"],
    webhookSecret: "EASEBUZZ_SALT",
    modeVariable: "EASEBUZZ_ENV",
    webhookSignatureHeader: null,
    webhookPath: "/api/payments/webhook/easebuzz",
    csp: NO_CSP,
    mode: (env) => modeFromVariable(env, "EASEBUZZ_ENV"),
  },
};

/** A provider id, or null. Case and surrounding space are forgiven; nothing else is. */
export function parseProviderId(raw: unknown): ProviderId | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  return (PROVIDER_IDS as readonly string[]).includes(v) ? (v as ProviderId) : null;
}

/** Whether a provider's keys and webhook secret are all present. Booleans only. */
export function providerKeys(id: ProviderId, env: Env = process.env): {
  credentialsPresent: boolean;
  webhookSecretPresent: boolean;
} {
  const spec = PROVIDERS[id];
  return {
    credentialsPresent: spec.credentials.every((name) => present(env, name)),
    webhookSecretPresent: present(env, spec.webhookSecret),
  };
}

/**
 * The id formats migration 285 seeds into `payment_gateways`, mirrored for
 * the mock driver (which cannot read SQL). A provider with no entry has
 * nothing recorded against it — the same fail-closed rule as the table.
 *
 * Cashfree: `cf_payment_id` is numeric; the refund id we record is OUR
 * refund uuid, which Cashfree takes as `refund_id` and echoes back — so its
 * shape is ours and does not depend on an undocumented format of theirs.
 */
export const GATEWAY_ID_PATTERNS: Partial<Record<ProviderId, { payment: RegExp; refund: RegExp }>> = {
  razorpay: { payment: /^pay_[A-Za-z0-9]+$/, refund: /^rfnd_[A-Za-z0-9]+$/ },
  cashfree: {
    payment: /^[0-9]{1,32}$/,
    refund: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  },
};

export function gatewayIdOk(gateway: string | null | undefined, kind: "payment" | "refund", id: string | null | undefined): boolean {
  const pattern = GATEWAY_ID_PATTERNS[(gateway ?? "razorpay") as ProviderId]?.[kind];
  return Boolean(pattern && id && pattern.test(id));
}
