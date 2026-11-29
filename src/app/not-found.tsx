import Link from "next/link";
import { brand } from "@/config/brand";

export const metadata = { title: "Page not found" };

/**
 * ⚠️  THIS PAGE CARRIES REAL WEIGHT NOW.
 *
 *     Roughly thirty pages used to answer "this feature is switched off",
 *     which told a visitor two things they should never learn from us: that
 *     the capability exists, and that somebody chose to withhold it. A
 *     dormant feature is ABSENT, not hidden — the same rule the verticals
 *     already follow. All of those pages now call `notFound()` and land
 *     here, so this had to stop being Next.js's bare default.
 *
 *     Deliberately says nothing about why. No flag names, no "not enabled
 *     for your account", no "ask an administrator" — every one of those is
 *     an invitation to go asking about something that may never ship.
 *     Offer the way back and stop talking.
 */
export default function NotFound() {
  return (
    <main id="main-content" className="mx-auto flex max-w-lg flex-col items-center px-4 py-20 text-center">
      <p className="eyebrow">{brand.name}</p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight">
        We could not find that page
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        The link may be out of date, or the address may have a typo in it.
      </p>

      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href="/" className="btn-primary">Go to the home page</Link>
        <Link href="/search" className="btn-ghost">Search for a class</Link>
      </div>

      <p className="mt-10 text-xs text-muted-foreground">
        If you followed a link from us and expected something here,{" "}
        <Link href="/support" className="underline">tell us</Link> and we will
        look into it.
      </p>
    </main>
  );
}
