/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHICH PROVIDER — FOR A NEW CHECKOUT, AND FOR AN ORDER THAT EXISTS
 * ═══════════════════════════════════════════════════════════════════════
 *  Two questions with two different answers, and confusing them is how
 *  money gets sent to a provider that has never heard of the order.
 *
 *  1. A NEW CHECKOUT opens on the ACTIVE provider:
 *
 *        admin console setting (285)  >  PAYMENTS_GATEWAY  >  razorpay
 *
 *     · The setting is read on every checkout — no cache, so a switch
 *       reaches the next checkout without a deploy or a restart.
 *     · An UNREADABLE setting refuses checkout. It is never "fall back to
 *       the env var": that would route money through the provider an admin
 *       just moved away from (rule 7).
 *     · A setting that names a provider the registry does not know refuses.
 *     · NULL (the shipped state) is today's behaviour exactly: the env var,
 *       unset meaning Razorpay, an unknown value refusing.
 *
 *  2. EVERYTHING ABOUT AN EXISTING ORDER — reopening its sheet, its
 *     webhooks, its refunds, its reconciliation — goes through the provider
 *     that CREATED it (`payment_orders.gateway`, written at binding by 285).
 *     Whatever the setting says later. Exactly the rule the live-video seam
 *     follows (`src/lib/live/index.ts`: every later join goes through the
 *     provider that created the room).
 *
 *  Dry run is unchanged by both: the mock aggregator, whatever is named.
 *
 *  Selecting a provider in the console is a third rule (`selectionRefusal`):
 *  implemented, keyed, webhook secret present, mode known, AND a passing
 *  zero-money check within 7 days. Postgres re-checks the parts it can see.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { store, serviceStore, type PaymentGatewayCheck } from "@/lib/db";
import {
  configuredGateway, parseGateway, PaymentGatewayNotConfiguredError, PAYMENTS_DRY_RUN,
  type LiveGateway, type PaymentProvider, type SelfCheckResult,
} from "./provider";
import { loadAdapter, payments } from "./index";
import { parseProviderId, PROVIDER_IDS, PROVIDERS, providerKeys, type HandoffKind, type ProviderId } from "./registry";
import { gatewayReadiness, refusesCheckout, type GatewaySource } from "./readiness";

// ── rule 1, pure ────────────────────────────────────────────────────────

export type SettingRead = { ok: true; activeGateway: string | null } | { ok: false };

export type ActiveChoice =
  | { ok: true; gateway: LiveGateway; source: GatewaySource }
  | { ok: false; reason: "setting_unreadable" | "setting_unknown" | "env_unknown" };

/** setting > env > default. Pure, so every branch is a unit test. */
export function chooseActiveGateway(setting: SettingRead, envRaw: string | undefined): ActiveChoice {
  if (!setting.ok) return { ok: false, reason: "setting_unreadable" };
  if (setting.activeGateway !== null && setting.activeGateway.trim() !== "") {
    const id = parseProviderId(setting.activeGateway);
    return id ? { ok: true, gateway: id, source: "setting" } : { ok: false, reason: "setting_unknown" };
  }
  if ((envRaw ?? "").trim() === "") return { ok: true, gateway: "razorpay", source: "default" };
  const g = parseGateway(envRaw);
  return g ? { ok: true, gateway: g, source: "env" } : { ok: false, reason: "env_unknown" };
}

// ── rule 1, against the database ────────────────────────────────────────

/** Never throws: a failed read is `{ ok: false }`, and the caller refuses. */
export async function readGatewaySetting(read: () => Promise<{ activeGateway: string | null }> = () => store().paymentGateway.settings()): Promise<SettingRead> {
  try {
    const s = await read();
    return { ok: true, activeGateway: s.activeGateway ?? null };
  } catch (e) {
    console.error("[payments] the active payment provider could not be read; refusing checkout", e instanceof Error ? e.message : e);
    return { ok: false };
  }
}

export async function activeCheckoutGateway(): Promise<ActiveChoice> {
  return chooseActiveGateway(await readGatewaySetting(), process.env.PAYMENTS_GATEWAY);
}

