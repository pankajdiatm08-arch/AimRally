/**
 * ═══════════════════════════════════════════════════════════════════════
 *  AUTH GUARDS — PORTABILITY SEAM #2
 * ═══════════════════════════════════════════════════════════════════════
 *  Route handlers call these. They never touch the Supabase SDK directly,
 *  and since the data-store facade landed they do not touch a query builder
 *  either — identity comes from store().identity.
 *
 *  ⚠️  THE SECURITY RULE, STATED ONCE:
 *      The `active_role` cookie is a PERFORMANCE HINT, never an authority.
 *      Every guard below re-validates against role_memberships in the
 *      database. A forged cookie grants nothing.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { cookies } from "next/headers";
import { store } from "@/lib/db";
import type { Membership, Role } from "@/lib/db";

export type { Membership, Role };

export type Identity = {
  userId: string;
  email: string | null;
  memberships: Membership[];
  activeRoles: Role[];
  activeRole: Role | null;
  canSwitch: boolean;
};

export const ACTIVE_ROLE_COOKIE = "active_role";

/**
 * Resolve the caller's identity and role memberships from the database.
 * Returns null when unauthenticated.
 */
export async function getIdentity(): Promise<Identity | null> {
  const data = store();
  const user = await data.identity.currentUser();
  if (!user) return null;

  const memberships = await data.identity.getMemberships(user.id);

  const activeRoles = memberships
    .filter((m) => m.status === "active")
    .map((m) => m.role);

  // The cookie is only a hint. It is honoured ONLY if it names a role the
  // user actually holds as active. Otherwise we fall back to a held role.
  const hinted = (await cookies()).get(ACTIVE_ROLE_COOKIE)?.value as Role | undefined;
  const activeRole: Role | null =
    hinted && activeRoles.includes(hinted)
      ? hinted
      : activeRoles[0] ?? null;

  return {
    userId: user.id,
    email: user.email,
    memberships,
    activeRoles,
    activeRole,
    canSwitch: activeRoles.length > 1,
  };
}

export type GuardFailure = { ok: false; status: 401 | 403; code: string; message: string };
export type GuardSuccess = { ok: true; identity: Identity };
export type GuardResult = GuardSuccess | GuardFailure;

/** Require any authenticated user. */
export async function requireAuth(): Promise<GuardResult> {
  const identity = await getIdentity();
  if (!identity) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", message: "Sign in required." };
  }
  return { ok: true, identity };
}

/**
 * Require one of the given roles, held with status 'active'.
 *
 * 401 = not signed in.  403 = signed in but lacking the role.
 * Keeping those distinct matters: it tells the UI whether to show a login
 * prompt or an access-denied message.
 */
export async function requireRole(allowed: Role[]): Promise<GuardResult> {
  const identity = await getIdentity();
  if (!identity) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", message: "Sign in required." };
  }
  const held = identity.activeRoles.some((r) => allowed.includes(r));
  if (!held) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: `Requires one of: ${allowed.join(", ")}.`,
    };
  }
  return { ok: true, identity };
}

/** Convenience for the many admin-only routes. */
export function requireAdmin(): Promise<GuardResult> {
  return requireRole(["admin"]);
}

/**
 * The four admin scopes (migration 023). A boundary drawn by CONSEQUENCE
 * rather than by screen.
 *
 * ⚠️  A FIFTH SCOPE WAS ADDED HERE AND THEN REMOVED AGAIN (215 / 217).
 *
 *     LeadOps briefly shipped a `growth` scope. It was withdrawn because
 *     widening this union is not a local change: it alters what
 *     `requireScope` can be asked for everywhere, what the scope grant
 *     API will accept, what the mock RLS model generates, and what the
 *     admin console offers — for a module that lives entirely outside
 *     /admin and is reached through its own gate at `/sales`.
 *
 *     LeadOps is now authorised by the sales cookie in
 *     `src/lib/demo/owner.ts` and reads through `serviceStore()`; its
 *     tables carry RLS with no policy at all, so no product session of
 *     any kind can read them. Adding a scope here to reach it would be
 *     strictly more exposure, not less.
 */
export type AdminScope = "verification" | "finance" | "safety" | "platform";

/**
 * Require the admin role AND a specific scope.
 *
 * ⚠️  THIS IS THE SECOND LINE, NOT THE FIRST. Every scoped action is also
 *     checked inside its security-definer RPC, so the restriction holds
 *     at the database even for a route somebody forgets to guard. This
 *     exists so the API can refuse early with a useful message, and so a
 *     page can hide a control it knows will fail.
 *
 *     `SCOPE_REQUIRED` is deliberately not `FORBIDDEN`: the difference
 *     between "you are not an admin" and "you are, but not for this" is
 *     the difference between a dead end and a next step.
 */
export async function requireScope(scope: AdminScope): Promise<GuardResult> {
  const guard = await requireRole(["admin"]);
  if (!guard.ok) return guard;

  const scopes = await store().identity.myScopes();
  if (!scopes.includes(scope)) {
    return {
      ok: false,
      status: 403,
      code: "SCOPE_REQUIRED",
      message: `This action needs the ${scope} scope. Ask a platform admin.`,
    };
  }
  return guard;
}

/** What the caller may do, for a UI that hides rather than dead-ends. */
export async function myScopes(): Promise<AdminScope[]> {
  const identity = await getIdentity();
  if (!identity) return [];
  return (await store().identity.myScopes()) as AdminScope[];
}
