"use client";
/**
 * Sign-out as a DropdownMenuItem, for use inside MobileMenu's content.
 *
 * Not `SignOutButton` wrapped in `asChild` — Radix's `asChild` clones its
 * own props (including the ref and select/keyboard handlers) onto the
 * child, which only works if the child forwards them onto a real DOM
 * node. `SignOutButton` doesn't, so this uses `onSelect` directly instead,
 * the same way RoleSwitcher's own sign-out item already does.
 */
import { useState } from "react";
import { signOutAndReload } from "@/lib/auth/browser";
import { useIdentity } from "@/contexts/IdentityContext";
import { clearOfflineMaterials } from "@/lib/offline/encryptedStore";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

export default function SignOutMenuItem() {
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
    <DropdownMenuItem disabled={busy} onSelect={() => void go()}>
      {busy ? "Signing out…" : "Sign out"}
    </DropdownMenuItem>
  );
}
