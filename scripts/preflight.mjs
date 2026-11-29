#!/usr/bin/env node
/**
 * Production seam preflight. Configuration-only switching is useful only
 * when a deploy can prove which implementations are active.
 *
 * Native profile means operator-controlled infrastructure and first-party
 * product services. It does not mean no compute, SMTP, DNS, backups or
 * scheduler. Razorpay remains the licensed money-moving boundary when the
 * payment flags are enabled.
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";

function loadEnvFile(name) {
  const path = join(process.cwd(), name);
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

const args = process.argv.slice(2);
const envArg = (() => {
  const i = args.indexOf("--env");
  return i !== -1 ? args[i + 1] : null;
})();
const fileEnv = loadEnvFile(".env.local");
const E = (key) => process.env[key] ?? fileEnv[key] ?? "";
const yes = (key, fallback = false) => {
  const raw = E(key).trim().toLowerCase();
  if (!raw) return fallback;
  return ["1", "true", "yes", "on"].includes(raw);
};

const ENV_ALIASES = {
  "": "development", dev: "development", develop: "development",
  development: "development", local: "development", test: "development",
  qa: "qa", staging: "qa", stage: "qa",
  prod: "production", production: "production", live: "production",
};
const declared = (envArg ?? E("NEXT_PUBLIC_APP_ENV") ?? "").trim().toLowerCase();
const APP_ENV = ENV_ALIASES[declared];
if (!APP_ENV) {
  console.error(`\n  ✗ NEXT_PUBLIC_APP_ENV="${declared}" is not recognised.\n    Use development, qa or production.\n`);
  process.exit(1);
}

const profile = (E("DEPLOYMENT_PROFILE") || "managed").trim().toLowerCase();
if (!["native", "managed"].includes(profile)) {
  console.error(`\n  ✗ DEPLOYMENT_PROFILE="${profile}" is not recognised. Use native or managed.\n`);
  process.exit(1);
}
const native = profile === "native";
const wantReal = APP_ENV !== "development";
const isProd = APP_ENV === "production";

const supabaseConfigured = Boolean(E("NEXT_PUBLIC_SUPABASE_URL")) &&
  Boolean(E("NEXT_PUBLIC_SUPABASE_ANON_KEY")) &&
  !E("NEXT_PUBLIC_SUPABASE_URL").includes("YOUR");
const serviceRoleConfigured = Boolean(E("SUPABASE_SERVICE_ROLE_KEY"));
const explicitDriver = E("DB_DRIVER") || E("NEXT_PUBLIC_DB_DRIVER");
const driver = explicitDriver === "supabase" ? "supabase"
  : explicitDriver === "mock" ? "mock"
  : E("NEXT_PUBLIC_MOCK_DB") === "1" ? "mock"
  : supabaseConfigured ? "supabase" : "mock";

const dryRun = (name) => {
  const explicit = E(name);
  if (explicit === "false") return false;
  if (explicit === "true") return true;
  return !isProd;
};

const notificationProfile = (E("NOTIFICATION_PROFILE") || (native ? "in_app" : "provider")).toLowerCase();
const authMode = (E("NEXT_PUBLIC_AUTH_MODE") || "hybrid").trim().toLowerCase();
const validAuthModes = ["google_only", "microsoft_only", "oauth_only", "email_only", "hybrid"];
const emailAuthRequired = authMode === "email_only" || authMode === "hybrid";
const googleConfigured = yes("GOOGLE_OAUTH_CONFIGURED", false);
const microsoftConfigured = yes("MICROSOFT_OAUTH_CONFIGURED", false);
const oauthRequired = ["google_only", "microsoft_only", "oauth_only", "hybrid"].includes(authMode);
const oauthReady = authMode === "google_only" ? googleConfigured
  : authMode === "microsoft_only" ? microsoftConfigured
  : !oauthRequired || googleConfigured || microsoftConfigured;
const phoneOtpRequired = yes("PHONE_OTP_REQUIRED", false);
const guestEmailRequired = yes("GUEST_SUPPORT_EMAIL_ENABLED", !native);
const liveVideoRequired = yes("LIVE_VIDEO_REQUIRED", native);
const liveScreenShareRequired = yes("LIVE_SCREEN_SHARE_REQUIRED", false);
const paymentsRequired = yes("PAYMENTS_REQUIRED", false);
const payoutsRequired = yes("PAYOUTS_REQUIRED", false);
const digiLockerRequired = yes("DIGILOCKER_REQUIRED", false);
const nativeAnalytics = yes("NATIVE_ANALYTICS_ENABLED", native);
const errorSink = (E("ERROR_SINK") || (native ? "structured_log" : "console")).toLowerCase();

// Mirrors `paymentsReadiness()`: Razorpay keys only count while Razorpay is
// the selected gateway. With PAYMENTS_GATEWAY=cashfree (a placeholder) or an
// unknown value, leftover Razorpay keys must not read as "payments ready".
const paymentsGateway = (E("PAYMENTS_GATEWAY") || "razorpay").trim().toLowerCase() || "razorpay";
const razorpayReady = !dryRun("PAYMENTS_DRY_RUN") && paymentsGateway === "razorpay" &&
  Boolean(E("RAZORPAY_KEY_ID") && E("RAZORPAY_KEY_SECRET") && E("RAZORPAY_WEBHOOK_SECRET"));
const providerNotificationsReady = !dryRun("NOTIFICATIONS_DRY_RUN") &&
  Boolean(E("WHATSAPP_TOKEN") || E("RESEND_API_KEY"));
const inAppNotifications = notificationProfile === "in_app";
const supportEmailReady = !guestEmailRequired || (
  !dryRun("NOTIFICATIONS_DRY_RUN") &&
  Boolean(E("RESEND_API_KEY") && E("RESEND_WEBHOOK_SECRET"))
);
const otpReady = !phoneOtpRequired || (!dryRun("OTP_DRY_RUN") && Boolean(E("MSG91_AUTH_KEY")));
const liveProvider = (E("LIVE_PROVIDER") || "mock").trim().toLowerCase();
const jitsiReady = ["jitsi", "auto"].includes(liveProvider) && Boolean(E("JITSI_HOST"));
const realtimeKitReady = ["cloudflare_realtimekit", "auto"].includes(liveProvider) && Boolean(
  (E("CLOUDFLARE_REALTIMEKIT_ACCOUNT_ID") || E("CLOUDFLARE_ACCOUNT_ID")) &&
  E("CLOUDFLARE_REALTIMEKIT_APP_ID") && E("CLOUDFLARE_REALTIMEKIT_API_TOKEN") &&
  E("CLOUDFLARE_REALTIMEKIT_PARTICIPANT_SECRET") &&
  E("CLOUDFLARE_REALTIMEKIT_HOST_PRESET") && E("CLOUDFLARE_REALTIMEKIT_GUEST_PRESET")
);
const realtimeKitScreenShareReady = realtimeKitReady && Boolean(
  E("CLOUDFLARE_REALTIMEKIT_SCREENSHARE_HOST_PRESET") &&
  E("CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET")
);
const managedLiveReady = ["daily", "hundred_ms"].includes(liveProvider);
const liveReady = !liveVideoRequired || realtimeKitReady || jitsiReady || managedLiveReady;
const analyticsReady = nativeAnalytics || Boolean(E("NEXT_PUBLIC_POSTHOG_KEY"));
/**
 * ⚠️  A DSN IS NOT A SINK, AND THIS GATE PASSED AS THOUGH IT WERE.
 *
 *     `deliver()` in src/lib/observability/errors.ts is explicit: with
 *     SENTRY_DSN set and no SDK installed it writes
 *     "SENTRY_DSN is set but the SDK is not installed" and returns false.
 *     The error goes nowhere. Preflight meanwhile reported "external error
 *     sink configured", `real: true`, and let a production deploy through.
 *
 *     A green light over a black hole is worse than a red one, because the
 *     operator stops looking. So ask the question the runtime actually
 *     asks — is there something that will SEND? — rather than the question
 *     that is cheap to ask.
 *
 *     Since 3 Oct 2026 the answer can be yes without an SDK: `deliver()`
 *     POSTs a Sentry envelope over plain `fetch`. So a DSN counts when
 *     EITHER an @sentry/* package is installed OR the built-in transport is
 *     in errors.ts — and, in both cases, only when the DSN parses by the
 *     same rules `parseDsn()` applies. A DSN `deliver()` would reject is
 *     the same black hole as before, so it is reported as one.
 *
 *     ⚠️  READY HERE MEANS "WILL ATTEMPT DELIVERY", NOT "DELIVERED". Nothing
 *         offline can prove an event arrives; throw one deliberate error
 *         after the first deploy with a DSN and look for it in Sentry.
 */
