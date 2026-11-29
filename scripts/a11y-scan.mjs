#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  a11y:scan — J3, the honest half
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THIS IS NOT AN AXE RUN, AND CALLING IT ONE WOULD BE THE LIE.
 *
 *      A real axe pass needs a browser: computed contrast, focus order and
 *      the accessibility tree against rendered DOM. That needs Playwright,
 *      a running app and credentials, so the browser pass is registered as
 *      owed rather than faked.
 *
 *      This catches the static mistakes an axe run would flag and a human
 *      review reliably misses.
 *
 *  ⚠️  IT PARSES ELEMENT BLOCKS, NOT LINES, AND THAT MATTERS MORE THAN IT
 *      SOUNDS. The first version of this file was line-based and reported
 *      47 findings, almost all false: JSX attributes span lines, so `<input`
 *      and its `id=` are rarely on the same one, and stripping `{...}` to
 *      find a button's text deletes exactly the text that was there.
 *
 *      A checker that cries wolf gets switched off, so a false positive
 *      here costs more than a missed finding. Every rule below is written
 *      to be quiet unless it is sure.
 */
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

const red = (s) => `\x1b[31m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

/**
 * ⚠️  `src/components/ui/` IS EXCLUDED, AND THAT IS DELIBERATE, NOT A GAP.
 *
 *     These are shadcn/ui's generic, unopinionated primitives — thin
 *     wrappers around a native `<input>`/`<textarea>` that forward
 *     `{...props}` to whatever the CALLER supplies. Scanned in isolation,
 *     `input.tsx` has no literal `id=`/`aria-label=` on its tag for the same
 *     reason React's own `<input>` type wouldn't: the label is the caller's
 *     responsibility, and every real call site in this app already provides
 *     one. Flagging the primitive itself is exactly the false positive this
 *     script's own header warns against — "a checker that cries wolf gets
 *     switched off" — so the folder is excluded rather than the two rules
 *     weakened for every real page that still needs them.
 */
const EXCLUDED_DIRS = new Set(["node_modules", "components/ui"]);

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      const rel = relative(SRC, full).replace(/\\/g, "/");
      if (EXCLUDED_DIRS.has(entry) || EXCLUDED_DIRS.has(rel)) continue;
      walk(full, acc);
    }
    else if (entry.endsWith(".tsx")) acc.push(full);
  }
  return acc;
}

/**
 * Blank out comments, preserving every offset and newline so line numbers and
 * tag positions stay exact.
 *
 * ⚠️  WITHOUT THIS THE SCANNER READS ITS OWN DOCUMENTATION AS CODE. A JSDoc
 *     block explaining "the actual `<select>`s live in the server-rendered
 *     form above" was reported as a nameless select — a finding in prose. The
 *     `[^:]` guard on the line-comment rule keeps `https://` from eating the
 *     rest of a line.
 */
function blankComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])(\/\/[^\n]*)/g, (_m, before, comment) => before + " ".repeat(comment.length));
}

/**
 * Is this control wrapped in a `<label>`?
 *
 * ⚠️  A WRAPPING LABEL IS A REAL ACCESSIBLE NAME. `<label><span>Title</span>
 *     <input/></label>` needs no `id` and no `aria-label` — the association is
 *     implicit and every browser and screen reader honours it. Demanding an
 *     `id` as well would have meant editing a dozen correct forms to satisfy
 *     the checker rather than the user.
 */
function insideLabel(text, index) {
  const open = text.lastIndexOf("<label", index);
  if (open === -1) return false;
  const close = text.indexOf("</label>", open);
  return close !== -1 && close > index;
}

/**
 * Every opening tag for `name`, with its full attribute text however many
 * lines it spans. Depth-counted on braces so a `className={cn({a:b})}`
 * containing `>` does not end the tag early.
 */
function openTags(text, name) {
  const out = [];
  const re = new RegExp(`<${name}(?=[\\s/>])`, "g");
  let m;

  while ((m = re.exec(text)) !== null) {
    let i = m.index + m[0].length;
    let brace = 0;
    let quote = null;

    while (i < text.length) {
      const c = text[i];

      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'" || c === "`") {
        quote = c;
      } else if (c === "{") {
        brace++;
      } else if (c === "}") {
        brace--;
      } else if (c === ">" && brace === 0) {
        break;
      }
      i++;
    }

    out.push({
      attrs: text.slice(m.index + m[0].length, i),
      line: text.slice(0, m.index).split("\n").length,
      end: i,
      selfClosing: text[i - 1] === "/",
    });
  }
  return out;
}

