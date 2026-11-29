// Proves verify-brand-literal can FAIL (and does not fail on comments).
// Writes a throwaway component under src/, runs the guard, deletes it.
import { writeFileSync, rmSync } from "node:fs";
import { scan } from "../verify-brand-literal.mjs";

const file = "src/components/layout/__brand_mutant.tsx";
const cases = [
  ["template literal in JSX", "export const A = () => <p>not on {`AimRally`}</p>;\n", true],
  ["retired name in a string", 'export const UA = "LearnRelay-bot/1.0";\n', true],
  ["whole-line comment only", "// AimRally here is prose\nexport const A = 1;\n", false],
  ["block + JSX comments only", "/*\n * LearnRelay renamed\n */\nexport const A = () => <p>{/* AimRally */}ok</p>;\n", false],
];
let bad = 0;
try {
  for (const [label, src, shouldFail] of cases) {
    writeFileSync(file, src);
    const failed = scan(["src"]).some((h) => h.file === file);
    const ok = failed === shouldFail;
    if (!ok) bad++;
    console.log(`${ok ? "PASS" : "FAIL"} ${label}: guard ${failed ? "failed" : "passed"} (expected ${shouldFail ? "fail" : "pass"})`);
  }
} finally {
  rmSync(file, { force: true });
}
console.log(scan(["src"]).length === 0 ? "reverted: tree clean" : "WARNING: tree still has hits");
process.exit(bad ? 1 : 0);
