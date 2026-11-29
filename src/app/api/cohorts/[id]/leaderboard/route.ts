import { fail, failFromError, failValidation, ok,failDisabled } from "@/lib/api/response";
import { cohortLeaderboardPreferenceSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

async function enabled(): Promise<boolean> {
  return (await isEnabled("enableCohorts"))
    && (await isEnabled("enableCohortSpaces"))
    && (await isEnabled("enableCohortLeaderboard"));
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await enabled())) return failDisabled();
  const { id } = await params;
  try {
    return ok({ entries: await store().cohortSpaces.leaderboard(id) });
  } catch (error) {
    return failFromError(error);
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await enabled())) return failDisabled();
  const parsed = cohortLeaderboardPreferenceSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await params;
  try {
    return ok({ optedIn: await store().cohortSpaces.setLeaderboardOptIn(id, parsed.data.optIn) });
  } catch (error) {
    return failFromError(error);
  }
}
