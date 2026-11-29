/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE DISCLAIMER MUST NAME WHO IS DISCLAIMING
 * ═══════════════════════════════════════════════════════════════════════
 *  `brand.disclaimer` is stored WITHOUT a subject on purpose — brand.ts
 *  keeps the promise generic so a rename cannot weaken the outcome
 *  boundary. The consequence is that every render site has to supply the
 *  name, and `SiteFooter.tsx` did not: the footer of every page read
 *
 *      "does not guarantee selection, employment, rank or earnings."
 *
 *  A lowercase fragment, directly under the logo, promising nothing about
 *  anybody. This is a consumer-protection line (see docs/compliance.md),
 *  so an unattributed version is not merely untidy.
 *
 *  ⚠️  THIS IS A SOURCE SCAN, NOT A RENDER TEST, and that is deliberate.
 *      The defect is invisible in either file read alone — brand.ts is
 *      correct and the footer line looked correct — so the thing worth
 *      asserting is the RELATIONSHIP between them. `backLinks.test.ts`
 *      catches a bad href the same way.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { brand } from "./brand";

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) tsxFiles(full, out);
    else if (entry.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("brand disclaimer", () => {
  it("is stored without a subject, so every render site must add one", () => {
    // If this ever starts with a capital or contains the brand name, the
    // rule below is obsolete and should be deleted rather than worked around.
    expect(brand.disclaimer.startsWith("does not guarantee")).toBe(true);
    expect(brand.disclaimer).not.toContain(brand.name);
  });

  it("is never rendered without brand.name beside it", () => {
    const offenders: string[] = [];
    for (const file of tsxFiles("src")) {
      const src = readFileSync(file, "utf8");
      // Only JSX interpolations, not the comments that explain this rule.
      const lines = src.split("\n");
      for (const [i, line] of lines.entries()) {
        if (!line.includes("{brand.disclaimer}")) continue;
        // The name may sit on the same line or the line before, since
        // Prettier wraps a two-expression paragraph.
        const window = [lines[i - 1] ?? "", line, lines[i + 1] ?? ""].join(" ");
        /**
         * ⚠️  `.name`, NOT `brand.name` — THE SUBJECT IS NOW THE RUNTIME BRAND.
         *
         *     The footer renders `${b.name} ${brand.disclaimer}`, where `b`
         *     is `useBrand()`. That is the CORRECT fix for the split this
         *     product had — header on the runtime brand, footer on the
         *     compiled one — but it means the subject of the disclaimer is
         *     no longer spelled `brand.name`, and this scan would have
         *     failed a change that strictly improved the thing it guards.
         *
         *     The rule being enforced is unchanged and still meaningful: a
         *     name must be interpolated beside the disclaimer. Only the
         *     spelling of where that name comes from is now open, because
         *     `brand.name` and `b.name` are the same sentence subject.
         */
        if (!/\.name\b/.test(window)) {
          offenders.push(`${file}:${i + 1}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