const sentrySdkInstalled = (() => {
  try {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
      .some((dep) => dep.startsWith("@sentry/"));
  } catch {
    return false;
  }
})();
const builtinSentryTransport = (() => {
  try {
    const src = readFileSync(join(process.cwd(), "src", "lib", "observability", "errors.ts"), "utf8");
    return src.includes("export function parseDsn") && src.includes("application/x-sentry-envelope");
  } catch {
    return false;
  }
})();
/** Mirrors `parseDsn()` in src/lib/observability/errors.ts — keep the two in step. */
const sentryDsnParses = (() => {
  const raw = E("SENTRY_DSN").trim();
  if (!raw) return false;
  try {
    const url = new URL(raw);
    const projectId = url.pathname.split("/").filter(Boolean).pop() ?? "";
    return url.protocol === "https:" &&
      /^[0-9a-zA-Z]+$/.test(decodeURIComponent(url.username)) &&
      /^\d+$/.test(projectId);
  } catch {
    return false;
  }
})();
const externalErrorSinkReady = sentryDsnParses && (sentrySdkInstalled || builtinSentryTransport);
const errorReady = errorSink === "structured_log" || externalErrorSinkReady;
const strongSecret = (key) => E(key).trim().length >= 32;
const coreSecretsReady = strongSecret("CRON_SECRET") && strongSecret("LIVE_ROOM_SECRET") && strongSecret("OTP_HASH_SECRET");
const routeReady = !payoutsRequired || yes("RAZORPAY_ROUTE_READY", false);
const digiLockerReady = !digiLockerRequired || Boolean(
  E("DIGILOCKER_REQUESTER_CLIENT_ID") && E("DIGILOCKER_REQUESTER_CLIENT_SECRET") && E("DIGILOCKER_REDIRECT_URI")
);
const backupReady = !isProd || yes("BACKUP_RESTORE_VERIFIED", false);
const publicBrandReady = !isProd || Boolean(
  E("NEXT_PUBLIC_BRAND_NAME").trim() &&
  E("NEXT_PUBLIC_BRAND_SLOGAN").trim() &&
  E("NEXT_PUBLIC_SUPPORT_EMAIL").trim()
);

