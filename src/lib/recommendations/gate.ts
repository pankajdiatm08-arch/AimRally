/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PERSONALIZED RANKING: TWO SWITCHES, ADMIN WINS (227)
 * ═══════════════════════════════════════════════════════════════════════
 *
 *    admin OFF                    → the feature does not exist. No switch,
 *                                   no banner, classic ranking, unchanged.
 *    admin ON, learner null/false → classic ranking.
 *    admin ON, learner true       → the hyper-personal path.
 *
 *  Pure on purpose: no database, no request, no framework. Everything that
 *  reads the world is passed in, so every combination — including a source
 *  that throws — is a unit test rather than a manual check.
 *
 *  ⚠️  EVERY FAILURE RESOLVES TO CLASSIC. An unreadable flag, an unknown
 *      viewer or an unreadable choice is "not personalized" (rule 7: fail
 *      closed). Classic ranking is what the product did before this existed,
 *      so falling back to it can never surprise anybody.
 */

/** The admin switch. Resolved per viewer and audience by `isEnabled`. */
export const PERSONALIZATION_ADMIN_FLAG = "enableHyperPersonalRecommendations";

/** The learner's switch. `null` = never chosen, which is what allows the one-time prompt. */
export type PersonalizationChoice = boolean | null;

export function personalizationActive(adminOn: boolean, userChoice: PersonalizationChoice): boolean {
  return adminOn === true && userChoice === true;
}

export type PersonalizationState = {
  adminOn: boolean;
  /** Signed in and holding an active learner role — the only person a choice belongs to. */
  signedInLearner: boolean;
  choice: PersonalizationChoice;
  /** False when the choice could not be read. Treated as "not on", and never prompted about. */
  choiceKnown: boolean;
  active: boolean;
};

export const PERSONALIZATION_OFF: PersonalizationState = Object.freeze({
  adminOn: false,
  signedInLearner: false,
  choice: null,
  choiceKnown: false,
  active: false,
});

export type PersonalizationSources = {
  adminOn: () => Promise<boolean>;
  /** The signed-in viewer, or null when logged out. */
  viewer: () => Promise<{ userId: string; isLearner: boolean } | null>;
  choice: (userId: string) => Promise<PersonalizationChoice>;
};

/**
 * Resolve both switches. Admin first, and nothing else is read while it is
 * off — "admin off" means the feature executes nothing beyond this check.
 */
export async function resolvePersonalizationFrom(src: PersonalizationSources): Promise<PersonalizationState> {
  let adminOn = false;
  try {
    adminOn = (await src.adminOn()) === true;
  } catch {
    adminOn = false;
  }
  if (!adminOn) return PERSONALIZATION_OFF;

  let viewer: { userId: string; isLearner: boolean } | null = null;
  try {
    viewer = await src.viewer();
  } catch {
    viewer = null;
  }
  if (!viewer || viewer.isLearner !== true) {
    return { adminOn: true, signedInLearner: false, choice: null, choiceKnown: false, active: false };
  }

  try {
    const raw = await src.choice(viewer.userId);
    const choice: PersonalizationChoice = raw === true ? true : raw === false ? false : null;
    return { adminOn: true, signedInLearner: true, choice, choiceKnown: true, active: personalizationActive(true, choice) };
  } catch {
    return { adminOn: true, signedInLearner: true, choice: null, choiceKnown: false, active: false };
  }
}

/** The permanent switch — Settings and the profile step. */
export function showPersonalizationSwitch(state: PersonalizationState): boolean {
  return state.adminOn && state.signedInLearner;
}

/**
 * The one-time prompt on Discover and Search. Only while the learner has
 * never answered: "Not now" records `false`, so it cannot come back. Never
 * shown when the choice could not be read — a prompt for an answer we may
 * already hold is a nag.
 */
export function offerPersonalizationPrompt(state: PersonalizationState): boolean {
  return state.adminOn && state.signedInLearner && state.choiceKnown && state.choice === null;
}