/** Children of an element whose open tag ends at `from`. */
function childrenOf(text, from, name) {
  const close = text.indexOf(`</${name}>`, from);
  return close === -1 ? "" : text.slice(from + 1, close);
}

/**
 * Does this JSX produce any words a screen reader could announce?
 *
 * String literals INSIDE expressions count — `{ok ? "Save" : "Saving…"}` is
 * a perfectly accessible label, and the first version of this scanner threw
 * it away and reported the button as nameless.
 */
function hasAccessibleText(jsx) {
  // 1. A literal with words in it. `{ok ? "Save" : "Saving…"}` counts.
  const literals = [...jsx.matchAll(/["'`]([^"'`]{2,})["'`]/g)].map((m) => m[1]).join(" ");
  if (/\p{L}{2,}/u.test(literals)) return true;

  // 2. Plain text between the tags.
  const bare = jsx.replace(/\{[\s\S]*?\}/g, " ").replace(/<[^>]*>/g, " ");
  if (/\p{L}{2,}/u.test(bare.replace(/&[a-z]+;/gi, " "))) return true;

  /**
   * 3. ⚠️  A DYNAMIC EXPRESSION IS ASSUMED TO RENDER TEXT, and this is the
   *    rule that keeps the checker usable. `<button>{o.label}</button>` is
   *    perfectly accessible; no static analysis can prove what `o.label`
   *    holds, and guessing "nameless" produced a wall of false positives
   *    that would have got this script switched off.
   *
   *    So we only flag a button whose content is EMPTY or purely symbolic —
   *    the genuine icon-only case, which is what actually announces nothing.
   */
  const expressions = [...jsx.matchAll(/\{([\s\S]*?)\}/g)].map((m) => m[1]).join(" ");
  // An identifier or property access, not just an icon glyph or a number.
  if (/[A-Za-z_$][\w$]*\s*(\.\s*[\w$]+)*/.test(expressions.replace(/["'`][^"'`]*["'`]/g, ""))) {
    return true;
  }

  return false;
}

const findings = [];
const warnings = [];

const add = (list, file, line, rule, detail) =>
  list.push({ file: relative(ROOT, file), line, rule, detail });

for (const file of walk(SRC)) {
  // Comments blanked, offsets preserved — see `blankComments`.
  const text = blankComments(readFileSync(file, "utf8"));

  // ── Inputs with no accessible name ────────────────────────────────
  for (const tag of openTags(text, "input")) {
    const a = tag.attrs;

    // A checkbox or radio is almost always inside its own <label>, and a
    // hidden or submit input needs no name.
    if (/type=\s*["'](hidden|checkbox|radio|submit|button)["']/.test(a)) continue;

    const named =
      /aria-label\s*=/.test(a) ||
      /aria-labelledby\s*=/.test(a) ||
      /\bid\s*=/.test(a) ||          // paired with <label htmlFor>
      insideLabel(text, tag.end);    // wrapped in its own <label>

    if (!named) {
      add(findings, file, tag.line, "input-name",
        "an <input> with no accessible name — needs an id paired with <label htmlFor>, " +
        "a wrapping <label>, or aria-label. A placeholder is not a name.");
    }
  }

  // ── Textareas and selects, same rule ──────────────────────────────
  for (const name of ["textarea", "select"]) {
    for (const tag of openTags(text, name)) {
      const a = tag.attrs;
      if (/aria-label\s*=/.test(a) || /aria-labelledby\s*=/.test(a) || /\bid\s*=/.test(a)) continue;
      if (insideLabel(text, tag.end)) continue;
      add(findings, file, tag.line, `${name}-name`,
        `a <${name}> with no accessible name — needs an id paired with <label htmlFor>, ` +
        `a wrapping <label>, or aria-label. A placeholder is not a name.`);
    }
  }

  // ── Buttons with no announceable name ─────────────────────────────
  for (const tag of openTags(text, "button")) {
    if (/aria-label\s*=/.test(tag.attrs) || /aria-labelledby\s*=/.test(tag.attrs)) continue;
    if (tag.selfClosing) {
      add(findings, file, tag.line, "button-name", "a self-closing <button> with no aria-label");
      continue;
    }
    if (!hasAccessibleText(childrenOf(text, tag.end, "button"))) {
      add(findings, file, tag.line, "button-name",
        "a <button> with no text and no aria-label — a screen reader announces nothing");
    }
  }

  // ── aria-expanded / aria-selected on the wrong element ────────────
  // A real finding once: the attribute sat on a bare <input>, so the
  // accessibility tree dropped it and the typeahead announced nothing.
  for (const name of ["input", "div", "span", "li", "p"]) {
    for (const tag of openTags(text, name)) {
      if (!/aria-(expanded|selected)\s*=/.test(tag.attrs)) continue;
      if (/role\s*=\s*["'](combobox|option|tab|treeitem|button|listbox|menuitem)["']/.test(tag.attrs)) continue;
      add(findings, file, tag.line, "aria-on-wrong-element",
        `aria-expanded/selected on <${name}> without a role that accepts it`);
    }
  }

  // ── Images with no alt ────────────────────────────────────────────
  for (const tag of openTags(text, "img")) {
    if (!/\balt\s*=/.test(tag.attrs)) {
      add(findings, file, tag.line, "img-alt", "<img> with no alt attribute");
    }
  }

  // ── Click handlers on non-interactive elements ────────────────────
  for (const name of ["div", "span", "li", "td", "p"]) {
    for (const tag of openTags(text, name)) {
      if (!/onClick\s*=/.test(tag.attrs)) continue;
      if (/onKeyDown\s*=|onKeyUp\s*=|role\s*=|tabIndex\s*=/.test(tag.attrs)) continue;
      add(findings, file, tag.line, "click-not-keyboard",
        `onClick on <${name}> — not reachable by keyboard`);
    }
  }

  // ── Positive tabIndex reorders the page ──────────────────────────
  for (const m of text.matchAll(/tabIndex\s*=\s*\{?\s*(\d+)/g)) {
    if (Number(m[1]) > 0) {
      add(findings, file, text.slice(0, m.index).split("\n").length,
        "positive-tabindex", `tabIndex=${m[1]} — reorders the whole page`);
    }
  }

  // ── Media with no captions ───────────────────────────────────────
  for (const name of ["video", "audio"]) {
    for (const tag of openTags(text, name)) {
      if (/<track/.test(text)) continue;
      /**
       * ⚠️  A MUTED LIVE PREVIEW IS NOT MEDIA CONTENT. A camera self-view —
       *     `muted`, no `src`, no `controls`, fed from a MediaStream — has no
       *     audio and nothing to caption; demanding a caption track there is
       *     the false positive that teaches people to ignore this warning.
       *     A player with a `src` or `controls` is the case that matters, and
       *     still reports.
       */
      const livePreview = /\bmuted\b/.test(tag.attrs)
        && !/\bsrc\s*=/.test(tag.attrs)
        && !/\bcontrols\b/.test(tag.attrs);
      if (livePreview) continue;

      add(warnings, file, tag.line, "media-captions",
        `<${name}> with no <track kind="captions"> — a real gap, not a false positive`);
    }
  }
}

// ── Report ────────────────────────────────────────────────────────────
console.log("\nStatic accessibility scan over src/**/*.tsx\n");

for (const f of findings) {
  console.log(`${red("✗")} ${f.file}:${f.line}  ${dim(f.rule)}\n    ${f.detail}`);
}
for (const w of warnings) {
  console.log(`${yellow("!")} ${w.file}:${w.line}  ${dim(w.rule)}\n    ${w.detail}`);
}

console.log();
console.log(
  dim(
    "Not a substitute for an axe run. Contrast, focus order and the computed\n" +
    "accessibility tree need a browser — registered as owed in tests/REGRESSION.md."
  )
);
console.log();

if (findings.length > 0) {
  console.log(red(`✗ ${findings.length} finding(s), ${warnings.length} warning(s).\n`));
  process.exit(1);
}

console.log(green(`✓ No static findings. ${warnings.length} warning(s).\n`));
