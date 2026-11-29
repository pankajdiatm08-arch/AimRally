import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import BrandingConsole from "./BrandingConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Brand and theme" };

export default async function BrandingPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Admin access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  /**
   * ⚠️  THE FLAG STATE IS SHOWN, NOT ENFORCED, AND THAT IS DELIBERATE.
   *
   *     404-ing this page when `enableRuntimeBranding` is off would be the
   *     usual pattern, and it would be wrong here: an operator whose palette
   *     has just been switched off needs to be able to SEE what is stored so
   *     they can fix or clear it. Hiding the console would leave rows they
   *     cannot read and cannot edit.
   *
   *     Nothing leaks by showing it — the values are already public via
   *     `effective_runtime_branding`, and the page is behind platform scope
   *     anyway. What the flag controls is whether the values RENDER, which is
   *     `getConfig()`'s job.
   */
  const active = await isEnabled("enableRuntimeBranding");
  return <BrandingConsole flagOn={active} />;
}
