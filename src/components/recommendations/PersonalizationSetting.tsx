import { showPersonalizationSwitch } from "@/lib/recommendations/gate";
import { resolvePersonalization } from "@/lib/recommendations/personalization";
import PersonalizationSwitch from "./PersonalizationSwitch";

/**
 * Server half of the permanent switch (227). Renders NOTHING — no element,
 * hidden or otherwise — unless the admin switch is on for this viewer and
 * they are a signed-in learner. Never-chosen shows as off: default OFF.
 */
export default async function PersonalizationSetting() {
  const state = await resolvePersonalization();
  if (!showPersonalizationSwitch(state)) return null;
  return <PersonalizationSwitch initial={state.choice === true} />;
}
