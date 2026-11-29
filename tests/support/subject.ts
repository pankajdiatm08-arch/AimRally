/**
 * Who "I" refers to in a step.
 *
 * Most scenarios sign an actor in, so "I" is that actor. The signup scenario
 * deliberately has no session — it asserts what a database trigger did — so "I"
 * is the account created by the "no account exists" step.
 *
 * Resolving this in one place keeps steps like `my active role is "learner"`
 * usable from both contexts, which matters because Cucumber has a single step
 * registry: the same sentence cannot have one definition as a Given and another
 * as a Then.
 */
import * as db from "./db";
import type { MentorPoolWorld } from "./world";

export type Subject = {
  userId: string;
  email: string;
  /** True when the browser context carries this subject's session. */
  hasSession: boolean;
};

export async function subject(world: MentorPoolWorld): Promise<Subject> {
  if (world.actor) {
    return { userId: world.actor.userId, email: world.actor.email, hasSession: true };
  }

  if (world.signupEmail) {
    const profile = await db.findProfileByEmail(world.signupEmail);
    if (!profile) throw new Error(`[subject] no profile for ${world.signupEmail}`);
    return { userId: profile.id, email: world.signupEmail, hasSession: false };
  }

  throw new Error(
    "[subject] no subject — a Given must either sign an actor in or name a signup address"
  );
}
