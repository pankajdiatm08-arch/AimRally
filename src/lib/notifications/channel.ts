/**
 * Pure channel-routing decision, kept separate from service.ts so it is
 * unit-testable without a database.
 */
import type { NotificationTarget } from "./types";

export type ChannelPreference = "whatsapp" | "email";
export type ResolvedChannel = "whatsapp" | "email" | "in_app";
export type ChannelAvailability = { email: boolean; whatsapp: boolean };

/**
 * Resolve a reachable, feature-enabled outbound channel. The in-product
 * notification log is the durable fallback and is always available.
 *
 * Preference is honoured where possible, but never at the cost of silently
 * dropping a transactional notice because one paid transport is disabled.
 */
export function resolveInitialChannel(
  preferred: ChannelPreference,
  target: Pick<NotificationTarget, "phone" | "email">,
  availability: ChannelAvailability = { email: true, whatsapp: true }
): ResolvedChannel {
  const whatsappReachable = availability.whatsapp && Boolean(target.phone);
  const emailReachable = availability.email && Boolean(target.email);

  if (preferred === "whatsapp" && whatsappReachable) return "whatsapp";
  if (preferred === "email" && emailReachable) return "email";
  if (emailReachable) return "email";
  if (whatsappReachable) return "whatsapp";
  return "in_app";
}