/** The readiness a refused choice reports — never a guess at a provider. */
export function readinessForChoice(choice: ActiveChoice) {
  if (choice.ok) return gatewayReadiness(choice.gateway, choice.source);
  return {
    dryRun: PAYMENTS_DRY_RUN,
    gateway: null,
    gatewayImplemented: false,
    credentialsPresent: false,
    webhookSecretPresent: false,
    blockedBy:
      choice.reason === "setting_unreadable"
        ? "The admin console's payment provider could not be read, so no payment can start. It is never guessed."
        : choice.reason === "setting_unknown"
          ? "The admin console names a payment provider this build does not know, so no payment can start."
          : `PAYMENTS_GATEWAY is set to a value that is not a recognised gateway (${PROVIDER_IDS.join(", ")}), ` +
            "so no payment can start — not even a simulated one.",
  };
}

// ── rule 2 ──────────────────────────────────────────────────────────────

/**
 * The adapter for a gateway an ORDER names (or the active one, for a new
 * checkout). In dry run, the mock. A row with no gateway recorded means
 * what it always meant: the PAYMENTS_GATEWAY default.
 *
 * ⚠️  THE ENV DEFAULT IS RETURNED AS `payments()` ITSELF, not as a second
 *     instance, so code that never meets a second provider behaves exactly
 *     as it did before 285 — including under every test that stubs
 *     `payments()`.
 */
export function providerForGateway(gateway: string | null | undefined): PaymentProvider {
  const fallback = payments();
  if (fallback.dryRun) return fallback;
  if (gateway === null || gateway === undefined || gateway === "") return fallback;
  const id = parseProviderId(gateway);
  if (!id) {
    throw new PaymentGatewayNotConfiguredError(String(gateway).slice(0, 40), "select",
      "this order names a payment provider the registry does not list; nothing was sent anywhere.");
  }
  if (id === configuredGateway()) return fallback;
  return loadAdapter(id);
}

/** What `attach_gateway_order` should record: the live provider, or nothing for the mock. */
export function bindingGateway(provider: PaymentProvider): LiveGateway | undefined {
  return provider.dryRun || provider.gateway === "mock" || !provider.gateway ? undefined : provider.gateway;
}

// ── rule 3: may an admin select it? ─────────────────────────────────────

/** How long a passing check is good for before the switch asks for another. */
export const CHECK_VALID_MS = 7 * 24 * 60 * 60 * 1000;

export function isVerified(latest: Pick<PaymentGatewayCheck, "passed" | "checkedAt"> | null | undefined, now = Date.now()): boolean {
  if (!latest || !latest.passed) return false;
  const at = Date.parse(latest.checkedAt);
  return Number.isFinite(at) && now - at <= CHECK_VALID_MS;
}

export type SelectionRefusal =
  | "not_implemented" | "keys_missing" | "webhook_secret_missing" | "mode_unknown" | "not_verified";

export function selectionRefusal(f: {
  implemented: boolean; credentialsPresent: boolean; webhookSecretPresent: boolean;
  modeKnown: boolean; verified: boolean;
}): SelectionRefusal | null {
  if (!f.implemented) return "not_implemented";
  if (!f.credentialsPresent) return "keys_missing";
  if (!f.webhookSecretPresent) return "webhook_secret_missing";
  if (!f.modeKnown) return "mode_unknown";
  if (!f.verified) return "not_verified";
  return null;
}

export const REFUSAL_COPY: Record<SelectionRefusal, string> = {
  not_implemented: "Its adapter is not built yet.",
  keys_missing: "Its API keys are not set in this environment.",
  webhook_secret_missing: "Its webhook secret is not set in this environment.",
  mode_unknown: "Its sandbox/production variable is not set.",
  not_verified: "It has not passed a check in the last 7 days. Run the check first.",
};

export type ProviderStatus = {
  id: ProviderId;
  label: string;
  implemented: boolean;
  handoff: HandoffKind;
  credentialsPresent: boolean;
  webhookSecretPresent: boolean;
  /** The variable names, never their values. */
  credentialNames: readonly string[];
  webhookSecretName: string;
  modeVariable: string | null;
  mode: "test" | "live" | null;
  modeKnown: boolean;
  webhookPath: string;
  lastCheck: PaymentGatewayCheck | null;
  verified: boolean;
  refusal: SelectionRefusal | null;
  selectable: boolean;
  /** Would checkout open on it right now, were it active? (dry run aside) */
  readyForCheckout: boolean;
};