const seams = [
  {
    name: "Topology",
    real: true,
    detail: native ? "NATIVE — operator-controlled core services" : "MANAGED — provider-backed seams allowed",
    blocking: false,
  },
  {
    name: "Public brand",
    real: publicBrandReady,
    detail: publicBrandReady
      ? `${E("NEXT_PUBLIC_BRAND_NAME") || "local default"} · slogan/support identity configured`
      : "production must explicitly configure name, slogan and support email",
    fix: "Set NEXT_PUBLIC_BRAND_NAME, NEXT_PUBLIC_BRAND_SLOGAN and NEXT_PUBLIC_SUPPORT_EMAIL after brand/domain clearance.",
    blocking: isProd,
  },
  {
    name: "Database",
    real: driver === "supabase" && supabaseConfigured && serviceRoleConfigured,
    detail: driver === "supabase"
      ? "Supabase-compatible Postgres/Auth/Storage seam"
      : "CSV mock under mock-data/",
    fix: "Set DB_DRIVER=supabase, Supabase-compatible URL/anon key and service-role key.",
    blocking: wantReal,
  },
  {
    name: "Auth callback",
    real: supabaseConfigured && Boolean(E("NEXT_PUBLIC_APP_URL")),
    detail: supabaseConfigured ? "passwordless callback configured by application URL" : "mock persona sign-in",
    fix: "Set NEXT_PUBLIC_APP_URL and Supabase-compatible auth keys; allowlist /auth/callback.",
    blocking: wantReal,
  },
  {
    name: "OAuth sign-in",
    real: !wantReal || oauthReady,
    detail: !oauthRequired
      ? "disabled by auth mode"
      : oauthReady
        ? `configured provider(s): ${[googleConfigured ? "Google" : "", microsoftConfigured ? "Microsoft/Outlook" : ""].filter(Boolean).join(" + ")}`
        : "required by auth mode but no OAuth provider is attested",
    fix: "Enable Google and/or Microsoft Azure in Supabase Auth, test the callback, then set the matching *_OAUTH_CONFIGURED attestation.",
    blocking: wantReal && oauthRequired,
  },
  {
    name: "Auth email",
    real: !wantReal || !emailAuthRequired || yes("AUTH_EMAIL_DELIVERY_CONFIGURED", false),
    detail: !emailAuthRequired
      ? "not required by the selected OAuth-only mode"
      : yes("AUTH_EMAIL_DELIVERY_CONFIGURED", false)
        ? "custom SMTP/email delivery confirmed by operator"
        : "required but not confirmed — production magic links may never arrive",
    fix: "Configure custom SMTP and test a real magic link, or use an OAuth-only auth mode.",
    blocking: wantReal && emailAuthRequired,
  },
  {
    name: "Private storage",
    real: !wantReal || (supabaseConfigured && yes("STORAGE_BUCKETS_VERIFIED", false)),
    detail: yes("STORAGE_BUCKETS_VERIFIED", false)
      ? "private buckets verified"
      : "bucket privacy has not been attested",
    fix: "Create/verify the five private buckets (verification-documents, session-materials, note-attachments, media and branding), then set STORAGE_BUCKETS_VERIFIED=true.",
    blocking: wantReal,
  },
  {
    name: "Payments",
    real: razorpayReady,
    detail: dryRun("PAYMENTS_DRY_RUN")
      ? "mock aggregator — no money moves"
      : paymentsGateway === "cashfree"
        ? "PAYMENTS_GATEWAY=cashfree selects a placeholder adapter — checkout refuses (docs/PAYMENTS_GATEWAY_SWITCH.md)"
      : paymentsGateway !== "razorpay"
        ? `PAYMENTS_GATEWAY=${JSON.stringify(paymentsGateway)} is not a recognised gateway — checkout refuses`
      : !E("RAZORPAY_KEY_ID")
        ? "dry run OFF but Razorpay credentials are incomplete"
        : `Razorpay (${E("RAZORPAY_KEY_ID").startsWith("rzp_live") ? "LIVE" : "test"} keys)`,
    fix: "Set Razorpay key id/secret/webhook secret and PAYMENTS_DRY_RUN=false.",
    blocking: isProd && paymentsRequired,
  },
  {
    name: "Razorpay Route",
    real: routeReady,
    detail: payoutsRequired
      ? (routeReady ? "linked-account/Route onboarding attested" : "payouts required but Route is not attested")
      : "optional until payouts are enabled",
    fix: "Complete Razorpay Route approval and linked-account test onboarding, then set RAZORPAY_ROUTE_READY=true.",
    blocking: isProd && payoutsRequired,
  },
  {
    name: "DigiLocker Requester",
    real: digiLockerReady,
    detail: digiLockerRequired
      ? (digiLockerReady ? "approved Requester configuration present" : "required but Requester credentials/callback are incomplete")
      : "optional; reviewed document references remain available",
    fix: "Complete API Setu/DigiLocker Requester onboarding or set DIGILOCKER_REQUIRED=false.",
    blocking: isProd && digiLockerRequired,
  },
  {
    name: "Backup restore",
    real: backupReady,
    detail: backupReady ? "operator has recorded a successful restore drill" : "no successful production-like restore drill attested",
    fix: "Restore a QA backup into an isolated project, verify it, then set BACKUP_RESTORE_VERIFIED=true.",
    blocking: isProd,
  },
  {
    name: "Phone OTP",
    real: otpReady,
    detail: phoneOtpRequired
      ? (otpReady ? "external OTP delivery configured" : "required but provider/delivery is not configured")
      : "optional — email sign-in remains available",
    fix: "Configure MSG91 or set PHONE_OTP_REQUIRED=false when phone sign-in is intentionally disabled.",
    blocking: isProd && phoneOtpRequired,
  },
  {
    name: "Notifications",
    real: inAppNotifications || providerNotificationsReady,
    detail: inAppNotifications
      ? "first-party in-app inbox is authoritative"
      : providerNotificationsReady
        ? "external delivery channel configured"
        : "no active delivery channel",
    fix: "Use NOTIFICATION_PROFILE=in_app, or configure email/WhatsApp delivery.",
    blocking: isProd,
  },
  {
    name: "Guest support email",
    real: supportEmailReady,
    detail: guestEmailRequired
      ? (supportEmailReady ? "Resend + signed delivery webhooks" : "enabled but not fully configured")
      : "disabled — signed-in/in-app support remains available",
    fix: "Configure Resend + webhook, or set GUEST_SUPPORT_EMAIL_ENABLED=false and present in-app support only.",
    blocking: isProd && guestEmailRequired,
  },
  {
    name: "Core secrets",
    real: !wantReal || coreSecretsReady,
    detail: coreSecretsReady
      ? "cron, live-room ticket and OTP/recovery secrets are configured"
      : "one or more first-party signing secrets are missing or shorter than 32 characters",
    fix: "Run npm run secrets:generate and set CRON_SECRET, LIVE_ROOM_SECRET and OTP_HASH_SECRET.",
    blocking: wantReal,
  },
  {
    name: "Cron workers",
    real: strongSecret("CRON_SECRET"),
    detail: strongSecret("CRON_SECRET") ? "secret set for sweep/outbox workers" : "no strong secret — scheduled work fails closed",
    fix: "Set CRON_SECRET and schedule campaign-sweep plus integration-dispatch.",
    blocking: wantReal,
  },
  {
    name: "Live video",
    real: liveReady,
    detail: realtimeKitReady
      ? "Cloudflare RealtimeKit credentials and presets are configured"
      : jitsiReady
        ? `Jitsi at ${E("JITSI_HOST")}${native ? " (native/self-hosted profile)" : ""}`
        : managedLiveReady
          ? `${liveProvider} selected; provider credentials still require a real smoke test`
          : liveVideoRequired
            ? `required, but LIVE_PROVIDER=${liveProvider} is not ready`
            : "in-product text room available; audio/video is feature-flag optional",
    fix: "Configure Cloudflare RealtimeKit, Jitsi, Daily or 100ms; otherwise deliberately set LIVE_VIDEO_REQUIRED=false.",
    blocking: isProd && liveVideoRequired,
  },
  {
    name: "Live screen share",
    real: !liveScreenShareRequired || realtimeKitScreenShareReady,
    detail: realtimeKitScreenShareReady
      ? "RealtimeKit host + learner screen-share presets are configured; runtime flag still controls entitlement"
      : liveScreenShareRequired
        ? "required but RealtimeKit screen-share presets are incomplete"
        : "optional; feature flag stays safe-off unless explicit RealtimeKit screen-share presets are configured",
    fix: "Configure CLOUDFLARE_REALTIMEKIT_SCREENSHARE_HOST_PRESET and CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET, verify those presets allow screen publishing, then enable enableLiveScreenShare for the intended rollout.",
    blocking: isProd && liveScreenShareRequired,
  },
  {
    name: "Error records",
    real: errorReady,
    detail: errorSink === "structured_log"
      ? "first-party correlation-id JSON logs; deployment must retain/alert on them"
      : externalErrorSinkReady
        ? (sentrySdkInstalled
          ? "Sentry via an installed @sentry/* SDK"
          : "Sentry via the built-in envelope transport (no SDK) — confirm one event arrives after deploy")
        : !E("SENTRY_DSN")
          ? "console only"
          : !sentryDsnParses
            ? "SENTRY_DSN is set but is not an https DSN with a key and numeric project id — deliver() ignores it, errors reach nothing"
            : "SENTRY_DSN is set but no Sentry transport exists in errors.ts or as a package — errors reach nothing",
    fix: "Set SENTRY_DSN to the project's DSN (https://<key>@<host>/<project-id>), or set ERROR_SINK=structured_log with retained platform logs.",
    blocking: isProd,
  },
  {
    name: "Analytics",
    real: analyticsReady,
    detail: nativeAnalytics
      ? "first-party product event ledger"
      : E("NEXT_PUBLIC_POSTHOG_KEY") ? "PostHog" : "console only",
    fix: "Set NATIVE_ANALYTICS_ENABLED=true or configure PostHog.",
    blocking: isProd,
  },
];

