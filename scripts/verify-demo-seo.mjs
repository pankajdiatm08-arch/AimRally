#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures = [];
let passed = 0;

function read(rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) return '';
  return fs.readFileSync(p, 'utf8');
}
function exists(rel) { return fs.existsSync(path.join(root, rel)); }
function check(name, condition) {
  if (condition) { passed += 1; console.log(`PASS ${name}`); }
  else { failures.push(name); console.error(`FAIL ${name}`); }
}

const migration = read('supabase/migrations/097_stakeholder_demo_and_search_visibility.sql');
const demoPage = read('src/app/demo/page.tsx');
const launch = read('src/app/api/demo/launch/route.ts');
const access = read('src/app/demo-access/route.ts');
const middleware = read('src/middleware.ts');
const robots = read('src/app/robots.ts');
const sitemap = read('src/app/sitemap.ts');
const seo = read('src/lib/seo/site.ts');
const layout = read('src/app/layout.tsx');
const manifest = read('src/app/manifest.ts');
const searchPage = read('src/app/search/page.tsx');
const sessionPage = read('src/app/sessions/[id]/page.tsx');
const mentorPage = read('src/app/mentors/[id]/page.tsx');
const demoEnv = read('.env.demo.cloudflare.example');
const prodEnv = read('.env.budget.cloudflare.example');
const deploy = read('scripts/deploy-cloudflare-demo.mjs');
const pkg = JSON.parse(read('package.json'));

check('migration 097 exists', exists('supabase/migrations/097_stakeholder_demo_and_search_visibility.sql'));
check('stakeholder demo flag is seeded', migration.includes("'enableStakeholderDemo'"));
check('stakeholder demo defaults off', /enableStakeholderDemo[\s\S]*?false/.test(migration));
check('demo page evaluates feature flag', demoPage.includes('isEnabled("enableStakeholderDemo"'));
check('demo page is noindex', demoPage.includes('index: false'));
check('demo launch requires signing secret', launch.includes('STAKEHOLDER_DEMO_SIGNING_SECRET'));
check('demo launch mints short-lived token', launch.includes('createDemoAccessToken'));
check('demo launch is rate limited', launch.includes('consume("demoLaunch"') && launch.includes('Retry-After'));
check('demo access verifies token', access.includes('verifyDemoAccessToken'));
check('demo access sets HttpOnly cookie', access.includes('httpOnly: true'));
check('demo deployment is isolated mock mode', demoEnv.includes('DB_DRIVER=mock') && demoEnv.includes('STAKEHOLDER_DEMO_MODE=true'));
check('demo deployment is not production app env', !/NEXT_PUBLIC_APP_ENV=production/.test(demoEnv));
check('middleware protects isolated demo', middleware.includes('STAKEHOLDER_DEMO_MODE') && middleware.includes('DEMO_ACCESS_COOKIE'));
check('demo responses are noindex', middleware.includes('X-Robots-Tag') && middleware.includes('noindex'));
check('robots allows OpenAI search crawler', robots.includes('OAI-SearchBot'));
check('robots allows Anthropic search crawler', robots.includes('Claude-SearchBot'));
check('training crawler choice is separate', robots.includes('GPTBot') && robots.includes('ClaudeBot') && robots.includes('AI_TRAINING_CRAWLERS_ALLOWED'));
check('demo worker blocks all crawlers', robots.includes('STAKEHOLDER_DEMO_MODE') && robots.includes('disallow: "/"'));
check('sitemap route exists', exists('src/app/sitemap.ts'));
check('sitemap excludes demo worker', sitemap.includes('STAKEHOLDER_DEMO_MODE'));
check('sitemap includes public discovery', sitemap.includes('"/discover"'));
/**
 * ⚠️  THIS USED TO ASSERT `manifest.includes('brand.name')`, AND 179 BROKE IT
 *     BY MAKING THE MANIFEST *MORE* CORRECT.
 *
 *     The contract's intent is "the installed app's name comes from brand
 *     configuration, never a hardcoded literal". The manifest now resolves
 *     `resolveBrand(config.branding)` instead of reading `brand.name`
 *     directly, so it follows a RUNTIME rename as well as the compiled
 *     default — and the old spelling no longer appears.
 *
 *     Rewritten to assert the intent, and tightened while it was open: the
 *     literal check is what actually stops somebody typing a product name in
 *     here, and the old version never had it.
 */
check(
  'dynamic manifest exists',
  exists('src/app/manifest.ts')
    && (manifest.includes('resolveBrand') || manifest.includes('brand.name'))
    && !/name:\s*["'`][A-Za-z]/.test(manifest),
);
check('no duplicate static webmanifest remains', !exists('public/manifest.webmanifest'));
check('organization JSON-LD exists', seo.includes('organizationJsonLd'));
check('website JSON-LD exists', seo.includes('websiteJsonLd'));
check('JSON-LD is safely escaped', seo.includes("replace(/</g, \"\\\\u003c\")") || seo.includes("replace(/</g, \\\"\\\\u003c\\\")"));
check('root layout emits JSON-LD', layout.includes('application/ld+json') && layout.includes('organizationJsonLd'));
check('search result pages are noindex', searchPage.includes('index: false'));
check('session pages have canonical metadata', sessionPage.includes('generateMetadata') && sessionPage.includes('alternates'));
check('session pages emit Event structured data', sessionPage.includes('"@type": "Event"'));
check('mentor pages have canonical metadata', mentorPage.includes('generateMetadata') && mentorPage.includes('alternates'));
check('mentor pages emit Person structured data', mentorPage.includes('"@type": "Person"'));
check('production env documents demo launcher', prodEnv.includes('NEXT_PUBLIC_DEMO_BASE_URL') && prodEnv.includes('STAKEHOLDER_DEMO_SIGNING_SECRET'));
check('production env documents training crawler choice', prodEnv.includes('AI_TRAINING_CRAWLERS_ALLOWED=false'));
check('package exposes demo/SEO verifier', pkg.scripts?.['verify:demo-seo']);

console.log(`\nDemo/SEO contracts: ${passed}/${passed + failures.length} passed.`);
if (failures.length) {
  console.error('\nFailed contracts:');
  failures.forEach((f) => console.error(` - ${f}`));
  process.exit(1);
}
