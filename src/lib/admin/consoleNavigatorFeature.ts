import { store } from "@/lib/db";

/** A global staff-console convenience switch, never a per-person experiment. */
export const ADMIN_CONSOLE_NAVIGATOR_FLAG = "enableAdminConsoleNavigator";

/**
 * The directory must agree with the flag console's global kill switch even
 * when a dual-role admin's browser is currently in learner or mentor mode.
 * Listed rollouts and per-user overrides intentionally do not expose it.
 */
export async function adminConsoleNavigatorEnabled(): Promise<boolean> {
  try {
    const flag = (await store().config.listFlags())
      .find((item) => item.key === ADMIN_CONSOLE_NAVIGATOR_FLAG);
    return flag?.enabled === true && flag.rollout === "all" && flag.parentKey === null;
  } catch {
    return false;
  }
}
