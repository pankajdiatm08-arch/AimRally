/**
 * ════════════════════════════════════════════════════════════════════════
 *  WHAT THE BROWSER IS TOLD ABOUT THE SIGNED-IN PERSON, AND NOTHING MORE
 * ════════════════════════════════════════════════════════════════════════
 *  The root layout hands this to `<IdentityProvider>`, so it is serialised
 *  into the RSC payload of EVERY HTML response: every page, every error page,
 *  and the not-found page that a mistyped or not-yet-compiled API path falls
 *  through to. On 6 Oct 2026 a `POST /api/calls/<id>/signal` that fell
 *  through to that 404 page carried the caller's own phone digits, and so did
 *  `/`, `/settings/profile` and every other page, for every signed-in person.
 *
 *  No client component reads a phone number or an email address from the
 *  context. They read `id`, the roles and the active role. So neither field
 *  belongs here. A screen that genuinely shows the number renders it on the
 *  server, or fetches `/api/me` for itself.
 *
 *  This is an ALLOWLIST on purpose. Spreading a profile and deleting the
 *  known-sensitive keys would quietly start shipping the next column that
 *  someone adds to `Profile`.
 */
import type { Profile } from "@/lib/db/types";

export type ClientUser = {
  id: string;
  fullName: string | null;
  phoneVerified: boolean;
  preferredLanguage: Profile["preferredLanguage"];
  timezone: string;
  isInternal: boolean;
};

type ClientUserSource = Pick<Profile, "fullName" | "phoneVerified" | "preferredLanguage" | "timezone" | "isInternal">;

export function toClientUser(id: string, source: ClientUserSource): ClientUser {
  return {
    id,
    fullName: source.fullName ?? null,
    phoneVerified: source.phoneVerified === true,
    preferredLanguage: source.preferredLanguage,
    timezone: source.timezone,
    isInternal: source.isInternal === true,
  };
}
