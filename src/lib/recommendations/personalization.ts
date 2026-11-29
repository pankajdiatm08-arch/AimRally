/**
 * Both personalization switches, resolved for the current request (227).
 * The decision itself is `gate.ts`, which is pure; this only wires it to the
 * flag resolver, the session and the learner's stored choice.
 */
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { PERSONALIZATION_ADMIN_FLAG, resolvePersonalizationFrom, type PersonalizationState } from "./gate";

export function resolvePersonalization(): Promise<PersonalizationState> {
  return resolvePersonalizationFrom({
    adminOn: () => isEnabled(PERSONALIZATION_ADMIN_FLAG),
    viewer: async () => {
      const identity = await getIdentity();
      return identity ? { userId: identity.userId, isLearner: identity.activeRoles.includes("learner") } : null;
    },
    choice: (userId) => store().personalization.myChoice(userId),
  });
}
