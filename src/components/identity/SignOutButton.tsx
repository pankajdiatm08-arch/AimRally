"use client";
/**
 * ⚠️  ALWAYS VISIBLE WHEN SIGNED IN — found missing entirely for anyone
 *     with a single role. `RoleSwitcher` renders nothing for the ~95% case
 *     (its own comment: "no dead UI") and sign-out lived only inside that
 *     dropdown, so a learner-only or mentor-only account had no way to
 *     sign out anywhere in the product. This is deliberately its own
 *     control, not folded back into RoleSwitcher, so it stays visible
 *     regardless of how many roles someone holds.
 */
import { useState } from "react";
import { signOutAndReload } from "@/lib/auth/browser";
import { useIdentity } from "@/contexts/IdentityContext";
import { clearOfflineMaterials } from "@/lib/offline/encryptedStore";

export default function SignOutButton({ className }: { className?: string }) {
  const [busy, setBusy] = useState(false);
  const { user } = useIdentity();

  async function go() {
    setBusy(true);
    try {
      // Saved materials are deliberately cleared on sign-out so another
      // person using the same browser profile cannot open them. Sign-out
      // continues even if browser storage is unavailable.
      if (user) await clearOfflineMaterials(user.id).catch(() => undefined);
      await signOutAndReload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className={className} disabled={busy} onClick={() => void go()}>
      {busy ? "Signing out…" : "Sign out"}
    </button>
  );
}
