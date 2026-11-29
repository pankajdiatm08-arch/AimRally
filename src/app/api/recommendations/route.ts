import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { smartRecommendationSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { learningRecommendations, rememberLearningSearch } from "@/lib/recommendations/service";

function fromSearchParams(url: URL) {
  return {
    query: url.searchParams.get("q") || null,
    vertical: url.searchParams.get("vertical") || null,
    language: url.searchParams.get("language") || null,
    page: url.searchParams.get("page") || "1",
    limit: url.searchParams.get("limit") || "12",
    shareWithCircles: url.searchParams.get("shareWithCircles") || "false",
  };
}

export async function GET(request: Request) {
  const parsed = smartRecommendationSchema.safeParse(fromSearchParams(new URL(request.url)));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await learningRecommendations({
      query: parsed.data.query || null,
      vertical: parsed.data.vertical || null,
      language: parsed.data.language || null,
      page: parsed.data.page,
      limit: parsed.data.limit,
    }));
  } catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = smartRecommendationSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  if (!parsed.data.query) return fail("VALIDATION_FAILED", "Enter a learning need before saving it.", 422, "query");
  try {
    const signalId = await rememberLearningSearch({ query: parsed.data.query, vertical: parsed.data.vertical || null, language: parsed.data.language || null, shareWithCircles: parsed.data.shareWithCircles });
    // Matching happens only when THIS search is separately promoted to a
    // standing request via POST /api/pool-requests — a plain search here
    // never makes anyone discoverable or triggers a match (110's mutual-
    // consent design).
    return ok({ signalId, sharedWithCircles: parsed.data.shareWithCircles }, 201);
  } catch (error) { return failFromError(error); }
}
