import { fail, failFromError, ok } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const requestedLimit = Number(new URL(request.url).searchParams.get("limit") ?? 24);
  const limit = Number.isInteger(requestedLimit)
    ? Math.min(Math.max(requestedLimit, 1), 50)
    : 24;
  try { return ok({ candidates: await store().learningCircles.candidates(limit) }); }
  catch (error) { return failFromError(error); }
}
