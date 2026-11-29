/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IDLE TIMEOUT — THE ARITHMETIC AND THE SIGNATURE
 * ═══════════════════════════════════════════════════════════════════════
 *  The dialog is the courtesy; the signed deadline is the control. So what
 *  is worth testing is the part an attacker touches: can a cookie be forged,
 *  can it be replayed, can it claim to be valid forever, and does the clock
 *  arithmetic put the boundary where the settings say.
 *
 *  ⚠️  THE SECRET IS STUBBED BEFORE THE MODULE LOADS. `idle.ts` reads
 *      `process.env.SESSION_ACTIVITY_SECRET` at module scope, so a
 *      `vi.stubEnv` after an ordinary top-level import would arrive too late
 *      and every case would silently exercise the not-configured path
 *      instead — passing while testing nothing.
 */
import { describe, expect, it, vi } from "vitest";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
vi.stubEnv("SESSION_ACTIVITY_SECRET", SECRET);

const {
  ACTIVITY_COOKIE, IDLE_DEFAULTS, deadlineFrom, idleEnforceable, idleExempt,
  idleVerdict, isInstalledSession, mintActivityToken, mintInstalledToken, readActivityToken,
} = await import("./idle");

describe("configuration", () => {
  it("is enforceable with a long enough secret", () => {
    expect(idleEnforceable()).toBe(true);
  });

  it("names its cookie once, so middleware and route cannot disagree", () => {
    expect(ACTIVITY_COOKIE).toBe("mp_activity");
  });

  it("defaults to the values migration 147 puts in the column defaults", () => {
    expect(IDLE_DEFAULTS).toEqual({ idleMinutes: 20, graceMinutes: 5 });
  });
});

describe("the deadline", () => {
  it("is idle plus grace from now", () => {
    const now = 1_700_000_000_000;
    expect(deadlineFrom({ idleMinutes: 20, graceMinutes: 5 }, now)).toBe(now + 25 * 60_000);
  });

  it("reflects a changed setting rather than a hardcoded 25 minutes", () => {
    const now = 1_700_000_000_000;
    expect(deadlineFrom({ idleMinutes: 3, graceMinutes: 1 }, now)).toBe(now + 4 * 60_000);
  });
});

describe("idleVerdict", () => {
  const now = 1_700_000_000_000;

  it("is active before the deadline", () => {
    expect(idleVerdict({ expiresAt: now + 1, now })).toBe("active");
  });

  it("is expired AT the deadline, not a second later", () => {
    // Inclusive on purpose: a session whose deadline is exactly now has run
    // out. The alternative is a one-second window where an expired cookie is
    // still honoured, which is the kind of edge that only ever shows up in
    // an incident.
    expect(idleVerdict({ expiresAt: now, now })).toBe("expired");
  });

  it("is expired well past it", () => {
    expect(idleVerdict({ expiresAt: now - 60_000, now })).toBe("expired");
  });
});

describe("the signed cookie", () => {
  it("round-trips the deadline", async () => {
    const expiresAt = Date.now() + 10 * 60_000;
    const token = await mintActivityToken(expiresAt);
    // Second precision, so compare at that resolution.
    expect(await readActivityToken(token)).toBe(Math.floor(expiresAt / 1000) * 1000);
  });

  it("REFUSES a tampered deadline", async () => {
    // The whole point. Somebody who could edit the number would simply never
    // be signed out.
    const token = await mintActivityToken(Date.now() + 60_000);
    const [, signature] = token.split(".");
    const forged = `${Math.floor((Date.now() + 60 * 60_000) / 1000)}.${signature}`;
    expect(await readActivityToken(forged)).toBeNull();
  });

  it("REFUSES a tampered signature", async () => {
    const token = await mintActivityToken(Date.now() + 60_000);
    const [seconds] = token.split(".");
    expect(await readActivityToken(`${seconds}.not-the-real-signature`)).toBeNull();
  });

  it("REFUSES a deadline further out than any setting could justify", async () => {
    // A token minted while the window was at its maximum must not outlive a
    // later decision to shorten it by more than that maximum. 1440 + 60
    // minutes is the schema's own ceiling; a year is not reachable.
    const aYear = Date.now() + 365 * 24 * 60 * 60_000;
    expect(await readActivityToken(await mintActivityToken(aYear))).toBeNull();
  });

  it("accepts a deadline at the ceiling", async () => {
    const atCeiling = Date.now() + (1440 + 60) * 60_000 - 5_000;
    expect(await readActivityToken(await mintActivityToken(atCeiling))).not.toBeNull();
  });

  it("refuses malformed shapes rather than throwing", async () => {
    for (const bad of ["", "no-dot", "..", "abc.def", "12.34.56", "-1.sig"]) {
      expect(await readActivityToken(bad)).toBeNull();
    }
    expect(await readActivityToken(null)).toBeNull();
    expect(await readActivityToken(undefined)).toBeNull();
  });
});

describe("the installed-app exemption", () => {
  it("round-trips the marker", async () => {
    expect(await isInstalledSession(await mintInstalledToken())).toBe(true);
  });

  it("REFUSES an unsigned claim", async () => {
    // Otherwise every browser tab could opt itself out by writing one cookie
    // — which is the entire difference between a signed marker and a boolean.
    expect(await isInstalledSession("installed")).toBe(false);
    expect(await isInstalledSession("installed.")).toBe(false);
    expect(await isInstalledSession("installed.made-up")).toBe(false);
  });

  it("REFUSES a valid signature over a different claim", async () => {
    // A deadline token is `<seconds>.<hmac>` and this is `installed.<hmac>`.
    // Neither may be accepted in the other's place: an activity token must
    // not become a permanent exemption.
    const deadline = await mintActivityToken(Date.now() + 60_000);
    expect(await isInstalledSession(deadline)).toBe(false);
    const [, sig] = deadline.split(".");
    expect(await isInstalledSession(`installed.${sig}`)).toBe(false);
  });

  it("is false when there is no marker at all", async () => {
    expect(await isInstalledSession(null)).toBe(false);
    expect(await isInstalledSession(undefined)).toBe(false);
    expect(await isInstalledSession("")).toBe(false);
  });
});

describe("exempt paths", () => {
  it("lets somebody who has just been timed out reach the login page", () => {
    // Otherwise the redirect target is itself refused and the person is in a
    // loop with no way out.
    expect(idleExempt("/login")).toBe(true);
    expect(idleExempt("/login/phone")).toBe(true);
  });

  it("lets the watcher's own calls through", () => {
    expect(idleExempt("/api/auth/keep-alive")).toBe(true);
    expect(idleExempt("/api/auth/signout")).toBe(true);
  });

  it("does NOT exempt the pages the timeout exists to protect", () => {
    expect(idleExempt("/settings/profile")).toBe(false);
    expect(idleExempt("/admin/flags")).toBe(false);
    expect(idleExempt("/api/payments/refund")).toBe(false);
    expect(idleExempt("/orders")).toBe(false);
  });

  it("does not exempt a path that merely starts with the same letters", () => {
    // `/loginsomething` is not `/login`. A `startsWith` without the boundary
    // check would hand an attacker a trivially crafted exemption.
    expect(idleExempt("/loginner")).toBe(false);
    expect(idleExempt("/authoring")).toBe(false);
  });
});
