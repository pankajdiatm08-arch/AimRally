import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 284 — NO SHARED LEARNER- OR PARTNER-FACING TEXT CLAIMS THAT A LICENSED
 * PROVIDER HOLDS THE MONEY.
 *
 * Under the seller model (`enableSellerModel` on) the platform is the
 * merchant, so "a licensed payment provider holds your money" becomes false.
 * Text that renders in BOTH models therefore must not say it; the one place
 * custody may be stated is `src/lib/legal/businessModelCopy.ts`, whose lines
 * are chosen by the model (and tested in both renderings next door).
 *
 * A source sweep, not a render: these sentences live in a dozen pages and
 * client components, several behind sign-in and flags, and the defect is a
 * literal reappearing anywhere. Comments are stripped first — they quote the
 * old wording on purpose. `src/app/admin` and `src/app/api` are operator and
 * server code, outside the rule.
 */
const ROOT = process.cwd();
const ROOTS = ["src/app", "src/components"].map((p) => join(ROOT, p));
const EXCLUDED = [join(ROOT, "src/app/admin"), join(ROOT, "src/app/api")];

const CUSTODY_CLAIMS: RegExp[] = [
  /licen[sc]ed (payment )?(provider|aggregator|partner)[^.]{0,40}\b(holds?|held)\b (your |the |learner |their )?(money|funds|payments?|it)\b/i,
  /\bheld (safely )?by (a |our |the )?(licen[sc]ed )?(payment )?(provider|aggregator)/i,
  /\bnot held by us\b/i,
  /does not hold learner funds/i,
  /takes, holds and settles payments/i,
];

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (EXCLUDED.some((e) => full.startsWith(e))) continue;
    if (statSync(full).isDirectory()) files(full, out);
    else if ([".ts", ".tsx"].includes(extname(full)) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/** Block comments, JSX comments and line comments — they quote old copy deliberately. */
const stripComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

describe("284 — shared copy names no licensed custodian", () => {
  it("no page or component outside the business-model copy claims a licensed provider holds the money", () => {
    const offenders: string[] = [];
    for (const file of ROOTS.flatMap((r) => files(r))) {
      const text = stripComments(readFileSync(file, "utf8")).replace(/\s+/g, " ");
      for (const re of CUSTODY_CLAIMS) {
        const m = re.exec(text);
        if (m) offenders.push(`${relative(ROOT, file)}: "${m[0]}"`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the sweep would catch the sentences 284 removed", () => {
    for (const old of [
      "Your money is held by a licensed payment provider until the class happens.",
      "A licensed payment provider holds it until the class happens.",
      "Held safely by our payment provider and released to your partner after the class. Not held by us.",
      "A licensed payment provider takes, holds and settles payments, runs refunds and sets up payout accounts.",
      "Held by our licensed payment provider until the class runs.",
    ]) {
      expect(CUSTODY_CLAIMS.some((re) => re.test(old)), old).toBe(true);
    }
  });
});
