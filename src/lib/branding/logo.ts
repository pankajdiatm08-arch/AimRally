/**
 * Turns the configured `brand.logoPath` into something a browser can load.
 *
 * `logoPath` is a STORAGE PATH, never a URL — that is the portability seam's
 * rule and `LOGO_PATH_RE` enforces it (no scheme, no `//`, no traversal). So
 * nothing could render it until something resolved a URL, which is why the
 * key was validated, unit-tested, admin-editable and displayed by precisely
 * zero components.
 *
 * ⚠️  RESOLVED SERVER-SIDE, ONCE PER REQUEST, AND HANDED DOWN.
 *
 *     Signing is a server capability, so a client component cannot do it.
 *     The root layout resolves this alongside `resolveBrand` and passes it
 *     through `BrandingProvider`, so the header, the footer and any future
 *     mark surface all read one value that was computed once.
 *
 * ⚠️  FAILS TO THE LETTERMARK, NEVER TO AN ERROR OR AN EMPTY FRAME.
 *
 *     A path pointing at an object that is missing, moved or in a bucket
 *     that does not exist yet must degrade to the lettermark — which is the
 *     product's NORMAL identity, not a failure state. Returning null here
 *     covers the server-side failures; `<BrandIdentity>` covers the one
 *     this cannot see, a URL that signs fine and then 404s in the browser.
 */
import { SIGNED_URL_TTL_SECONDS, storage } from "@/lib/storage";

/**
 * A fourth bucket, and a different answer again to "who may read this": a
 * logo is the most public image the product has, whereas the existing three
 * are never-public, public-once-published and public-once-approved. It is
 * also the only one with no per-user prefix, because it belongs to the
 * installation rather than to a person.
 */
export const BRANDING_BUCKET = "branding";

export async function brandLogoUrl(logoPath: string | null): Promise<string | null> {
  if (!logoPath) return null;
  try {
    return await storage(BRANDING_BUCKET).signedUrl(logoPath, SIGNED_URL_TTL_SECONDS);
  } catch {
    return null;
  }
}
