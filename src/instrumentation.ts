/**
 * ═══════════════════════════════════════════════════════════════════════
 *  UNCAUGHT SERVER ERRORS → reportError
 * ═══════════════════════════════════════════════════════════════════════
 *  Until this file existed, the only road into `reportError` was
 *  `failFromError` in src/lib/api/response.ts — a route that CAUGHT its
 *  failure. Everything that escaped instead (a server component that threw
 *  during render, a route handler with no try/catch, a server action,
 *  middleware) went to Next's own stderr line and nowhere else: no
 *  correlation id, no redaction, no Sentry.
 *
 *  `onRequestError` is Next's hook for exactly that set (stable since 15;
 *  signature checked against node_modules/next/dist/server/instrumentation/
 *  types.d.ts in 15.5.26). Next has already filtered out its own control
 *  flow — `redirect()`, `notFound()`, bail-outs and aborted responses never
 *  reach it (app-render/create-error-handler.js).
 *
 *  Lives in `src/` because the app does: Next looks for this file next to
 *  the `app` directory.
 */
import type { Instrumentation } from "next";
import { newCorrelationId, reportError } from "@/lib/observability/errors";

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  /**
   * ⚠️  THE DIGEST IS THE CORRELATION ID WHEN THERE IS ONE.
   *
   *     src/app/error.tsx shows the learner `error.digest` and asks them to
   *     quote it. Next sets that digest on the error before calling this
   *     hook, so using it here makes the reference on the learner's screen
   *     the same string as the `correlation_id` tag in Sentry and the id in
   *     the console line. A fresh id would be a second reference that no
   *     learner ever sees.
   *
   *     It is passed as the correlation id rather than as an `extra`
   *     field on purpose: digests are long runs of digits, and the
   *     redactor would (correctly, by its rules) read one as a phone number.
   */
  const digest =
    typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  reportError(error, {
    correlationId: digest ?? newCorrelationId(),
    // The route PATTERN (`/sessions/[id]`), never `request.path`: the real
    // path can carry a username or a query string with an email in it.
    // Request headers are not read at all — they hold the session cookie.
    where: `${request.method} ${context.routePath}`,
    extra: {
      routerKind: context.routerKind,
      routeType: context.routeType,
      renderSource: context.renderSource,
      revalidateReason: context.revalidateReason,
    },
  });
  // Not awaited and nothing returned: Next awaits this hook on some paths,
  // and a report must never hold up the response it is reporting on.
};
