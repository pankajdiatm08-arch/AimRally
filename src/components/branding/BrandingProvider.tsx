"use client";
/**
 * The resolved brand, for client components. Follows `TerminologyProvider`
 * exactly — same shape, same reason: the value is resolved once per request on
 * the server and handed down, so no client component fetches it.
 *
 * The default is the COMPILED brand, which matters for any component rendered
 * outside the provider (tests, error boundaries, the offline shell). Falling
 * back to a real brand rather than to empty strings means a component that
 * escapes the tree still says the product's name.
 */
import { createContext, useContext } from "react";
import { resolveBrand, type ResolvedBrand } from "@/lib/branding/runtime";

/**
 * The resolved brand plus the one thing `resolveBrand` cannot produce.
 *
 * `logoPath` is a storage path, and turning it into a loadable URL needs to
 * sign it — a server capability. So the root layout resolves it once per
 * request (`brandLogoUrl`) and it travels with the rest of the brand, rather
 * than every mark surface signing its own.
 */
export type ActiveBrand = ResolvedBrand & { logoUrl: string | null };

const BrandingContext = createContext<ActiveBrand>({ ...resolveBrand(undefined), logoUrl: null });

export function BrandingProvider({ value, children }: { value: ActiveBrand; children: React.ReactNode }) {
  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBrand(): ActiveBrand {
  return useContext(BrandingContext);
}
