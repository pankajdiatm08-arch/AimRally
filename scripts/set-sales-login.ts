/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MANAGE THE /sales OPERATORS
 * ═══════════════════════════════════════════════════════════════════════
 *  npx tsx scripts/set-sales-login.ts <username> <password>   add or replace
 *  npx tsx scripts/set-sales-login.ts --remove <username>     revoke
 *  npx tsx scripts/set-sales-login.ts --list                  who can get in
 *
 *  Writes `SALES_LOGIN_USERS` into `.env.local` (gitignored): a
 *  comma-separated list of `username:scryptHash` pairs. This list opens
 *  ONE door — `/sales`, the LeadOps console.
 *
 *  ⚠️  ONE ENTRY PER PERSON, WHICH IS THE WHOLE POINT (218).
 *
 *      Until 218 there was one username and one password, and two
 *      consequences followed that were really the same defect:
 *
 *        · the audit log could not say WHO did anything, because "who"
 *          had exactly one possible value and it was a shared secret;
 *        · revoking one person meant changing the password for everybody
 *          and redistributing it.
 *
 *      Now `--remove` takes one person out, and it takes effect
 *      immediately in both senses: their password stops working AND
 *      their outstanding cookie is refused, because the cookie signing
 *      key is derived from every configured credential.
 *
 *      ⚠️  IT LOGS EVERYBODY OUT. That is the honest cost of a
 *          revocation — the key changed, so every signature over it is
 *          now wrong. Adding a person does the same. Said here because
 *          somebody adding a colleague at 4pm should know that the
 *          people already working will have to sign in again.
 *
 *  ⚠️  THE ORIGINAL SINGLE PAIR IS LEFT ALONE AND STILL WORKS.
 *
 *      `SALES_LOGIN_USERNAME` + `SALES_LOGIN_PASSWORD_SCRYPT` are still
 *      read by `src/lib/sales/auth.ts`, evaluated AFTER the list, so a
 *      deployment that has only ever set those is unchanged. Two
 *      consequences this script handles so nobody has to reason about
 *      them:
 *
 *        · adding a user whose name matches the legacy `SALES_LOGIN_USERNAME`
 *          works, because a list entry wins for the same name — otherwise
 *          re-setting that person's password would silently keep the old
 *          one, which is the sort of thing found during an incident;
 *        · `--remove` on that name removes the legacy pair TOO. Removing
 *          only the list entry would leave the legacy password working
 *          and call it a revocation.
 *
 *  ⚠️  IT IS A DIFFERENT CREDENTIAL FROM `TEST_LOGIN_*`, ON PURPOSE.
 *
 *      `scripts/set-lower-env-login.ts` sets the LOWER-ENVIRONMENT pair,
 *      which opens `/demo/personas` and `/admin/test-lab/login` — dev
 *      doors onto seeded data. `/sales` holds real people's names, email
 *      addresses and phone numbers. Sharing one secret would mean a
 *      leaked sales password opens the admin test lab, and a leaked demo
 *      password opens a lead database. Two secrets, two blast radii.
 *
 *  ⚠️  THE PASSWORD IS NEVER STORED AND NEVER PRINTED — only a scrypt
 *      hash of it. Rule 9 says never store passwords and does not carve
 *      out demo or sales accounts: a plaintext credential in a repo or an
 *      env file is the same mistake at a smaller scale, and shared boxes
 *      get shared.
 *
 *      There is also NO DEFAULT and no example value anywhere in this
 *      file, and none in the tests. A password committed "just for
 *      convenience" is the one that is still there a year later.
 *
 *  ⚠️  IT CALLS THE PROJECT'S OWN CREDENTIAL MODULE rather than its own
 *      scrypt, so what it writes is by definition what the app verifies.
 *      `src/lib/demo/owner.ts` records what happened when an earlier
 *      attempt rolled its own: plain base64 where the parser wants
 *      base64url, which reads as "wrong password" with nothing pointing
 *      at the encoding.
 *
 *      It also writes every entry with the SAME scrypt parameters, which
 *      matters for more than tidiness: `authenticateSalesOperator` does
 *      exactly one derivation per attempt, against a decoy when the
 *      username is unknown, and that is only constant-cost if every
 *      credential costs the same to derive. Hand-editing one entry with a
 *      different N reintroduces a username-enumeration oracle, and the
 *      app warns about it at startup.
 *
 *  ⚠️  A `.ts` FILE RUN THROUGH `tsx`, NOT `.mjs`. Node's ESM loader will
 *      not import a `.ts` module from a plain `.mjs` entry point even
 *      under tsx, and fails with "does not provide an export named …" —
 *      which looks like a missing export rather than an untransformed
 *      file.
 *
 *  ⚠️  RUN IT, DO NOT HAND-EDIT THE HASH. `$` is the field separator here
 *      and a variable sigil in PowerShell and bash, so retyping mangles
 *      it — and dotenv-expand then eats it entirely. See `writeEnv`.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createTestLoginCredential,
  parseTestLoginCredential,
} from "../src/lib/auth/testLoginCredential";

