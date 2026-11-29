/**
 * 284. The published contact details — what /contact shows, and the shapes
 * a value must have before an admin can save it.
 *
 * ⚠️  THE PATTERNS MUST STAY IDENTICAL TO 284's COLUMN CHECKS AND TO
 *     `admin_set_contact_settings`. Postgres is the boundary; these give the
 *     console a readable message instead of a `23514`.
 *
 * ⚠️  ONLY WHAT IS SET IS SHOWN. A contact page that prints "TBD", an empty
 *     phone label or a placeholder address reads as a business that is not
 *     there. With nothing configured the page still gives two real ways in:
 *     the brand support address and the Help form.
 */
import type { ContactSettings } from "@/lib/db/types";

export const CONTACT_EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
export const CONTACT_PHONE_RE = /^\+?[0-9][0-9 -]{6,18}[0-9]$/;

export type ContactLine =
  | { kind: "email"; label: string; value: string; href: string }
  | { kind: "phone"; label: string; value: string; href: string }
  | { kind: "address"; label: string; value: string };

const clean = (v: string | null | undefined): string | null => {
  const s = (v ?? "").trim();
  return s === "" ? null : s;
};

/**
 * The lines the contact page renders, in order. `fallbackEmail` is the
 * compiled brand support address, used only when no email is configured;
 * an invalid or empty fallback is dropped rather than printed.
 */
export function contactLines(settings: ContactSettings, fallbackEmail: string | null | undefined): ContactLine[] {
  const lines: ContactLine[] = [];

  const configured = clean(settings.supportEmail);
  const email = configured ?? clean(fallbackEmail);
  if (email && CONTACT_EMAIL_RE.test(email)) {
    lines.push({ kind: "email", label: "Email", value: email, href: `mailto:${email}` });
  }

  const phone = clean(settings.supportPhone);
  if (phone && CONTACT_PHONE_RE.test(phone)) {
    lines.push({ kind: "phone", label: "Phone", value: phone, href: `tel:${phone.replace(/[^0-9+]/g, "")}` });
  }

  const address = clean(settings.postalAddress);
  if (address) lines.push({ kind: "address", label: "Postal address", value: address });

  return lines;
}
