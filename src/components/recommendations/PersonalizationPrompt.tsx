import { offerPersonalizationPrompt } from "@/lib/recommendations/gate";
import { resolvePersonalization } from "@/lib/recommendations/personalization";
import PersonalizationPromptClient from "./PersonalizationPromptClient";

/**
 * Server half of the one-time prompt (227). Renders nothing unless the admin
 * switch is on, the viewer is a signed-in learner, and they have never
 * answered. Callers also guard on the admin flag they already hold, so with
 * it off this component is not even invoked.
 */
export default async function PersonalizationPrompt({ className }: { className?: string }) {
  const state = await resolvePersonalization();
  return offerPersonalizationPrompt(state) ? <PersonalizationPromptClient className={className} /> : null;
}
