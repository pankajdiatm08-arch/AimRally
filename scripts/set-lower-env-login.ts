/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SET THE LOWER-ENVIRONMENT LOGIN
 * ═══════════════════════════════════════════════════════════════════════
 *  `npx tsx scripts/set-lower-env-login.ts <username> <password>`
 *
 *  Writes `TEST_LOGIN_USERNAME` and `TEST_LOGIN_PASSWORD_SCRYPT` into
 *  `.env.local` (gitignored). ONE credential opens both lower-environment
 *  doors:
 *
 *    · `/demo/personas`         — prove who you are, then choose a persona
 *    · `/admin/test-lab/login`  — sign in as the internal admin profile
 *
 *  ⚠️  THE PASSWORD IS NEVER STORED — only a scrypt hash of it. Rule 9 says
 *      never store passwords and does not carve out demo accounts: a
 *      plaintext credential in a repo or an env file is the same mistake at
 *      a smaller scale, and demo boxes get shared.
 *
 *  ⚠️  IT CALLS THE PROJECT'S OWN CREDENTIAL MODULE rather than its own
 *      scrypt, so what it writes is by definition what the app verifies. A
 *      first version rolled its own and produced base64 where the parser
 *      wants base64url — which reads as "wrong password", with nothing
 *      pointing at the encoding.
 *
 *  ⚠️  A `.ts` FILE RUN THROUGH `tsx`, NOT `.mjs`. Node's ESM loader will not
 *      import a `.ts` module from a plain `.mjs` entry point even under tsx,
 *      and fails with "does not provide an export named …" — which looks like
 *      a missing export rather than an untransformed file.
 *
 *  ⚠️  RUN IT, DO NOT HAND-EDIT THE HASH. `$` is the field separator here and
 *      a variable sigil in PowerShell and bash, so retyping mangles it.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTestLoginCredential } from "../src/lib/auth/testLoginCredential";

const [rawUsername, rawPassword] = process.argv.slice(2);
if (!rawUsername || !rawPassword) {
  console.error("usage: npx tsx scripts/set-lower-env-login.ts <username> <password>");
  process.exit(1);
}
if (rawPassword.length < 10) {
  console.error("Refusing: use at least 10 characters.");
  process.exit(1);
}
// Narrowed after the guards above; `process.exit` is not a `never` to tsc
// when the guards are separate statements.
const username: string = rawUsername;
const password: string = rawPassword;

/**
 * Wrapped in `main()` rather than using top-level await: `tsx` transforms
 * this to CommonJS, where esbuild refuses top-level await outright
 * ("currently not supported with the cjs output format").
 */
async function main(): Promise<void> {
const encoded = await createTestLoginCredential(password);

const envPath = join(process.cwd(), ".env.local");
const existing = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";

/**
 * Drops any previous value AND the abandoned `DEMO_OWNER_*` pair from an
 * earlier attempt at this, so a stale second credential cannot linger and
 * mislead whoever reads the file next.
 */
const lines = existing.split(/\r?\n/).filter(
  (l) =>
    !/^TEST_LOGIN_USERNAME=/.test(l) &&
    !/^TEST_LOGIN_PASSWORD_SCRYPT=/.test(l) &&
    !/^DEMO_OWNER_/.test(l) &&
    !/^# Demo owner login/.test(l) &&
    !/^# Set by `node scripts\/set-demo-owner/.test(l),
);
while (lines.length && lines[lines.length - 1] === "") lines.pop();
lines.push(
  "",
  "# Lower-environment login. Opens /demo/personas (choose a persona) and",
  "# /admin/test-lab/login (sign in as the internal admin profile).",
  "# NOT /sales — that has its own pair, set by scripts/set-sales-login.ts.",
  "# Set by `npx tsx scripts/set-lower-env-login.ts`. The password is not stored.",
  `TEST_LOGIN_USERNAME=${username}`,
  /**
   * ⚠️  EVERY `$` IS ESCAPED, AND WITHOUT THIS THE CREDENTIAL IS DESTROYED
   *      SILENTLY.
   *
   *      Next loads env files through `@next/env`, which runs dotenv-expand.
   *      An unescaped `$` starts a VARIABLE REFERENCE, and this encoding uses
   *      `$` as its field separator — so
   *
   *          scrypt$32768$8$1$<salt>$<key>
   *
   *      arrived in the process as 21 characters with no fields at all:
   *      `scrypt-9dkAj9J…`. `$32768`, `$8`, `$1` and `$<salt>` had each
   *      expanded to the empty string. `parseTestLoginCredential` then
   *      returned null and every login read as "wrong password", with
   *      nothing anywhere pointing at the env file.
   *
   *      ⚠️  QUOTING DOES NOT SAVE YOU. Wrapping the value in single quotes
   *          was tried first and expanded exactly the same way. `\$` is the
   *          only escape dotenv-expand honours.
   *
   *      This is also why the documented instructions in `.env.example` and
   *      `docs/LOWER-ENVIRONMENT-TESTING.md` — "copy the printed scrypt$…
   *      value into the environment" — could never have worked, and very
   *      likely why this credential was never successfully configured.
   */
  `TEST_LOGIN_PASSWORD_SCRYPT=${encoded.replace(/\$/g, "\\$")}`,
  "",
);

writeFileSync(envPath, lines.join("\n"), "utf8");

console.log(`  TEST_LOGIN_USERNAME=${username}`);
console.log(`  TEST_LOGIN_PASSWORD_SCRYPT=scrypt$… (${encoded.length} chars, written to .env.local)`);
console.log("  Restart the dev server for it to take effect.");
}

void main();
