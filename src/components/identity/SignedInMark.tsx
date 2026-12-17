/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO AM I SIGNED IN AS
 * ═══════════════════════════════════════════════════════════════════════
 *  The header showed the brand mark and the brand name to everybody, signed
 *  in or not, so there was nothing on screen that answered "whose account
 *  is this?" — on a shared machine, in a demo with eight personas, or after
 *  switching roles, that is the first question a person has.
 *
 *  ⚠️  INITIALS, NOT AN AVATAR IMAGE. There is no avatar upload in this
 *      product and inventing one would mean a storage path, a moderation
 *      question and a default-image decision. Initials need none of that,
 *      never fail to load, and cannot leak anything the name does not.
 *
 *  ⚠️  A GREETING IS NOT AN IDENTITY CLAIM. The name shown here comes from
 *      the profile the guard already resolved for this request. It is never
 *      read from the `active_role` cookie or anything else the browser can
 *      set — see guards.ts on why that cookie is a hint and never an
 *      authority.
 *
 *  Hidden below `sm` on purpose: on a phone the header already carries a
 *  bell, a role switcher and a hamburger, and a greeting is the least
 *  important of them. The initials stay, because that is the part that
 *  answers the question.
 */
import { brand } from "@/config/brand";
import Link from "next/link";

/**
 * One or two letters from a display name.
 *
 * "Anita Qualifier" → AQ · "Pankaj" → P · "Ravi Kumar Singh" → RS (first
 * and last, not the first two — a middle name is the least identifying
 * part). Falls back to the brand mark when there is no name at all, which
 * happens for an account created by phone before onboarding.
 */
export function initialsOf(fullName: string | null | undefined): string {
  const parts = String(fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return brand.mark;
  if (parts.length === 1) return parts[0]!.charAt(0).toUpperCase();
  return (parts[0]!.charAt(0) + parts[parts.length - 1]!.charAt(0)).toUpperCase();
}

/** The name to greet somebody by: their first name, not the whole thing. */
export function firstNameOf(fullName: string | null | undefined): string | null {
  const first = String(fullName ?? "").trim().split(/\s+/).filter(Boolean)[0];
  return first ?? null;
}

export default function SignedInMark({
  fullName,
}: {
  fullName: string | null | undefined;
}) {
  const initials = initialsOf(fullName);
  const first = firstNameOf(fullName);

  return (
    <Link href="/settings/profile" className="flex items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" aria-label="Open your profile">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-[13px] font-bold tracking-tight text-primary-foreground" aria-hidden>
        {initials}
      </span>
      {first && (
        <span className="hidden text-sm font-semibold text-foreground sm:inline">
          {/* "Hi" rather than "Welcome": they may have been here all day. */}
          Hi, {first}
        </span>
      )}
      {/* The visible text is decorative duplication of the name; screen
          readers get one clear statement instead of "A Q, Hi Anita". */}
      <span className="sr-only">Signed in as {fullName ?? "your account"}</span>
    </Link>
  );
}
