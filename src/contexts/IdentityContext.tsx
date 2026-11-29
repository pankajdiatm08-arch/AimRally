"use client";
/**
 * Identity context. Hydrated once from /api/me by the root layout and
 * shared by every client component, so nothing re-fetches identity.
 */
import { createContext, useContext, useState, useCallback, type ReactNode } from "react";
import { toClientUser, type ClientUser } from "@/contexts/clientIdentity";

export type Role = "learner" | "mentor" | "admin";
export type MembershipStatus = "active" | "pending" | "suspended" | "revoked";

export type Membership = { role: Role; status: MembershipStatus; onboardedAt: string | null };

export type IdentityValue = {
  // No phone and no email: this value is serialised into every HTML page.
  // See clientIdentity.ts.
  user: ClientUser | null;
  roles: Membership[];
  activeRole: Role | null;
  canSwitch: boolean;
  refresh: () => Promise<void>;
};

const Ctx = createContext<IdentityValue | null>(null);

export function IdentityProvider({
  initial,
  children,
}: {
  initial: Omit<IdentityValue, "refresh">;
  children: ReactNode;
}) {
  const [state, setState] = useState(initial);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/me");
    if (!res.ok) return;
    const json = await res.json();
    if (json.ok) {
      // /api/me returns the full record to its owner; the context keeps the
      // same allowlist as the server-rendered value, so the two never differ.
      setState({
        user: json.data.user ? toClientUser(json.data.user.id, json.data.user) : null,
        roles: json.data.roles,
        activeRole: json.data.activeRole,
        canSwitch: json.data.canSwitch,
      });
    }
  }, []);

  return <Ctx.Provider value={{ ...state, refresh }}>{children}</Ctx.Provider>;
}

export function useIdentity(): IdentityValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useIdentity must be used inside <IdentityProvider>");
  return v;
}

/** Convenience: does the user hold this role as active? */
export function useHasRole(role: Role): boolean {
  const { roles } = useIdentity();
  return roles.some((r) => r.role === role && r.status === "active");
}
