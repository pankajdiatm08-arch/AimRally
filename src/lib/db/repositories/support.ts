/**
 * Shared plumbing for the repositories. Nothing here is exported past
 * src/lib/db — it is the inside of the portability seam.
 */
import { codeFromMessage } from "@/lib/api/codes";
import { db, dbAdmin } from "../client";
import { DataError } from "../types";

/** Request-scoped client. Every query is subject to RLS. */
export type Client = Awaited<ReturnType<typeof db>>;

export type QueryError = { message?: string; code?: string } | null;

/**
 * Turn a driver error into a DataError carrying a code the API can map.
 *
 * The code list is shared with the API envelope (src/lib/api/codes.ts) on
 * purpose: these two used to keep separate lists, and any code added to one
 * and not the other silently became a 500 instead of the specific rejection
 * it was.
 */
export function toDataError(error: QueryError, fallback = "INTERNAL_ERROR"): DataError {
  const raw = (error?.message ?? "").trim();

  /**
   * ⚠️  A UNIQUE VIOLATION IS A CONFLICT, NOT A SERVER ERROR.
   *
   *     `codeFromMessage` matches only when the driver's message CONTAINS one
   *     of our own code strings. Postgres says
   *
   *         duplicate key value violates unique constraint
   *         "idx_profiles_username_ci"
   *
   *     which contains none of them, so it fell through to the fallback and
   *     the API answered **500 INTERNAL_ERROR — "Something went wrong. Quote
   *     this if you get in touch."**
   *
   *     Measured on the ordinary case of a person choosing a username someone
   *     else already has. That is not a server fault, there is nothing to
   *     quote, and the one thing they need to know — pick another — was the
   *     one thing the response did not say.
   *
   *     Mapped here rather than in one route because every table with a
   *     unique index has the same shape: a taken username, a duplicate join
   *     code, a repeated invite. `23505` is the SQLSTATE; the bridge and the
   *     Supabase SDK both surface it on `error.code`.
   *
   *     The constraint NAME is deliberately dropped from the message. It
   *     names our indexes to whoever triggered the error, and a caller can do
   *     nothing with `idx_profiles_username_ci`.
   */
  if (error?.code === "23505") {
    return new DataError("CONFLICT", "That value is already taken. Choose another.");
  }

  /**
   * ⚠️  AN RLS REFUSAL IS A PERMISSION ANSWER, NOT A SERVER FAULT.
   *
   *     Exactly the same defect as `23505` above, one row up the same
   *     function, found the same way — by a real request rather than by
   *     reading. `PUT /api/mentor/profile` answered **500 INTERNAL_ERROR**
   *     for every valid bio, because `mentor_profiles` had an UPDATE policy
   *     and no INSERT policy and the write is an upsert (see migration 210).
   *     Postgres said
   *
   *         new row violates row-level security policy for table
   *         "mentor_profiles"
   *
   *     which contains none of our own code strings, so it fell through to
   *     the fallback. The partner was told to quote a correlation id for
   *     something no support person could have fixed, and the log was the
   *     only place the real reason existed.
   *
   *     `42501` is `insufficient_privilege`, which covers both a policy
   *     refusal and a missing table grant. Either way the caller is not
   *     permitted, and saying so is both truthful and more useful than a
   *     correlation id.
   *
   *     The table name is deliberately dropped, for the same reason
   *     `idx_profiles_username_ci` is dropped above: it names our schema to
   *     whoever triggered the error and they can do nothing with it.
   */
  if (error?.code === "42501") {
    return new DataError("FORBIDDEN", "You are not allowed to change that.");
  }

  /**
   * ⚠️  A NUL BYTE IS BAD INPUT, NOT A CRASH. Postgres refuses `\u0000` in a
   *     text value with "invalid byte sequence for encoding UTF8: 0x00", and
   *     that reached the caller as a 500 too. JSON permits the character,
   *     Postgres does not, so the boundary has to have an opinion — and
   *     "your text contains a character we cannot store" is an answer the
   *     sender can act on.
   *
   *     `22021` is `character_not_in_repertoire`. Also matched on the
   *     message because the Supabase SDK does not always surface a code for
   *     it, and a fallback that only works sometimes is the thing being
   *     fixed here.
   */
  if (error?.code === "22021" || /invalid byte sequence for encoding/i.test(raw)) {
    return new DataError(
      "VALIDATION_FAILED",
      "That text contains a character we cannot store. Remove any unusual symbols and try again."
    );
  }

  return new DataError(codeFromMessage(raw) ?? fallback, raw || fallback);
}

/** Throw on a failed write. Reads generally tolerate an empty result instead. */
export function assertOk(error: QueryError, fallback = "INTERNAL_ERROR"): void {
  if (error) throw toDataError(error, fallback);
}

/**
 * ⚠️  272. A REFUSAL THAT WRITES COMES BACK AS A VALUE, NOT AN ERROR.
 *
 *     `raise` rolls back the request's transaction, so an OTP check that
 *     counted a wrong guess and then raised OTP_INCORRECT counted nothing,
 *     and the five-guess cap never tripped. Those refusals now RETURN
 *     `{ ok: false, code, message }` so the write commits. `message` is word
 *     for word what the raise used to say, so this throws exactly the
 *     DataError `assertOk` used to — same code, same status, same copy.
 *
 *     Call it AFTER `assertOk`: refusals that write nothing still raise.
 */
export function assertVerdict(data: unknown): void {
  const v = (typeof data === "string" ? safeParse(data) : data) as
    { ok?: unknown; code?: unknown; message?: unknown } | null;
  if (v && typeof v === "object" && v.ok === false) {
    const message = typeof v.message === "string" ? v.message : String(v.code ?? "");
    throw toDataError({ message });
  }
}

function safeParse(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * The driver hands back `any` because no generated Supabase types are
 * checked in. Casting through `unknown` here — once, at the seam — is what
 * keeps `any` out of every other file.
 */
export function asRows<T>(data: unknown): T[] {
  return (data ?? []) as T[];
}

export function asRow<T>(data: unknown): T | null {
  return (data ?? null) as T | null;
}

/**
 * The tracks a shopfront may list: `verticals.enabled`, the same switch the
 * search functions join on and `getConfig()` builds its payload from.
 *
 * ⚠️  DORMANT TRACKS ARE ABSENT, NOT HIDDEN (CLAUDE.md), AND THE BROWSE
 *     LISTINGS DID NOT KNOW. `sessions_public_read` and
 *     `campaigns_public_read` say nothing about the track, and rightly — a
 *     shared link to a class must open, and a learner already enrolled must
 *     still reach it. So `/discover`, the landing page, `/api/sessions`,
 *     `/api/campaigns`, the sitemap and the partner demand board would all
 *     have listed a class in a switched-off track. No seeded class sat in
 *     one until 270's personas; theirs do, on purpose.
 *
 *     Fails closed (rule 7): a failed read means no track is live, so the
 *     listing is empty rather than showing something switched off.
 */
export async function enabledTrackKeys(sb: Client): Promise<string[]> {
  const { data, error } = await sb.from("verticals").select("key").eq("enabled", true);
  if (error) return [];
  return asRows<{ key: string }>(data).map((r) => r.key);
}

export { db, dbAdmin, DataError };
