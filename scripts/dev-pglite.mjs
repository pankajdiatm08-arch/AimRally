/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RUN THE APP AGAINST REAL POSTGRES, IN PROCESS
 * ═══════════════════════════════════════════════════════════════════════
 *  `npm run dev:pglite` — the real UI, the real API routes, the real schema
 *  and the real RLS, with the demo dataset loaded, and no Supabase project
 *  required. This is the driver that finds the defects `mock` structurally
 *  cannot: migration 164's non-recursive CTE and 170's ambiguous `id` were
 *  both invisible until the app ran against Postgres.
 *
 *  Both variables matter, and forgetting either is quiet rather than loud:
 *
 *    DB_DRIVER=pglite      without it you are testing the mock, which
 *                          reimplements the RPCs in TypeScript and enforces
 *                          no RLS at all. Everything passes and nothing is
 *                          proven.
 *    PGLITE_SEED_CSV=1     without it the schema is empty. No classes, no
 *                          campaigns, no personas to sign in as — the app
 *                          boots into a legitimately blank product and every
 *                          journey has nothing to act on.
 *
 *  ⚠️  If every page answers 500 with `[flags] store unreachable`, the
 *      database did not boot — check `serverExternalPackages` in
 *      `next.config.mjs`. Bundling PGlite turns its extension tarballs into
 *      static asset URLs and it cannot load them; the config comment has
 *      the detail. It is not a Turbopack problem — webpack does it too.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

/**
 * Run Next's own bin with THIS node, rather than `npx`/`next` off PATH.
 *
 * Node 24 on Windows refuses to spawn a `.cmd` shim without `shell: true`
 * (`Error: spawn EINVAL`, a deliberate command-injection fix), and passing
 * `shell: true` would mean quoting arguments through cmd.exe. Resolving the
 * package's entry point sidesteps both: no shim, no shell, and the version
 * that runs is the one in this project's `node_modules`.
 */
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");

/**
 * ⚠️  EXTRA ARGUMENTS ARE FORWARDED, AND THE OMISSION WAS NOT HARMLESS.
 *
 *     Without this, `npm run dev:pglite -- -p 3100` silently DROPPED `-p
 *     3100` and started on the default port. If something already held that
 *     port the server never came up, and the only symptom was a health check
 *     that would not connect — nothing anywhere said "your port argument was
 *     ignored".
 *
 *     Running a second instance on another port is the normal way to test
 *     without stealing the port from whoever is using the app.
 */
const passthrough = process.argv.slice(2);

/**
 * ⚠️  SAY WHICH LEADOPS STORE THIS SERVER WILL WRITE TO.
 *
 *     `npm run journeys`, `scripts/monkey.mjs` and every probe talk HTTP to
 *     a server they did not start, so nothing they do can redirect a lead
 *     write — only THIS process's environment decides where it lands. The
 *     line below is the one place an operator can see it before pointing a
 *     harness at the port.
 *
 *     Not defaulted to a sandbox on purpose: this is also the command you
 *     run to USE LeadOps, and silently diverting real work to a throwaway
 *     directory would lose leads instead of protecting them.
 */
const leadops = process.env.LEADOPS_DATA_DIR?.trim() || "leadops-data";
const sandboxed = leadops !== "leadops-data";
console.log(`[leadops] store: ${leadops}${sandboxed ? "  (sandbox)" : "  (PROTECTED — real leads)"}`);
if (!sandboxed) {
  console.log(
    "[leadops] about to run journeys, the monkey or a probe against this port?\n" +
    "[leadops] restart with LEADOPS_DATA_DIR=.leadops-test-data so the run\n" +
    "[leadops] cannot leave fabricated leads in the console."
  );
}

/*
 * ⚠️  THIS SERVER MUST NOT BE ABLE TO REACH A REAL SUPABASE PROJECT.
 *
 *     `dev:pglite` exists to run the app against Postgres that lives in this
 *     process. Next loads `.env.local` itself, and on 1 Oct 2026 that file
 *     gained the QA project's URL, publishable key and SERVICE-ROLE key so
 *     migrations could be applied. From then on, any code path that picks
 *     the Supabase branch by mistake stops failing and starts SUCCEEDING —
 *     against the owner's real QA project, with a key that bypasses RLS.
 *
 *     That mistake is not hypothetical. CLAUDE.md records `if (MOCK_DB) …
 *     else <Supabase>` sending pglite down the Supabase branch TWICE (phone
 *     sign-in, then sign-up), and a third of the same family left four more
 *     latent for a day. It only ever surfaced because there was no key, so
 *     the wrong branch failed loudly. Supplying the key removes the alarm.
 *
 *     So the Supabase variables are BLANKED for this child, not deleted:
 *     Next's env loader fills only variables that are `undefined`, so an
 *     empty string is what stops it reading them back out of `.env.local`,
 *     and every consumer here tests them for truthiness. A journey that
 *     signs a stranger up must create a row in PGlite, never an account in
 *     QA.
 *
 *     Anything that genuinely needs the real project (applying migrations,
 *     the QA smoke) is not run through this server.
 */
const SUPABASE_VAR = /^(?:NEXT_PUBLIC_)?SUPABASE_/;
const blanked = Object.keys({ ...process.env, ...readDotEnvKeys() })
  .filter((k) => SUPABASE_VAR.test(k));
console.log(
  blanked.length
    ? `[supabase] ${blanked.length} variable(s) blanked for this server — it cannot reach a real project.`
    : "[supabase] no Supabase variables in scope.",
);

/** Keys (never values) that Next would load from `.env.local`. */
function readDotEnvKeys() {
  try {
    const keys = {};
    for (const line of readFileSync(join(process.cwd(), ".env.local"), "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
      if (m) keys[m[1]] = "";
    }
    return keys;
  } catch {
    return {};
  }
}

const child = spawn(process.execPath, [nextBin, "dev", "--turbo", ...passthrough], {
  stdio: "inherit",
  env: {
    ...process.env,
    ...Object.fromEntries(blanked.map((k) => [k, ""])),
    DB_DRIVER: "pglite",
    PGLITE_SEED_CSV: "1",
  },
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