/** Same shape the app enforces. Kept in step deliberately. */
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/;

const ENV_PATH = join(process.cwd(), ".env.local");
const USERS_KEY = "SALES_LOGIN_USERS";
const LEGACY_USER_KEY = "SALES_LOGIN_USERNAME";
const LEGACY_HASH_KEY = "SALES_LOGIN_PASSWORD_SCRYPT";

const USAGE = [
  "usage:",
  "  npx tsx scripts/set-sales-login.ts <username> <password>   add or replace an operator",
  "  npx tsx scripts/set-sales-login.ts --remove <username>     revoke an operator",
  "  npx tsx scripts/set-sales-login.ts --list                  list operators",
].join("\n");

type Entry = { username: string; encoded: string };

function readEnvFile(): string[] {
  return existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8").split(/\r?\n/) : [];
}

/**
 * The raw value of a key as it sits in `.env.local`, with the `\$`
 * escaping undone.
 *
 * ⚠️  UNESCAPE ON READ OR THE SECOND EDIT DOUBLES THE BACKSLASHES. The
 *     file holds `scrypt\$32768\$…`; parse it back to `$` here, and let
 *     `writeEnv` put the escaping on again exactly once.
 */
function readKey(lines: string[], key: string): string | null {
  const prefix = `${key}=`;
  for (const line of lines) {
    if (line.startsWith(prefix)) return line.slice(prefix.length).replace(/\\\$/g, "$");
  }
  return null;
}

function parseEntries(raw: string | null): Entry[] {
  const out: Entry[] = [];
  const seen = new Set<string>();
  for (const chunk of (raw ?? "").split(",")) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf(":");
    if (at <= 0) {
      console.warn("  ! skipping an existing entry with no `username:hash` separator.");
      continue;
    }
    const username = trimmed.slice(0, at).trim().toLowerCase();
    const encoded = trimmed.slice(at + 1).trim();
    if (!USERNAME_RE.test(username)) {
      console.warn("  ! skipping an existing entry whose username is unusable.");
      continue;
    }
    if (!parseTestLoginCredential(encoded)) {
      console.warn(
        `  ! skipping the existing entry for "${username}": its stored hash is malformed ` +
          `(fields=${encoded.split("$").length}, expect 6). Re-set that operator's password.`,
      );
      continue;
    }
    if (seen.has(username)) continue;
    seen.add(username);
    out.push({ username, encoded });
  }
  return out;
}

/**
 * Rewrite `.env.local`, dropping the keys we manage and appending the new
 * block.
 *
 * ⚠️  EVERY `$` IS ESCAPED, AND WITHOUT THIS THE CREDENTIAL IS DESTROYED
 *     SILENTLY.
 *
 *     Next loads env files through `@next/env`, which runs dotenv-expand.
 *     An unescaped `$` starts a VARIABLE REFERENCE, and this encoding
 *     uses `$` as its field separator — so
 *
 *         scrypt$32768$8$1$<salt>$<key>
 *
 *     arrives in the process as 21 characters with no fields at all.
 *     `parseTestLoginCredential` then returns null and every login reads
 *     as "wrong password", with nothing anywhere pointing at the env
 *     file. That cost an hour on the demo credential.
 *
 *     ⚠️  QUOTING DOES NOT SAVE YOU. Wrapping the value in single quotes
 *         was tried on the other credential and expanded exactly the
 *         same way. `\$` is the only escape dotenv-expand honours.
 */
function writeEnv(entries: Entry[], dropLegacy: boolean): void {
  const managed = [USERS_KEY, ...(dropLegacy ? [LEGACY_USER_KEY, LEGACY_HASH_KEY] : [])];
  const lines = readEnvFile().filter(
    (l) =>
      !managed.some((k) => l.startsWith(`${k}=`)) &&
      !/^# Sales login\./.test(l) &&
      !/^# Opens \/sales/.test(l) &&
      !/^# One entry per operator/.test(l) &&
      !/^# separate credential from TEST_LOGIN/.test(l) &&
      !/^# contact details and the lower-environment pair does not\./.test(l) &&
      !/^# Set by `npx tsx scripts\/set-sales-login/.test(l),
  );
  while (lines.length && lines[lines.length - 1] === "") lines.pop();

  if (entries.length > 0) {
    lines.push(
      "",
      "# Sales login. Opens /sales (LeadOps) and nothing else — it is a",
      "# separate credential from TEST_LOGIN_*, because /sales holds real",
      "# contact details and the lower-environment pair does not.",
      "# One entry per operator, so the audit log can name who acted and one",
      "# person can be revoked without changing everybody's password.",
      "# Set by `npx tsx scripts/set-sales-login.ts`. No password is stored.",
      `${USERS_KEY}=${entries
        .map((e) => `${e.username}:${e.encoded}`)
        .join(",")
        .replace(/\$/g, "\\$")}`,
      "",
    );
  } else {
    lines.push(
      "",
      "# Sales login: NO OPERATORS CONFIGURED. /sales answers 404 in this",
      "# state — the door does not exist rather than standing open.",
      "# Set by `npx tsx scripts/set-sales-login.ts`. No password is stored.",
      "",
    );
  }

  writeFileSync(ENV_PATH, lines.join("\n"), "utf8");
}

