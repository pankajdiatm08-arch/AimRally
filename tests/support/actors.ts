/**
 * Actor provisioning.
 *
 * Every actor is unique per run, so scenarios never contend over a shared
 * account and a failed run leaves no state that breaks the next one.
 *
 * Creating an auth user is enough to become a learner: the handle_new_user
 * trigger inserts the profile, the active learner membership and the learner
 * profile row. The suite relies on that rather than reproducing it, because
 * the trigger firing is itself under test.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { env } from "./env";
import * as db from "./db";
import { pollUntil } from "./health";
import type { MentorPoolWorld } from "./world";
import { issueSessionCookies } from "./session";
import type { MembershipStatus, Role } from "./types";

export type Actor = {
  label: string;
  email: string;
  password: string;
  userId: string;
};

function password(): string {
  // Long and random: Supabase projects may enforce a minimum length.
  return `E2e!${randomUUID()}`;
}

export function actorEmail(label: string): string {
  return `${label}+${env.runId}-${randomUUID().slice(0, 6)}@${env.actorEmailDomain}`;
}

/**
 * Create a learner. Records the id for cleanup before anything else can fail,
 * so a mid-arrangement error still leaves a deletable user behind.
 */
export async function createLearner(
  world: MentorPoolWorld,
  label = "learner"
): Promise<Actor> {
  const email = actorEmail(label);
  const secret = password();
  const userId = await db.createAuthUser(email, secret);
  world.createdUserIds.push(userId);

  const actor: Actor = { label, email, password: secret, userId };
  world.actors.set(label, actor);
  return actor;
}

/**
 * Create an admin the way the database demands: granted by someone else.
 *
 * The trigger enforces three conditions — granted_by present, granted_by not
 * the target, and the target internal with an allowlisted email domain — so a
 * second "granter" account is required. The granter needs no admin role of its
 * own; only the RPC checks that, and this arranges state directly.
 */
export async function createAdmin(world: MentorPoolWorld, label = "admin"): Promise<Actor> {
  const granter = await createLearner(world, `${label}-granter`);

  const email = `${label}+${env.runId}-${randomUUID().slice(0, 6)}@${env.adminEmailDomain}`;
  const secret = password();
  const userId = await db.createAuthUser(email, secret);
  world.createdUserIds.push(userId);

  await db.upsertAdminEmailDomain(env.adminEmailDomain);
  world.createdAdminDomains.add(env.adminEmailDomain);

  await db.setInternal(userId, true);
  await db.upsertMembership({
    userId,
    role: "admin",
    status: "active",
    grantedBy: granter.userId,
    reason: "e2e harness",
  });

  /**
   * The scopes row. `role_memberships` says they ARE an admin;
   * `admin_profiles.scopes` says what they may DO, and `requireScope` reads
   * the second. Without this every scope-gated call answered
   * `SCOPE_REQUIRED` — see the note on `upsertAdminProfile`.
   */
  await db.upsertAdminProfile(userId, granter.userId);

  const memberships = await db.getMemberships(userId);
  const adminRow = memberships.find((m) => m.role === "admin");
  if (adminRow?.status !== "active") {
    throw new Error(
      `[actors] admin provisioning did not take for ${email}. ` +
        `Memberships: ${JSON.stringify(memberships)}`
    );
  }

  const actor: Actor = { label, email, password: secret, userId };
  world.actors.set(label, actor);
  return actor;
}

/**
 * Create the account for the "new signup becomes a learner" scenario.
 *
 * Default path is the admin API. What the scenario actually asserts is the
 * on_auth_user_created trigger, which fires identically however the auth.users
 * row appears — and the admin path does not consume the project's transactional
 * email quota. Supabase's built-in SMTP allows only a handful of messages per
 * hour, which is a flake generator in a suite that runs repeatedly.
 *
 * Set E2E_UI_SIGNUP=1 to drive /login instead, on a project with real SMTP.
 * That path exercises signInWithOtp, which creates the unconfirmed auth user
 * and fires the same trigger, but cannot complete sign-in: the app has no
 * /auth/callback route to exchange the emailed code.
 */
export async function signUp(world: MentorPoolWorld, email: string): Promise<string> {
  if (process.env.E2E_UI_SIGNUP !== "1") {
    const userId = await db.createAuthUser(email, password());
    world.createdUserIds.push(userId);
    return userId;
  }

  await world.open("/login");
  await world.page.getByLabel("Email").fill(email);
  await world.page.getByRole("button", { name: /send sign-in link/i }).click();
  await expect(
    world.page.getByText(/check your email/i),
    "sign-in link confirmation should appear"
  ).toBeVisible({ timeout: 20_000 });

  let userId: string | undefined;
  await pollUntil(
    async () => {
      userId = (await db.findProfileByEmail(email))?.id;
      return userId !== undefined;
    },
    { what: `a profile for ${email} after UI signup`, budgetMs: 15_000 }
  );
  if (!userId) throw new Error(`[actors] no profile created for ${email}`);
  world.createdUserIds.push(userId);
  return userId;
}

export async function addRole(
  userId: string,
  role: Role,
  status: MembershipStatus
): Promise<void> {
  await db.upsertMembership({ userId, role, status });
}

/**
 * Put this actor's session into the browser context and make it current.
 *
 * Cookies are cleared first: switching actors without clearing leaves the
 * previous session's cookies in the jar, and the resulting test passes or
 * fails for reasons unrelated to the scenario.
 */
export async function signIn(world: MentorPoolWorld, actor: Actor): Promise<void> {
  await world.context.clearCookies();
  const cookies = await issueSessionCookies(actor.email, actor.password);
  await world.context.addCookies(cookies);
  world.actor = actor;
}

/** The actor the current scenario is acting as. */
export function currentActor(world: MentorPoolWorld): Actor {
  if (!world.actor) {
    throw new Error("[actors] no current actor — a Given step must sign one in first");
  }
  return world.actor;
}
