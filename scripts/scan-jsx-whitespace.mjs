/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A LINE BREAK THAT EATS A SPACE AND SHIPS "poolsstill"
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  FOUND BY LOOKING AT A SCREENSHOT, NOT BY ANY OF 1404 TESTS.
 *
 *      Discover rendered:
 *
 *          "learner-created learning poolsstill gathering people"
 *          "invite peers. Alearning partner will accept"
 *
 *      JSX strips the newline AND the indentation between an
 *      `{expression}` and the text on the next line. So this:
 *
 *          {terms.poolsLower}
 *          still gathering people
 *
 *      renders as `poolsstill gathering people`. In the editor it looks
 *      like an ordinary wrap; on screen two words are welded together.
 *
 *  ⚠️  WHY NOTHING CAUGHT IT. Unit tests cover pure logic, journeys assert
 *      on substrings they expect to FIND, and the screenshot sweep checks
 *      overflow and clipping — none of them reads a sentence for sense. A
 *      human noticed it in a PNG. This script is the cheap mechanical
 *      version of that human.
 *
 *  The fix at each site is `{" "}` at the end of the line, or keeping the
 *  interpolation and the word it touches together.
 *
 *      node scripts/scan-jsx-whitespace.mjs
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(process.cwd(), "src");

/** Files that legitimately contain no rendered prose. */
const SKIP = /\.(test|spec)\.tsx?$/;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".tsx") && !SKIP.test(p)) out.push(p);
  }
  return out;
}

/**
 * A line ending in `}` (an expression) whose NEXT line begins with a word
 * character — the exact shape that loses the space.
 *
 * Deliberately narrow. Broadening it to "any expression near any text"
 * produces dozens of false positives on perfectly fine markup, and a
 * checker that cries wolf gets muted — which is the failure mode this
 * repository has written up more than once.
 */
/**
 * ⚠️  FIRST VERSION REPORTED 1096 PLACES AND WAS USELESS.
 *
 *     It matched JSX ATTRIBUTES spread over several lines —
 *     `value={value}` above `onChange={…}` — which are not rendered text
 *     and cannot lose a space. A checker with a 99% false-positive rate
 *     gets muted, which is the failure mode this repository has written
 *     up more than once, so the rule below is narrow on purpose:
 *
 *       · the boundary must be in TEXT position, not inside a tag;
 *       · the expression must not be an attribute (`name={…}`);
 *       · the next line must not start an attribute either.
 *
 *     It is allowed to miss things. It is not allowed to be ignorable.
 */
const findings = [];