/**
 * Wrapped in `main()` rather than using top-level await: `tsx` transforms
 * this to CommonJS, where esbuild refuses top-level await outright
 * ("currently not supported with the cjs output format").
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const lines = readEnvFile();
  const existing = parseEntries(readKey(lines, USERS_KEY));
  const legacyUser = (readKey(lines, LEGACY_USER_KEY) ?? "").trim().toLowerCase();
  const legacyHash = (readKey(lines, LEGACY_HASH_KEY) ?? "").trim();
  const legacyLive = Boolean(legacyUser && legacyHash);

  // ── --list ─────────────────────────────────────────────────────────
  if (args[0] === "--list") {
    const names = [
      ...existing.map((e) => `${e.username}  (${USERS_KEY})`),
      ...(legacyLive && !existing.some((e) => e.username === legacyUser)
        ? [`${legacyUser}  (${LEGACY_USER_KEY} — the original single pair)`]
        : []),
    ];
    if (names.length === 0) {
      console.log("No /sales operator is configured. The console answers 404.");
    } else {
      console.log(`Operators who can sign in at /sales (${names.length}):`);
      for (const n of names) console.log(`  · ${n}`);
      if (legacyLive && existing.some((e) => e.username === legacyUser)) {
        console.log(
          `\n  note: ${LEGACY_USER_KEY} also names "${legacyUser}", but the ` +
            `${USERS_KEY} entry wins, so the password above is the one in force.`,
        );
      }
    }
    return;
  }

  // ── --remove ───────────────────────────────────────────────────────
  if (args[0] === "--remove") {
    const target = (args[1] ?? "").trim().toLowerCase();
    if (!target) {
      console.error(USAGE);
      process.exit(1);
      return;
    }

    const kept = existing.filter((e) => e.username !== target);
    const wasListed = kept.length !== existing.length;
    const wasLegacy = legacyLive && legacyUser === target;

    if (!wasListed && !wasLegacy) {
      console.error(`Refusing: no operator named "${target}" is configured. Nothing changed.`);
      process.exit(1);
      return;
    }

    // Dropping the legacy pair is what makes this a real revocation when
    // the name being removed is the one in SALES_LOGIN_USERNAME. Removing
    // only the list entry would leave that password working.
    writeEnv(kept, wasLegacy);

    console.log(`  Removed "${target}".`);
    if (wasLegacy) {
      console.log(`  ${LEGACY_USER_KEY} and ${LEGACY_HASH_KEY} removed too — that was the`);
      console.log("  same person, and leaving them would not have been a revocation.");
    }
    console.log(`  ${kept.length + (wasLegacy ? 0 : legacyLive ? 1 : 0)} operator(s) remain.`);
    if (kept.length === 0 && !legacyLive) {
      console.log("  NOBODY can now reach /sales: it answers 404 until an operator is added.");
    }
    console.log("  Every outstanding /sales cookie is now invalid — the signing key changed.");
    console.log("  Restart the dev server for it to take effect.");
    return;
  }

  // ── add or replace ─────────────────────────────────────────────────
  const [rawUsername, rawPassword] = args;
  if (!rawUsername || !rawPassword) {
    console.error(USAGE);
    process.exit(1);
    return;
  }
  if (rawPassword.length < 10) {
    console.error("Refusing: use at least 10 characters.");
    process.exit(1);
    return;
  }

  const username = rawUsername.trim().toLowerCase();
  if (!USERNAME_RE.test(username)) {
    console.error(
      "Refusing: a username must be 2-40 characters of lower-case letters, digits,\n" +
        "dot, underscore or hyphen. It is written into the audit log and parsed out of\n" +
        "an env var whose separators are `,` and `:`.",
    );
    process.exit(1);
    return;
  }

  const encoded = await createTestLoginCredential(rawPassword);
  const replacing = existing.some((e) => e.username === username);
  const next = [
    ...existing.filter((e) => e.username !== username),
    { username, encoded },
  ].sort((a, b) => a.username.localeCompare(b.username));

  writeEnv(next, false);

  console.log(`  ${replacing ? "Replaced" : "Added"} operator "${username}".`);
  console.log(
    `  ${USERS_KEY} now holds ${next.length} entry/entries ` +
      `(hash written as scrypt$… , ${encoded.length} chars, password not stored).`,
  );
  if (legacyLive && legacyUser === username) {
    console.log(
      `  note: ${LEGACY_USER_KEY} also names "${username}". The new entry wins, so the`,
    );
    console.log("  password just set is the one in force. Use --remove to clear both.");
  }
  console.log("  Every outstanding /sales cookie is now invalid — the signing key changed.");
  console.log("  Restart the dev server for it to take effect.");
}

void main();
