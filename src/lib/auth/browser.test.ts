/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PASSWORD AUTH REFUSES BEFORE REACHING SUPABASE WHEN THE FLAG IS OFF
 * ═══════════════════════════════════════════════════════════════════════
 *  Found in review: `enableEmailPasswordLogin` only hid the password FIELD
 *  in `LoginForm` — the exported functions themselves had no idea the flag
 *  existed, so calling one directly (devtools, or a future caller that
 *  forgets to check first) still signed someone in. This file is what
 *  proves that gap is closed: `createBrowserClient` must never be called
 *  when `enabled` is false, for every one of the four password functions.
 *
 *  This does NOT prove the flag is unbypassable — it cannot. Supabase Auth
 *  has no idea this app's `feature_flags` table exists, so if the Supabase
 *  PROJECT's own Email provider is switched on, a request straight to
 *  Supabase's REST API succeeds regardless of anything tested here. That
 *  residual door is closed only by leaving the Supabase dashboard's own
 *  provider off, which is a deployment step, not something a unit test can
 *  pin. This file pins the one door this codebase actually controls.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const signInWithPassword = vi.fn();
const signUp = vi.fn();
const resetPasswordForEmail = vi.fn();
const updateUser = vi.fn();
const createBrowserClient = vi.fn(() => ({
  auth: { signInWithPassword, signUp, resetPasswordForEmail, updateUser },
}));

vi.mock("@supabase/ssr", () => ({ createBrowserClient }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("password auth refuses before reaching Supabase when disabled", () => {
  it("signInWithPassword", async () => {
    const { signInWithPassword: fn } = await import("./browser");
    const message = await fn("a@b.com", "whatever-1", false);
    expect(message).toMatch(/not available/i);
    expect(createBrowserClient).not.toHaveBeenCalled();
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it("signUpWithPassword", async () => {
    const { signUpWithPassword: fn } = await import("./browser");
    const result = await fn("a@b.com", "whatever-1", false);
    expect(result.error).toMatch(/not available/i);
    expect(createBrowserClient).not.toHaveBeenCalled();
    expect(signUp).not.toHaveBeenCalled();
  });

  it("sendPasswordReset", async () => {
    const { sendPasswordReset: fn } = await import("./browser");
    const message = await fn("a@b.com", false);
    expect(message).toMatch(/not available/i);
    expect(createBrowserClient).not.toHaveBeenCalled();
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("updatePassword", async () => {
    const { updatePassword: fn } = await import("./browser");
    const message = await fn("whatever-1", false);
    expect(message).toMatch(/not available/i);
    expect(createBrowserClient).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });
});
