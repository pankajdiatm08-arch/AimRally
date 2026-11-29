/**
 * ═══════════════════════════════════════════════════════════════════════
 *  READING A REQUEST BODY THAT MIGHT NOT BE AN OBJECT
 * ═══════════════════════════════════════════════════════════════════════
 *  216 route handlers use this idiom:
 *
 *      const body = await req.json().catch(() => ({}));
 *
 *  It looks total and is not. `.catch` fires when the body cannot be PARSED —
 *  but `null`, `[1,2,3]`, `"a string"` and `123` are all valid JSON, so
 *  `JSON.parse` succeeds and hands back something that is not an object.
 *
 *  ⚠️  `null` IS THE ONE THAT BITES, BECAUSE typeof null === "object".
 *
 *      Every structural guard people write — `typeof body === "object"` — lets
 *      it through, and the next property access throws:
 *
 *          TypeError: Cannot read properties of null (reading 'installed')
 *
 *      A malformed-input sweep found this crashing five endpoints with a 500,
 *      including the payments webhook, where the route's own comment explains
 *      that a 500 makes the gateway retry forever. One unauthenticated
 *      request with the four characters `null`.
 *
 *  ⚠️  THE 212 ROUTES THAT PASS THE BODY STRAIGHT TO ZOD WERE ALREADY SAFE,
 *      and are deliberately left alone. `schema.safeParse(null)` fails
 *      cleanly and the route answers 422 — correct, and a mass edit of 216
 *      files to change nothing would be all risk and no gain. This exists for
 *      the handful that read a property BEFORE validating, which is the only
 *      place the hole is reachable.
 */

/**
 * The parsed body when it is a plain object, and `{}` for anything else —
 * `null`, an array, a bare scalar, or a body that would not parse at all.
 *
 * Arrays are excluded on purpose. An array has no named properties, so
 * `body.reason` is `undefined` rather than an error, which reads as "the
 * field was omitted" instead of "this is the wrong shape entirely".
 */
export async function readJsonObject(req: Request): Promise<Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return {};
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}
