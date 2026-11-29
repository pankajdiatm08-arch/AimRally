/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SMS PROVIDER SEAM
 * ═══════════════════════════════════════════════════════════════════════
 *  Same shape as the notification and storage seams: an interface, a
 *  dry-run implementation, and a real one selected by environment.
 *
 *  ⚠️  DRY RUN IS NOT A CONVENIENCE HERE. India's DLT regime requires every
 *      transactional SMS template to be registered with the telecom
 *      regulator before it can be sent, and that takes 1–3 weeks. Without a
 *      dry-run mode, phone verification — and therefore mentor
 *      registration, and therefore the entire mentor side of the product —
 *      would be blocked on a third party for the whole of that window.
 *      OTP_DRY_RUN logs the code to the server console instead.
 * ═══════════════════════════════════════════════════════════════════════
 */

import { dryRunDefault } from "@/lib/config/env";

export type SmsResult = { ok: true } | { ok: false; reason: string };

export interface SmsProvider {
  readonly channel: "sms";
  readonly dryRun: boolean;
  send(phone: string, message: string): Promise<SmsResult>;
}

/**
 * Dry run unless explicitly disabled, and off by default in production.
 * Shared helper rather than a local string comparison — see
 * src/lib/config/env.ts for why the literal `"production"` test was unsafe.
 */
export const OTP_DRY_RUN = dryRunDefault("OTP_DRY_RUN");

/** Six digits, from a cryptographically secure source — not Math.random(). */
export function generateOtp(randomInt: (max: number) => number): string {
  return String(randomInt(1_000_000)).padStart(6, "0");
}

/**
 * E.164 normalisation for India-first input. Learners type "9876543210",
 * "+91 98765 43210" and "098765-43210" and all mean the same handset; the
 * rate limit and the one-verified-phone rule only work if they normalise to
 * one string.
 */
export function normalisePhone(raw: string): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;

  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 0) return null;

  // Already international.
  if (hasPlus) {
    if (digits.length < 8 || digits.length > 15) return null;
    return `+${digits}`;
  }
  // Bare 10-digit Indian mobile.
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  // 0-prefixed domestic form.
  if (digits.length === 11 && digits.startsWith("0") && /^[6-9]/.test(digits.slice(1))) {
    return `+91${digits.slice(1)}`;
  }
  // 91-prefixed without the plus.
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits.slice(2))) {
    return `+${digits}`;
  }
  return null;
}

const dryRunProvider: SmsProvider = {
  channel: "sms",
  dryRun: true,
  async send(phone, message) {
    console.info(`[otp:dry-run] → ${phone}\n  ${message}`);
    return { ok: true };
  },
};

/**
 * MSG91 — the usual choice for Indian transactional SMS. A plain fetch, not
 * a vendor SDK, so this file needs no seam exemption.
 */
const msg91Provider: SmsProvider = {
  channel: "sms",
  dryRun: false,
  async send(phone, message) {
    const key = process.env.MSG91_AUTH_KEY;
    const sender = process.env.MSG91_SENDER_ID;
    if (!key || !sender) return { ok: false, reason: "sms_not_configured" };

    try {
      const res = await fetch("https://api.msg91.com/api/v2/sendsms", {
        method: "POST",
        headers: { authkey: key, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender,
          route: "4", // transactional
          country: "91",
          sms: [{ message, to: [phone.replace(/^\+/, "")] }],
        }),
      });
      if (!res.ok) return { ok: false, reason: `msg91_${res.status}` };
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : "sms_send_failed" };
    }
  },
};

export function smsProvider(): SmsProvider {
  return OTP_DRY_RUN ? dryRunProvider : msg91Provider;
}
