/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SIGN IN AS A PERSONA — THE SAME CALL ON EVERY DRIVER
 * ═══════════════════════════════════════════════════════════════════════
 *  Local drivers (mock, pglite): `/api/dev/mock-signin`, which sets the
 *  PAIR `mock_uid` + `mock_boot` (one without the other is a 401 on the
 *  next request — CLAUDE.md).
 *
 *  Supabase (the real QA project): the actual `/login` form in a browser,
 *  with `QA_TEST_<PERSONA>_EMAIL` / `_PASSWORD` from .env.local — written by
 *  `node scripts/qa-test-personas.mjs --apply [--extra rahul,gita,…]`. The
 *  dev route does not exist there, rightly.
 *
 *  Persona names follow the local ones; on QA, `partner` and `mentor` both
 *  mean the seeded verified partner (`QA_TEST_PARTNER_*`).
 *
 *    import { cookiesFor, cookieHeader, driverOf } from "./lib/session.mjs";
 *    const cookies = await cookiesFor(BASE, "learner");   // Playwright cookie objects
 *    const header  = await cookieHeader(BASE, "learner"); // "a=b; c=d" for fetch
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const cache = new Map();
const drivers = new Map();

function envLocal() {
  const p = join(process.cwd(), ".env.local");
  if (!existsSync(p)) return {};
  return Object.fromEntries(readFileSync(p, "utf8").split(/\r?\n/)
    .map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l)).filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]));
}

export async function driverOf(base) {
  const b = base.replace(/\/$/, "");
  if (!drivers.has(b)) {
    const h = await fetch(`${b}/api/health`).then((r) => r.json()).catch(() => null);
    drivers.set(b, h?.data?.driver ?? "unreachable");
  }
  return drivers.get(b);
}

// Local persona names → the QA credential key. The five ordinary personas
// use their own names; the edge-case personas are seeded under usernames.
const QA_ALIASES = {
  mentor: "PARTNER", partner: "PARTNER", dual: "PARTNER",
  learner2: "PRIYA", mentor2: "VIKRAM", learner3: "SUNIL", newbie: "MEERA", mentor3: "SANJAY", college: "RITWIK",
};

async function localCookies(base, persona) {
  const r = await fetch(`${base}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as: persona }),
  });
  if (!r.ok) throw new Error(`mock-signin as ${persona}: HTTP ${r.status}`);
  return (r.headers.getSetCookie?.() ?? []).map((c) => {
    const [nv] = c.split(";");
    const i = nv.indexOf("=");
    return { name: nv.slice(0, i).trim(), value: nv.slice(i + 1).trim(), url: base };
  });
}

async function supabaseCookies(base, persona) {
  const env = envLocal();
  const key = QA_ALIASES[persona] ?? persona.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const email = env[`QA_TEST_${key}_EMAIL`], password = env[`QA_TEST_${key}_PASSWORD`];
  if (!email || !password) {
    throw new Error(`no QA credentials for "${persona}" (QA_TEST_${key}_*) — run: node scripts/qa-test-personas.mjs --apply --extra ${persona}`);
  }
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`${base}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await Promise.all([
      page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 }),
      page.getByRole("button", { name: "Sign in", exact: true }).click(),
    ]);
    return (await ctx.cookies(base)).map((c) => ({ name: c.name, value: c.value, url: base }));
  } finally {
    await browser.close();
  }
}

/** Playwright cookie objects for `persona` on `base`; `null` persona = signed out. */
export async function cookiesFor(base, persona) {
  if (!persona) return [];
  const b = base.replace(/\/$/, "");
  const k = `${b}|${persona}`;
  if (!cache.has(k)) {
    const driver = await driverOf(b);
    cache.set(k, driver === "supabase" ? supabaseCookies(b, persona) : localCookies(b, persona));
  }
  return cache.get(k);
}

export async function cookieHeader(base, persona) {
  return (await cookiesFor(base, persona)).map((c) => `${c.name}=${c.value}`).join("; ");
}

/** Forget a persona's session (after sign-out, or a role switch). */
export function forget(base, persona) {
  cache.delete(`${base.replace(/\/$/, "")}|${persona}`);
}