for (const file of walk(ROOT)) {
  const lines = readFileSync(file, "utf8").split("\n");

  /*
   * Track whether we are inside an open tag by balancing `<` and `>` as we
   * go. Crude, and enough: an attribute list is by definition between an
   * unclosed `<` and its `>`, and text content by definition is not.
   */
  let inTag = false;
  let inBlockComment = false;

  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i];
    const next = lines[i + 1];
    const trimmed = line.trimEnd();
    const nextTrimmed = next.trim();

    const wasInTag = inTag;

    // Update the tag/comment state from THIS line before judging it.
    if (/\{\/\*/.test(line)) inBlockComment = true;
    if (/\*\/\}/.test(line)) inBlockComment = false;
    for (const ch of line) {
      if (ch === "<") inTag = true;
      else if (ch === ">") inTag = false;
    }

    if (inBlockComment) continue;
    if (/^\s*(\*|\/\/|\/\*)/.test(line) || /^\s*(\*|\/\/)/.test(next)) continue;

    // Inside an attribute list on either side — not rendered text.
    if (wasInTag || inTag) continue;

    // `name={…}` / `name="…"` on the next line is an attribute regardless.
    if (/^[A-Za-z_:@-]+\s*=/.test(nextTrimmed)) continue;

    /*
     * ⚠️  AND SKIP ORDINARY JAVASCRIPT. `.tsx` files are mostly code, and
     *     `…); }` above `finally { … }` matched every rule above while
     *     being a function body that renders nothing. That was 60 of the
     *     remaining 87 reports.
     *
     *     Rendered JSX text does not contain statement punctuation. The
     *     test is therefore: neither line may look like code.
     */
    const looksLikeCode = (s) =>
      /;/.test(s) || /=>/.test(s) ||
      /^(const|let|var|if|else|for|while|return|await|try|catch|finally|function|switch|case|break|throw)\b/.test(s);
    if (looksLikeCode(trimmed) || looksLikeCode(nextTrimmed)) continue;

    /*
     * Pluralisation is the legitimate version of this pattern and is
     * everywhere: `{n} item` + `{n === 1 ? "" : "s"}` MUST weld. So must a
     * possessive, and a template string that already opens with a space.
     */
    if (/^\{[^}]*\?\s*""/.test(nextTrimmed)) continue;   // ternary → "" | "s"
    if (/^\{`\s/.test(nextTrimmed) || /^\{"\s/.test(nextTrimmed)) continue;

    /*
     * The overwhelmingly common safe shape: a conditional whose string
     * ALREADY opens with a space or a separator —
     * `{n > 0 && ` · ${n} more`}` or `{x ? " — reason" : ""}`. The space
     * is inside the literal, so nothing is welded.
     */
    /*
     * ⚠️  LOOK PAST THE LINE BREAK. A conditional is routinely written
     *     across three lines:
     *
     *         {t.learnersInterested > 0 &&
     *           ` · ${t.learnersInterested} list it as an interest`}
     *
     *     Judging only the first of them reports a safe site, because the
     *     leading space lives two lines down. All six survivors of the
     *     previous pass were this exact shape.
     */
    const window = [nextTrimmed, (lines[i + 2] ?? "").trim(), (lines[i + 3] ?? "").trim()].join(" ");
    if (/(&&|\?|:)\s*[`"'][\s·—-]/.test(window)) continue;

    /* `{cond && (` opens a JSX block, which brings its own tags. */
    if (/(&&|\?)\s*\($/.test(nextTrimmed) || /(&&|\?)\s*</.test(window)) continue;

    // Already handled explicitly.
    if (/\{"\s"\}$/.test(trimmed) || /&nbsp;$/.test(trimmed)) continue;

    /* A JSX comment renders nothing, so it cannot weld anything. */
    if (/\*\/\}$/.test(trimmed)) continue;

    /* The line's own literal already ENDS in a space: `… && " · "}`. */
    if (/[\s·—-]["'`]\s*\}$/.test(trimmed)) continue;

    /*
     * Punctuation needs no space before it. `last time` + `: reason` and
     * `£40` + `, plus` are both correct English, and demanding a space
     * would make the copy wrong.
     */
    if (/^\{[^}]*[?&|:]{1,2}\s*[`"'][:;,.!?%)]/.test(nextTrimmed)) continue;

    /*
     * CASE 1: `{terms.poolsLower}` \n `still gathering people`
     *   — an interpolation that is NOT an attribute value, followed by a
     *     bare word.
     */
    const endsWithExpr = /(^|[^=])\{[^{}]*\}$/.test(trimmed);
    const nextStartsWord = /^[A-Za-z]/.test(nextTrimmed);

    /*
     * CASE 2: `then invite peers. A` \n `{terms.partnerLower}`
     */
    const endsWithWord = /[A-Za-z]$/.test(trimmed);
    const nextStartsExpr = /^\{[A-Za-z_$]/.test(nextTrimmed);

    if ((endsWithExpr && nextStartsWord) || (endsWithWord && nextStartsExpr)) {
      findings.push({
        file: file.replace(process.cwd() + "\\", "").replace(/\\/g, "/"),
        line: i + 1,
        joined: `${trimmed.trim().slice(-30)}⟶${nextTrimmed.slice(0, 30)}`,
      });
    }
  }
}

if (findings.length === 0) {
  console.log("\n✓ no JSX line break is welding two rendered words together\n");
  process.exit(0);
}

console.log(`\n  ${findings.length} place(s) where a line break removes a space:\n`);
for (const f of findings) {
  console.log(`    ${f.file}:${f.line}`);
  console.log(`      ${f.joined}`);
}
console.log(
  `\n  Fix with {" "} at the end of the first line, or keep the interpolation\n` +
  `  and the word it touches on one line.\n`
);
process.exit(1);