const pad = (s, n) => s + " ".repeat(Math.max(0, n - s.length));
console.log(`\n  Preflight — ${APP_ENV.toUpperCase()} / ${profile.toUpperCase()}\n`);
let blockers = 0;
let warnings = 0;
for (const seam of seams) {
  const mark = seam.real ? "✓" : seam.blocking ? "✗" : "·";
  const tag = seam.real ? "READY" : seam.blocking ? "BLOCK" : "OPTION";
  console.log(`  ${mark} ${pad(seam.name, 20)} ${pad(tag, 7)} ${seam.detail}`);
  if (!seam.real) {
    if (seam.blocking) { blockers++; console.log(`      → ${seam.fix}`); }
    else warnings++;
  }
}

const hardFails = [];
if (isProd && driver === "mock") hardFails.push("DB_DRIVER resolves to mock in production.");
if (isProd && E("RAZORPAY_KEY_ID").startsWith("rzp_test")) hardFails.push("Razorpay TEST keys are present in production.");
if (payoutsRequired && !paymentsRequired) hardFails.push("PAYOUTS_REQUIRED=true requires PAYMENTS_REQUIRED=true.");
if (APP_ENV === "qa" && E("RAZORPAY_KEY_ID").startsWith("rzp_live")) hardFails.push("Razorpay LIVE keys are present in QA.");
if (native && liveVideoRequired && !["jitsi", "mock"].includes(liveProvider)) {
  hardFails.push("Native profile allows self-hosted Jitsi only; use DEPLOYMENT_PROFILE=managed for Cloudflare RealtimeKit/Daily/100ms.");
}
if (notificationProfile !== "in_app" && notificationProfile !== "provider") {
  hardFails.push(`NOTIFICATION_PROFILE="${notificationProfile}" is invalid; use in_app or provider.`);
}
if (!validAuthModes.includes(authMode)) {
  hardFails.push(`NEXT_PUBLIC_AUTH_MODE="${authMode}" is invalid; use google_only, microsoft_only, oauth_only, email_only or hybrid.`);
}
if (hardFails.length) {
  console.log("\n  Hard failures:");
  hardFails.forEach((f) => console.log(`    ✗ ${f}`));
}

console.log("");
if (blockers === 0 && hardFails.length === 0) {
  console.log(`  ✓ Ready for ${APP_ENV}.` + (warnings ? ` (${warnings} optional seam(s) remain.)` : ""));
  console.log("");
  process.exit(0);
}
console.log(`  ✗ ${blockers + hardFails.length} blocker(s), ${warnings} warning(s). Not ready for ${APP_ENV}.\n`);
process.exit(1);
