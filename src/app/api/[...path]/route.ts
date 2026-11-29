/**
 * Unknown `/api/*` paths answer a JSON 404, not the HTML not-found page.
 *
 * Why: the HTML 404 renders inside the root layout, so it carries the RSC
 * payload of whoever is signed in. On 6 Oct 2026 that payload included the
 * caller's own phone number (fixed in `src/contexts/clientIdentity.ts`), and
 * a `POST /api/calls/<id>/signal` that fell through to it was how it was
 * found. A client that calls a mistyped or retired endpoint also deserves the
 * envelope it parses, not 78 KB of markup that `res.json()` throws on.
 *
 * Precedence: Next matches static and dynamic segments before a catch-all,
 * so every real route under `/api` keeps winning. This answers only what
 * would otherwise have fallen through to not-found. Done here rather than in
 * middleware because middleware cannot know which routes exist.
 */
import { fail } from "@/lib/api/response";

const notFound = () => fail("NOT_FOUND", "There is nothing at this address.", 404);

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
