/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A CLIENT COMPONENT MAY NOT READ THE CLOCK WHILE IT RENDERS
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. `MilestoneProgress` had `const now = Date.now()` in
 *      its component body. The server renders at T1, the browser hydrates at
 *      T2, and whenever a part boundary falls between them the two trees
 *      disagree. That is not a cosmetic warning: `stateOf` decides `title`,
 *      `aria-label`, the segment colour and which parts are listed as still
 *      buyable, and React's own message says **"This won't be patched up"** —
 *      the server's value is kept and the browser's is thrown away.
 *
 *      It surfaced as "A tree hydrated but some attributes of the server
 *      rendered HTML didn't match the client properties" in 3, 2 and 10
 *      occurrences across three screenshot sweeps, and **could not be
 *      reproduced on demand**: the seeded parts are 40 minutes long, so the
 *      window is about one second in every 2400. Three hypotheses were
 *      eliminated before the pattern was found by sweeping for it.
 *
 *      `RunReconciliation` had the same shape — `useState(yesterday())` in a
 *      client component, feeding a date input's `value`. Its window is
 *      sub-second, once a day, across UTC midnight. Exactly the odds that
 *      never appear in testing and eventually appear in production.
 *
 *  ⚠️  THE RULE, AND THE ONLY TWO WAYS TO SATISFY IT. A client component
 *      either takes the instant as a PROP from the server render (so the
 *      first client render matches the HTML by construction), or resolves it
 *      AFTER mount in an effect (like `SessionTime` does for the viewer's
 *      zone). What it may not do is call the clock inline and hope.
 *
 *  ⚠️  A LINT RULE WOULD BE BETTER AND IS NOT AVAILABLE HERE. This is a text
 *      scan, so it is deliberately narrow: a clock call assigned at the
 *      component's own indentation level. It would miss a cleverly nested
 *      one, and that is an accepted limit — it catches the two shapes that
 *      actually shipped, and it fails LOUDLY with the file and line.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(p);
  }
  return out;
}

/**
 * `suppressHydrationWarning` is an explicit, reviewed declaration that a
 * difference is expected — `SeasonalCountdown` uses it correctly. A file
 * carrying it has answered the question, so it is not flagged here.
 */
function offenders(): string[] {
  const found: string[] = [];
  for (const file of walk(SRC)) {
    const text = readFileSync(file, "utf8");
    if (!/^\s*["']use client["']/m.test(text)) continue;
    if (text.includes("suppressHydrationWarning")) continue;

    const lines = text.split("\n");
    lines.forEach((line, i) => {
      // Two spaces of indentation = the component body itself, not a nested
      // function, an effect, or an event handler.
      if (/^ {2}(const|let|var)\s+\w+\s*=\s*(Date\.now\(\)|new Date\(\))/.test(line)) {
        found.push(`${file.replace(process.cwd(), "").replace(/\\/g, "/")}:${i + 1}  ${line.trim()}`);
      }
    });
  }
  return found;
}

describe("client components do not read the clock during render", () => {
  it("finds no render-time Date.now() or new Date() in a client component", () => {
    const bad = offenders();
    expect(
      bad,
      bad.length
        ? `Render-time clock read in a client component — this is a hydration ` +
          `mismatch waiting for a boundary to fall between the server render ` +
          `and hydration. Pass the instant as a prop from the server, or ` +
          `resolve it after mount in an effect:\n  ${bad.join("\n  ")}`
        : "",
    ).toEqual([]);
  });

  /*
   * ⚠️  NON-VACUITY. The scan walks real files, so a broken regex or a wrong
   *     root would quietly return [] and pass forever — which is precisely
   *     how a test file in this repository sat unexecuted for months. Assert
   *     that it is actually looking at something.
   */
  it("is actually scanning the tree", () => {
    const files = walk(SRC);
    expect(files.length).toBeGreaterThan(200);
    const clientFiles = files.filter((f) =>
      /^\s*["']use client["']/m.test(readFileSync(f, "utf8"))
    );
    expect(clientFiles.length).toBeGreaterThan(50);
  });

  /*
   * And that the detector still recognises the shape it was written for —
   * the exact line that shipped in MilestoneProgress.
   */
  it("still matches the pattern that shipped", () => {
    const shipped = "  const now = Date.now();";
    expect(/^ {2}(const|let|var)\s+\w+\s*=\s*(Date\.now\(\)|new Date\(\))/.test(shipped)).toBe(true);
    // And does not fire on the legitimate forms.
    expect(/^ {2}(const|let|var)\s+\w+\s*=\s*(Date\.now\(\)|new Date\(\))/.test("    const now = Date.now();")).toBe(false);
    expect(/^ {2}(const|let|var)\s+\w+\s*=\s*(Date\.now\(\)|new Date\(\))/.test("  const now = Date.parse(nowIso);")).toBe(false);
  });
});
