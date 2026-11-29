/**
 * Deployment topology, separate from the application environment.
 *
 * `native` means the core runtime is operated on infrastructure controlled
 * by the platform team: Postgres/Auth/Storage through the Supabase-compatible
 * seam, Jitsi on an operator-selected host, in-app notifications and the
 * first-party analytics ledger. It does NOT mean "one ZIP with no
 * infrastructure"; DNS, TLS, backups, SMTP and compute still have to exist.
 *
 * `managed` keeps the same application code while allowing managed vendors
 * behind the existing seams.
 */
export type DeploymentProfile = "native" | "managed";

export function deploymentProfile(): DeploymentProfile {
  const raw = (process.env.DEPLOYMENT_PROFILE ?? "managed").trim().toLowerCase();
  if (raw === "native" || raw === "managed") return raw;
  throw new Error(
    `Refusing to start: DEPLOYMENT_PROFILE="${process.env.DEPLOYMENT_PROFILE}" is not recognised. ` +
    "Use native or managed."
  );
}

export const DEPLOYMENT_PROFILE = deploymentProfile();
export const IS_NATIVE_PROFILE = DEPLOYMENT_PROFILE === "native";
