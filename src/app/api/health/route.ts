import { ok } from "@/lib/api/response";
import { DB_CONFIGURED, DB_DRIVER, MOCK_DB, PGLITE_DB } from "@/lib/db";
import { BOOT_ID } from "@/lib/db/bootId";
import { DEPLOYMENT_PROFILE } from "@/lib/config/deployment";

/**
 * ⚠️  WHICH RELEASE IS ANSWERING? WITHOUT THIS, A DEPLOY CANNOT FAIL.
 *
 *     `deploy-qa.yml` has a step named "Wait for the new QA release" that
 *     polls this endpoint until it sees `"status":"up"`. The old release
 *     answers that perfectly well.
 *
 *     So the whole pipeline could report success having shipped nothing:
 *     `curl -X POST "$RENDER_DEPLOY_HOOK"` returns 200 the instant Render
 *     ACCEPTS the trigger, not when the build succeeds. If that build then
 *     fails, the previous version keeps serving, the health poll goes green
 *     on the first attempt, and the E2E suite runs happily against code that
 *     was never deployed — green ticks the whole way down.
 *
 *     A liveness probe answers "is something up". A deploy gate has to
 *     answer "is the thing I just built up", and those are different
 *     questions. Reporting the commit is what makes the second one askable.
 *
 *     `RENDER_GIT_COMMIT` is set by Render at runtime. The others are
 *     fallbacks for other hosts and for local builds; null is honest rather
 *     than a lie, and the workflow treats a null as "cannot confirm" and
 *     fails rather than passing.
 *
 *     One name per host, so the commit gate survives a change of host
 *     (docs/HOSTING_SWITCH.md): Vercel and Railway expose their own system
 *     variable; a plain VPS has none, so its deploy must pass `GIT_COMMIT`.
 */
const RELEASE =
  process.env.RENDER_GIT_COMMIT ??
  process.env.VERCEL_GIT_COMMIT_SHA ??
  process.env.RAILWAY_GIT_COMMIT_SHA ??
  process.env.GIT_COMMIT ??
  process.env.SOURCE_VERSION ??
  null;

export async function GET() {
  return ok({
    status: "up",
    release: RELEASE,
    dbConfigured: DB_CONFIGURED,
    driver: DB_DRIVER,
    deploymentProfile: DEPLOYMENT_PROFILE,
    /**
     * ⚠️  LOCAL DRIVERS ONLY, AND IT EXISTS FOR ONE CALLER.
     *
     *     A persona session is now scoped to the server process that issued
     *     it (`src/lib/db/bootId.ts`), so a `mock_uid` cookie without the
     *     matching `mock_boot` reads as signed out. That is the point — it
     *     is what stops a restart leaving the previous admin logged in.
     *
     *     But `tests/support/session.ts` CONSTRUCTS the cookie by hand
     *     rather than calling `/api/dev/mock-signin`, because it signs in as
     *     profiles the scenario just created rather than as a fixed persona.
     *     It cannot know the boot id, so without this every cucumber browser
     *     scenario would be silently signed out — and would fail as "should
     *     be signed in", far from the cause.
     *
     *     Omitted entirely off a local driver: it is a per-process random
     *     uuid that reveals nothing, but an unused field in a production
     *     health payload is one more thing to explain.
     */
    ...(MOCK_DB || PGLITE_DB ? { bootId: BOOT_ID } : {}),
    ts: new Date().toISOString(),
  });
}
