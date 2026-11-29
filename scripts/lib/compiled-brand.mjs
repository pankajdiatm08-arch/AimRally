/**
 * The compiled public brand, read from the code the product itself uses.
 *
 * ⚠️  WHY THIS EXISTS: THREE CHECKS HAD THE PRODUCT NAME TYPED INTO THEM.
 *
 *     `LearnRelay` was renamed to `AimRally`. Three assertions carried the
 *     literal previous name — two in `probe-runtime-branding.mjs` and one in
 *     `verify-brand-scale-v18.mjs` — so they went red while the product was
 *     entirely correct. A red check of that shape is worse than no check:
 *     it sends somebody to debug branding code that is fine, and the
 *     tempting way to make it green again is to rename the product back.
 *
 *     Every one of those assertions actually meant "SOME brand name
 *     rendered, never an empty string". That property is permanent; the
 *     name is explicitly not settled. So read the name from
 *     `src/config/brand.ts` rather than restating it — a second copy of the
 *     brand name in a check is the same mistake as a second copy in the UI.
 *
 * ⚠️  IT IMPORTS THE MODULE; IT DOES NOT GREP THE FILE.
 *
 *     `verify-brand-scale-v18.mjs` used to assert
 *     `brand.includes('"LearnRelay"')` against the raw text of
 *     `src/config/brand.ts`. That matched a COMMENT on line 22
 *     (`"LearnRelay" -> "LE"`), not the default, so the check could not
 *     fail: deleting the default entirely would have left it green. Raw
 *     file text cannot tell a default from prose about a default. Importing
 *     the module resolves the value the way the app resolves it.
 *
 * ⚠️  REQUIRES `tsx`, NOT `node`. `brand.ts` imports `./terminology`
 *     extensionless, which Node's built-in type stripping does not resolve
 *     (`ERR_MODULE_NOT_FOUND`). Any npm script using this helper must run
 *     under `tsx`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** Every environment variable that can move the compiled brand. */
const BRAND_ENV_KEYS = [
  "NEXT_PUBLIC_BRAND_NAME",
  "NEXT_PUBLIC_BRAND_SHORT_NAME",
  "NEXT_PUBLIC_BRAND_MARK",
  "NEXT_PUBLIC_BRAND_SLOGAN",
  "NEXT_PUBLIC_BRAND_TAGLINE",
  "NEXT_PUBLIC_BRAND_DESCRIPTION",
  "NEXT_PUBLIC_BRAND_NAME_HI",
];

/**
 * `.env.local` is what `next dev` reads, and a child process started by npm
 * does not. A probe driving a local server must resolve the same brand that
 * server resolved, so the brand keys are mirrored in here before the import.
 *
 * Limit worth stating: a variable exported in the shell that launched the
 * dev server is invisible to us. Nothing can see that, and nothing in this
 * repository sets these keys, so the compiled default is the live value.
 */
function brandEnvFromDotLocal(root) {
  const file = join(root, ".env.local");
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line.trim());
    if (m && BRAND_ENV_KEYS.includes(m[1])) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

/**
 * @param {object}  [options]
 * @param {boolean} [options.ignoreEnvOverrides]
 *   `true` asserts the DEFAULT baked into `brand.ts` — what a deployment that
 *   configures nothing gets. `false` (the default) resolves what this
 *   checkout actually renders, which is what an HTTP probe must compare against.
 * @param {string}  [options.root] repository root; defaults to `process.cwd()`.
 * @returns {Promise<{ name: string, shortName: string, mark: string, slogan: string,
 *   tagline: string, description: string, supportEmail: string, disclaimer: string }>}
 */
export async function compiledBrand({ ignoreEnvOverrides = false, root = process.cwd() } = {}) {
  const saved = new Map(BRAND_ENV_KEYS.map((k) => [k, process.env[k]]));
  try {
    for (const key of BRAND_ENV_KEYS) delete process.env[key];
    if (!ignoreEnvOverrides) Object.assign(process.env, brandEnvFromDotLocal(root));

    /*
     * `brand.ts` reads `process.env` once, at module evaluation. A plain
     * `import()` is cached, so a second call with different options would
     * silently return the first answer — the exact "a check that cannot
     * observe what it claims to" failure this helper was written to remove.
     * The cache-busting query forces a fresh evaluation.
     */
    const url = pathToFileURL(join(root, "src", "config", "brand.ts")).href;
    const mod = await import(`${url}?compiled-brand=${ignoreEnvOverrides ? "default" : "resolved"}`);
    return mod.brand;
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
