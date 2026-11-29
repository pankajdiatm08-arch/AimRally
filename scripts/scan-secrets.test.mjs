/**
 * Proves the secret scanner FINDS things, not merely that it is quiet.
 *
 * ⚠️  A CLEAN REPORT FROM AN UNVERIFIED SCANNER IS WORSE THAN NO SCANNER.
 *
 *     It converts "nobody has checked" into "checked, clean", and the second
 *     stops anyone looking. So every rule gets a positive case built from a
 *     realistic secret shape, and the placeholder logic gets negative cases
 *     built from the actual lines in this repo's example files.
 *
 *     This is the same lesson as the vacuous suppression check in
 *     `probe-runtime-branding.mjs`, in the opposite direction.
 *
 * Usage: node scripts/scan-secrets.test.mjs
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";

const SCANNER = join(process.cwd(), "scripts", "scan-secrets.mjs");

let pass = 0;
let fail = 0;
const check = (label, condition, detail = "") => {
  if (condition) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};

/** Run the scanner over a throwaway directory containing exactly one file. */
function scan(filename, contents, extraArgs = []) {
  const dir = mkdtempSync(join(tmpdir(), "secretscan-"));
  try {
    const target = join(dir, filename);
    // `supabase/migrations/001_init.sql` needs its parents — and the path
    // matters to the test, because the allowlist is path-based.
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents, "utf8");
    try {
      const out = execFileSync(process.execPath, [SCANNER, "--quiet", ...extraArgs], {
        cwd: dir, encoding: "utf8",
      });
      return { found: false, out };
    } catch (e) {
      // Exit 1 means findings.
      return { found: true, out: String(e.stdout ?? "") };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log("\nMUST FIND (a real secret shape)");
{
  const cases = [
    ["a Supabase service_role JWT",
     ".env.local",
     'SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIiwiaWF0IjoxNzAwfQ.q7Xm2NpQrStUvWxYz0123456789ab\n'],
    ["…the same key with quotes, as in a TS file",
     "config.ts",
     'const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig0123456789abcdef";\n'],
    ["a Razorpay key secret",
     ".env.local",
     'RAZORPAY_KEY_SECRET=aB3dEfGh1JkLmN0pQrStUvWx\n'],
    ["a Postgres URL with a real password",
     ".env.local",
     'SUPABASE_DB_URL=postgresql://postgres.abcdefgh:s3cr3t-p4ssw0rd-x9@aws-0-ap-south-1.pooler.supabase.com:5432/postgres\n'],
    ["a bare JWT with no variable name",
     "notes.md",
     'paste this: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U\n'],
    ["a PEM private key",
     "key.txt",
     '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----\n'],
    ["a CRON_SECRET with a real value",
     ".env.local",
     'CRON_SECRET=8f3ca91be7d24a05\n'],
    ["a scrypt test-login hash",
     ".env.local",
     'TEST_LOGIN_PASSWORD_SCRYPT=$scrypt$n=16384,r=8,p=1$c2FsdA$aGFzaA\n'],
  ];
  for (const [label, file, body] of cases) {
    const r = scan(file, body);
    check(`finds ${label}`, r.found, "reported clean");
  }
}

console.log("\nMUST NOT FIND (the shapes this repo's example files really use)");
{
  const cases = [
    ["an empty assignment, which is what an example file contains",
     ".env.production.vercel.example",
     'CRON_SECRET=\n\n# LIVE_KEYS_GO_HERE, set them in the dashboard\nRAZORPAY_KEY_SECRET=\n'],
    ["a template Postgres URL whose password is the word PASSWORD",
     ".env.prod.example",
     'SUPABASE_DB_URL_PROD=postgresql://postgres.PROD_REF:PASSWORD@PROD_POOLER:5432/postgres?sslmode=require\n'],
    ["a your_-prefixed placeholder",
     ".env.qa.example",
     'RAZORPAY_KEY_SECRET=your_razorpay_secret_here\n'],
    ["a legitimate SQL grant to the service_role ROLE",
     "supabase/migrations/001_init.sql",
     'grant execute on function public.notify() to service_role;\nrevoke all on function public.notify() from public;\n'],
    ["a Razorpay TEST key, which is publishable by design",
     ".env.example",
     'RAZORPAY_KEY_SECRET=rzp_test_abcdefghijklmnop\n'],
    ["a REDACTED value printed by a script that is behaving correctly",
     "scripts/set-login.ts",
     'console.log(`  TEST_LOGIN_PASSWORD_SCRYPT=scrypt$… (${n} chars, written to .env.local)`);\n'],
    ["an asterisk-masked value",
     "docs/RUNBOOK.md",
     'RAZORPAY_KEY_SECRET=****************\n'],
  ];
  for (const [label, file, body] of cases) {
    const r = scan(file, body);
    check(`ignores ${label}`, !r.found, "false positive");
  }
}

console.log("\nTHE ALLOWLIST MUST NOT SILENTLY WIDEN");
{
  /**
   * The SCREAMING_SNAKE placeholder rule is case-SENSITIVE. Folded into the
   * case-insensitive word list it became `/^[A-Z][A-Z0-9_]{3,}$/i`, which also
   * matches lower case — exempting a large family of real secrets while the
   * report stayed green.
   */
  const r = scan(".env.local", "RAZORPAY_KEY_SECRET=abcd_efgh_ijkl_mnop\n");
  check("a lower-case snake_case value is still reported", r.found,
    "the placeholder rule is matching case-insensitively");

  const r2 = scan("supabase/migrations/900_oops.sql",
    "-- SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.realsig0123456789\n");
  check("a secret pasted into a MIGRATION is reported (not allowlisted)", r2.found,
    "supabase/migrations/ must not be exempt");
}

console.log(`\n${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
console.log("\nOWNER-ARCHIVE EXCEPTION IS EXPLICIT AND NARROW");
{
  const r = scan(".env.local", "RAZORPAY_KEY_SECRET=abcd_efgh_ijkl_mnop\n", ["--skip-env-local"]);
  check("skips the explicitly requested root .env.local", !r.found,
    "owner-archive exception did not apply");

  const r2 = scan("config.ts", "RAZORPAY_KEY_SECRET=abcd_efgh_ijkl_mnop\n", ["--skip-env-local"]);
  check("does not skip a source-file secret", r2.found,
    "owner-archive exception widened beyond .env.local");
}

process.exit(fail === 0 ? 0 : 1);