export function providerStatus(id: ProviderId, lastCheck: PaymentGatewayCheck | null, env = process.env, now = Date.now()): ProviderStatus {
  const spec = PROVIDERS[id];
  const keys = providerKeys(id, env);
  const mode = spec.mode(env);
  const modeKnown = spec.modeVariable === null || mode !== null;
  const verified = isVerified(lastCheck, now);
  const refusal = selectionRefusal({ implemented: spec.implemented, ...keys, modeKnown, verified });
  return {
    id, label: spec.label, implemented: spec.implemented, handoff: spec.handoff,
    ...keys,
    credentialNames: spec.credentials, webhookSecretName: spec.webhookSecret,
    modeVariable: spec.modeVariable, mode, modeKnown,
    webhookPath: spec.webhookPath,
    lastCheck, verified, refusal, selectable: refusal === null,
    readyForCheckout: !refusesCheckout(gatewayReadiness(id, "env", env, false)),
  };
}

/** Everything the admin console shows. Reads as the signed-in admin (RLS). */
export async function gatewayConsoleState(): Promise<{
  dryRun: boolean;
  active: ActiveChoice;
  setting: { activeGateway: string | null; updatedAt: string | null } | null;
  envDefault: LiveGateway | null;
  providers: ProviderStatus[];
}> {
  const data = store();
  const [settingRow, checks] = await Promise.all([
    data.paymentGateway.settings().catch(() => null),
    data.paymentGateway.latestChecks().catch(() => ({} as Record<string, PaymentGatewayCheck>)),
  ]);
  const active = chooseActiveGateway(settingRow ? { ok: true, activeGateway: settingRow.activeGateway } : { ok: false }, process.env.PAYMENTS_GATEWAY);
  return {
    dryRun: PAYMENTS_DRY_RUN,
    active,
    setting: settingRow ? { activeGateway: settingRow.activeGateway, updatedAt: settingRow.updatedAt } : null,
    envDefault: parseGateway(process.env.PAYMENTS_GATEWAY),
    providers: PROVIDER_IDS.map((id) => providerStatus(id, checks[id] ?? null)),
  };
}

/**
 * Run a provider's zero-money self-check and record it for `actorId`.
 * The adapter is loaded directly — dry run does not apply, because the
 * question is whether the REAL provider accepts these keys.
 */
export async function runProviderCheck(id: ProviderId, actorId: string): Promise<SelfCheckResult> {
  const spec = PROVIDERS[id];
  let result: SelfCheckResult;
  if (!spec.implemented) {
    result = { passed: false, mode: null, detail: `The ${spec.label} adapter is not built yet.` };
  } else {
    try {
      const adapter = loadAdapter(id);
      result = adapter.selfCheck
        ? await adapter.selfCheck()
        : { passed: false, mode: null, detail: "This adapter has no self-check, so it cannot be verified." };
    } catch (e) {
      // Never echo the error: it can carry a response body.
      console.error(`[payments] ${id} self-check threw`, e instanceof Error ? e.message : e);
      result = { passed: false, mode: spec.mode(process.env), detail: "The check could not complete." };
    }
  }
  await serviceStore().paymentGateway.recordCheck({ actorId, gateway: id, ...result });
  return result;
}

/** The console's switch. The app refuses what Postgres cannot see (keys, adapter); Postgres the rest. */
export async function setActiveGateway(gateway: ProviderId | null, reason: string): Promise<{ activeGateway: string | null }> {
  if (gateway !== null) {
    const checks = await store().paymentGateway.latestChecks();
    const status = providerStatus(gateway, checks[gateway] ?? null);
    if (status.refusal) {
      const { DataError } = await import("@/lib/db");
      throw new DataError(
        status.refusal === "not_verified" ? "GATEWAY_NOT_VERIFIED" : status.refusal === "not_implemented" ? "GATEWAY_NOT_IMPLEMENTED" : "GATEWAY_NOT_READY",
        `${status.label} cannot be selected. ${REFUSAL_COPY[status.refusal]}`,
      );
    }
  }
  return store().paymentGateway.setActive(gateway, reason);
}
