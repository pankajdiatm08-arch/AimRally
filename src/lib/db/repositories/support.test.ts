/**
 * `toDataError` is the single translator between a driver error and a code the
 * API envelope can map to a status. It had no test, and that is exactly where
 * a defect lived:
 *
 *     A person chose a username somebody else already had, and the product
 *     answered **500 — "Something went wrong. Quote this if you get in
 *     touch."**
 *
 * Nothing had gone wrong, there was nothing to quote, and the one thing they
 * needed to know — pick another — was the one thing the response did not say.
 *
 * The cause is worth stating because it will recur: `codeFromMessage` matches
 * only when the driver's message CONTAINS one of our own code strings.
 * Postgres writes its own prose. So every database-originated rejection that
 * we have not explicitly mapped is a 500 by default, regardless of whether the
 * user did anything wrong.
 *
 * These tests pin the mapping in both directions — the SQLSTATE we translate,
 * and the fallback we must not have broken doing it.
 */
import { describe, expect, it } from "vitest";
import { assertVerdict, toDataError } from "./support";

/**
 * 272: an OTP refusal that writes (a wrong guess counted) is RETURNED, because
 * a raise rolled the count back. The repository must throw it exactly as the
 * raise used to arrive, or the API's code, status and copy would change.
 */
describe("assertVerdict", () => {
  it("throws a refusal verdict as the same DataError the raise produced", () => {
    for (const data of [
      { ok: false, code: "OTP_INCORRECT", message: "OTP_INCORRECT", attempts_left: 3 },
      JSON.stringify({ ok: false, code: "OTP_INCORRECT", message: "OTP_INCORRECT" }),
    ]) {
      expect(() => assertVerdict(data)).toThrow(expect.objectContaining({ code: "OTP_INCORRECT" }));
    }
    expect(() => assertVerdict({ ok: false, code: "OTP_TOO_MANY_ATTEMPTS",
      message: "OTP_TOO_MANY_ATTEMPTS: too many incorrect codes, start again" }))
      .toThrow(expect.objectContaining({ code: "OTP_TOO_MANY_ATTEMPTS" }));
  });

  it("lets success and old-shape results through untouched", () => {
    for (const data of [{ ok: true, matched: true }, { matched: false }, null, undefined, "not json", { phone_verified: true }]) {
      expect(() => assertVerdict(data)).not.toThrow();
    }
  });
});

describe("toDataError", () => {
  it("maps a unique violation to CONFLICT, not INTERNAL_ERROR", () => {
    /**
     * The verbatim shape Postgres produced when a learner typed a username
     * that was taken. `code` is the SQLSTATE; both the bridge driver and the
     * Supabase SDK surface it there.
     */
    const err = toDataError({
      code: "23505",
      message:
        'duplicate key value violates unique constraint "idx_profiles_username_ci"',
    });

    expect(err.code).toBe("CONFLICT");
  });

  it("does not leak the constraint name to the caller", () => {
    /**
     * `idx_profiles_username_ci` names our indexes to whoever triggered the
     * error and a caller can do nothing with it. This is deliberate, so it is
     * asserted rather than left to the next person's judgement.
     */
    const err = toDataError({
      code: "23505",
      message:
        'duplicate key value violates unique constraint "idx_profiles_username_ci"',
    });

    expect(err.message).not.toMatch(/idx_profiles_username_ci/);
    expect(err.message).not.toMatch(/constraint/i);
  });

  it("says what to do about it", () => {
    // A conflict the user can resolve should say so. "Conflict" alone is a
    // status, not an instruction.
    const err = toDataError({ code: "23505", message: "duplicate key value" });
    expect(err.message).toMatch(/already taken|choose another/i);
  });

  it("maps a unique violation regardless of the constraint involved", () => {
    /**
     * Mapped at the shared layer on purpose: every table with a unique index
     * has the same shape. A duplicate cohort join code is as much a conflict
     * as a duplicate username, and neither is a server fault.
     */
    for (const constraint of [
      "cohorts_join_code_key",
      "notification_log_dedupe_key",
      "role_memberships_pkey",
    ]) {
      const err = toDataError({
        code: "23505",
        message: `duplicate key value violates unique constraint "${constraint}"`,
      });
      expect(err.code, constraint).toBe("CONFLICT");
    }
  });

  it("still recognises our own codes carried in the message", () => {
    // The pre-existing path. A raise_exception from plpgsql carries our code
    // string in its message, and that must keep working.
    const err = toDataError({
      code: "P0001",
      message: "FORBIDDEN: only an admin may review a verification",
    });
    expect(err.code).toBe("FORBIDDEN");
  });

  it("falls back for an error that really is ours to fix", () => {
    /**
     * The fallback must survive. `42P01 undefined_table` means a function
     * references something that does not exist — a deploy defect, correctly a
     * 500, and NOT something to reassure the user about. This is the case the
     * CONFLICT mapping must not have swallowed.
     */
    const err = toDataError({
      code: "42P01",
      message: 'relation "feature_flags_for_current_user" does not exist',
    });
    expect(err.code).toBe("INTERNAL_ERROR");
  });

  it("tolerates a null error and an error with no code", () => {
    expect(toDataError(null).code).toBe("INTERNAL_ERROR");
    expect(toDataError({ message: "  " }).code).toBe("INTERNAL_ERROR");
  });

  it("honours an explicit fallback", () => {
    expect(toDataError({ message: "opaque" }, "NOT_FOUND").code).toBe("NOT_FOUND");
  });
});
