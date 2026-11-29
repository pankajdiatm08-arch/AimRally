/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  THE TEST CODE MUST NEVER BE RETURNED BY A PRODUCTION SERVER
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  In dry-run mode the sign-in and sign-up responses carry `devCode`, and the
 *  forms print it on screen — which is the only reason phone auth is testable
 *  before an SMS provider clears DLT registration.
 *
 *  ⚠️  IF THAT FIELD EVER SURVIVES INTO PRODUCTION, THE OTP IS NOT AN OTP.
 *
 *      Anyone who can POST to `/api/auth/phone-signin/send` with somebody
 *      else's number would be handed the code in the response body. The
 *      second factor becomes a formality, and account recovery follows.
 *
 *  Both call sites are guarded by TWO independent conditions — `OTP_DRY_RUN`
 *  and `!IS_PRODUCTION` — so switching dry-run on in a production deployment
 *  still does not leak it. This test asserts that shape at the source, rather
 *  than trusting a reviewer to notice a missing clause in a spread.
 *
 *  A static read, deliberately: the alternative is importing the modules with
 *  a faked `NODE_ENV`, which tests the mock's idea of production rather than
 *  the code that ships.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Any line that assigns something to `devCode`, excluding the type
 * declarations (`devCode?: string`).
 */
/*
 * The lookbehind is load-bearing. Without it this also matched the FALSE arm
 * of `typeof json.data?.devCode === "string" ? json.data.devCode : null` —
 * a ternary colon reads exactly like an object key — and reported the two
 * forms as unguarded producers of a secret they only ever receive.
 */
const ASSIGNS = /(?<![.\w$])devCode\s*:\s*(?!string\b|undefined\b)/;

/**
 * A PASS-THROUGH hands on a value the auth seam already decided to include —
 * `result.devCode` in a route, `json.data.devCode` in a form. It cannot leak
 * anything the seam withheld, because the field is simply absent.
 *
 * ORIGINATION is `devCode: code` — a freshly generated secret. That is the
 * only shape that needs the guard, and the only one this test polices.
 */
const PASS_THROUGH = /devCode\s*:\s*[A-Za-z_$][\w$]*(\?)?\.(data\.)?devCode/;

const files = walk("src");

type Site = { file: string; line: number; text: string };

function assignments(): Site[] {
  const out: Site[] = [];
  for (const file of files) {
    readFileSync(file, "utf8").split("\n").forEach((text, i) => {
      if (ASSIGNS.test(text)) out.push({ file: file.replace(/\\/g, "/"), line: i + 1, text });
    });
  }
  return out;
}

describe("the dry-run OTP never reaches a production response", () => {
  it("finds where the code ORIGINATES, so the scan is not vacuous", () => {
    const origins = assignments().filter((s) => !PASS_THROUGH.test(s.text));
    // Sign-in and sign-up. If a third door appears, this fails and whoever
    // added it has to come and read the header above.
    expect([...new Set(origins.map((s) => s.file))].sort()).toEqual([
      "src/lib/auth/phoneSignIn.ts",
      "src/lib/auth/phoneSignUp.ts",
    ]);
  });

  it("guards every originating line with BOTH OTP_DRY_RUN and !IS_PRODUCTION", () => {
    const unguarded: string[] = [];
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!ASSIGNS.test(line) || PASS_THROUGH.test(line)) return;
        // Widen to the surrounding line pair rather than assuming the
        // expression never gets reformatted onto three lines.
        const context = [lines[i - 1] ?? "", line, lines[i + 1] ?? ""].join(" ");
        const dryRun = /OTP_DRY_RUN/.test(context);
        const notProd = /!\s*IS_PRODUCTION/.test(context);
        if (!dryRun || !notProd) {
          unguarded.push(
            `${file.replace(/\\/g, "/")}:${i + 1} — ` +
            `${dryRun ? "" : "missing OTP_DRY_RUN "}${notProd ? "" : "missing !IS_PRODUCTION"}`
          );
        }
      });
    }
    expect(unguarded, `\n${unguarded.join("\n")}\n`).toEqual([]);
  });

  it("lets routes and forms only PASS ON what the seam decided, never recompute it", () => {
    const outsideTheSeam = assignments().filter((s) => !s.file.startsWith("src/lib/auth/"));
    expect(outsideTheSeam.length, "expected the routes and the two forms").toBeGreaterThan(0);
    for (const site of outsideTheSeam) {
      expect(
        PASS_THROUGH.test(site.text),
        `${site.file}:${site.line} builds a devCode instead of forwarding one:\n  ${site.text.trim()}`
      ).toBe(true);
    }
  });

  it("keeps `devCode` optional on the result types, so no caller can rely on it", () => {
    for (const file of ["src/lib/auth/phoneSignIn.ts", "src/lib/auth/phoneSignUp.ts"]) {
      const src = readFileSync(file, "utf8");
      expect(src, `${file} must declare devCode as optional`).toMatch(/devCode\?\s*:\s*string/);
    }
  });
});
