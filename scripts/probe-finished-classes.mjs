/**
 * A class that has already happened must not be for sale — proved against
 * the real page and the real API, on real Postgres.
 *
 * ⚠️  THE FIXTURE IS BUILT HERE, NOT FOUND.
 *
 *     The obvious way to write this is to look for a finished class in the
 *     seed. That is exactly what must NOT happen: `seed:refresh` now keeps
 *     the seed honest, so after a refresh there is no such class and a probe
 *     that searched for one would find nothing, assert nothing, and pass.
 *     It would go green precisely because the other half of the fix worked.
 *
 *     So this creates a class, moves its clock past the end, and then
 *     checks. The state under test is manufactured, deliberately and
 *     visibly.
 *
 * Run `npm run dev:pglite` first.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};
const abort = (why) => { console.log(`\n  ABORT — ${why}.\n`); process.exit(1); };

const jar = new Map();
async function cookieFor(who) {
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}
const call = async (who, method, path, body) => {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, {
    method, headers: { cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* an HTML page */ }
  return { status: res.status, json, text };
};

/**
 * ⚠️  PAYMENTS MUST BE ON, OR THIS PROBE LIES.
 *
 *     With `enablePayments` off, checkout answers 403 FEATURE_DISABLED
 *     before it ever reaches the finished-class guard — and "the order was
 *     refused" passes on the wrong refusal. The first run of this file did
 *     exactly that and scored a green tick for a code path it never entered.
 *
 *     `rollout` is the switch, not `enabled` (a trigger derives that), and
 *     the audiences do not inherit the master.
 */
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `finished-classes probe: ${key}`, ...b }),
  }).then((r) => r.json());
  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key}: ${JSON.stringify(r?.error)}`);
  for (const audience of ["learner", "mentor", "anonymous"]) await patch({ audience, enabled: on });
  await new Promise((res) => setTimeout(res, 350));
}

console.log("\n═══ Nothing finished is for sale ═══\n");

await setFlag("enablePayments", true);
await setFlag("enableThirdPartyPayment", true);

/*
 * Find a paid class to age.
 *
 * ⚠️  PICK ONE WHOSE PARTNER HAS HEADROOM.
 *
 *     Moving a class's date counts as taking on new work, so 030's
 *     concurrency trigger re-evaluates the partner's active load and raises
 *     `TOO_MANY_ACTIVE_SESSIONS` if they are at their limit. That is the
 *     product working correctly; it is the FIXTURE that has to accommodate
 *     it. Choosing the least-loaded partner is enough and keeps the arranged
 *     state otherwise untouched.
 */
const discover = await call("gita", "GET", "/api/sessions?limit=50");
const all = discover.json?.data?.sessions ?? [];
const load = new Map();
for (const s of all) load.set(s.mentorId, (load.get(s.mentorId) ?? 0) + 1);

const target = all
  .filter((s) => !s.free && s.pricePaise > 0)
  .sort((a, b) => (load.get(a.mentorId) ?? 0) - (load.get(b.mentorId) ?? 0))[0];
if (!target) abort("no paid class in the seed");

/*
 * `/api/dev/arrange` is the local-only fixture door. Moving the clock rather
 * than marking the class `completed` is the whole point: `completed` is the
 * state the product handles correctly, and `scheduled`-but-over is the state
 * that produced the bug.
 */
const past = new Date(Date.now() - 30 * 86_400_000).toISOString();

/**
 * The dev server loads `.env.local`; a bare `node` script does not. Read it
 * here rather than requiring the operator to export the secret by hand —
 * getting this wrong reads as "the arrangement channel is broken" when it is
 * working exactly as designed.
 */
function secretFromEnvFile() {
  try {
    const text = readFileSync(join(process.cwd(), ".env.local"), "utf8");
    const line = text.split("\n").find((l) => l.trim().startsWith("E2E_ARRANGE_SECRET="));
    // `\$` is escaped in this file so dotenv-expand leaves it alone.
    return line?.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
  } catch { return undefined; }
}

const secret = (process.env.E2E_ARRANGE_SECRET ?? secretFromEnvFile())?.trim();
if (!secret) abort("E2E_ARRANGE_SECRET is not set — the arrangement channel fails closed without it");

const arranged = await fetch(`${B}/api/dev/arrange`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    // A header, not the body: in the body it lands in request logs.
    "x-arrange-secret": secret,
    cookie: await cookieFor("admin"),
  },
  /*
   * ⚠️  MOVE THE CLOCK, TOUCH NOTHING ELSE.
   *
   *     Writing `status` alongside it trips the mentor-capacity trigger
   *     (`TOO_MANY_ACTIVE_SESSIONS`) — and writing it at all would miss the
   *     point: the class must keep whatever non-terminal status it already
   *     has. "Finished but still marked scheduled/confirmed" IS the defect.
   */
  body: JSON.stringify({
    op: "update",
    table: "sessions",
    values: { scheduled_at: past },
    filters: [{ col: "id", op: "eq", val: target.id }],
  }),
}).then(async (r) => ({ status: r.status, text: await r.text() }));

if (arranged.status !== 200) {
  abort(`could not age the fixture: ${arranged.status} ${arranged.text.slice(0, 300)}`);
}
console.log(`  aged: ${target.title} -> started ${past}, still marked "scheduled"\n`);

console.log("1. The database refuses the money, whatever the page shows");
{
  const checkout = await call("rahul", "POST", "/api/payments/checkout", { sessionId: target.id });
  ok("creating an order is refused", checkout.status >= 400, `got ${checkout.status}`);
  ok("…and says the class is closed, not something generic",
    /SESSION_CLOSED|finished|no longer for sale/i.test(JSON.stringify(checkout.json ?? {})),
    JSON.stringify(checkout.json?.error));

  // Every purchase path goes through the same trigger, which is why it is a
  // trigger: there are five distinct insert sites for payment_orders.
  const me = await call("rahul", "GET", "/api/me");
  const myId = me.json?.data?.user?.id;
  const seats = await call("rahul", "POST", "/api/payments/seats", {
    sessionId: target.id, beneficiaries: [myId],
  });
  ok("buying seats is refused by the same rule", seats.status >= 400, `got ${seats.status}`);
}

console.log("\n2. The page stops advertising it");
{
  const page = await call("rahul", "GET", `/sessions/${target.id}`);
  ok("the class page still loads", page.status === 200, `got ${page.status}`);

  const body = page.text.replace(/\s+/g, " ");
  ok("it says the class has finished", /This class has finished/i.test(body));
  ok("it does NOT say the class will run", !/will run/i.test(body),
    "'11 seats left · will run' about something that ran last week is the original defect");
  ok("it does NOT offer seats left", !/Seats left/i.test(body));
  ok("it marks the price as not for sale", /Not for sale/i.test(body));
  ok("it does not offer 'Buy seats'", !/Paying for someone else/i.test(body));
}

console.log("\n3. A class that has NOT finished is untouched");
{
  const future = (discover.json?.data?.sessions ?? [])
    .find((s) => s.id !== target.id && !s.free && new Date(s.scheduledAt).getTime() > Date.now());
  if (!future) abort("no upcoming paid class to compare against — the guard could be refusing everything");

  const page = await call("rahul", "GET", `/sessions/${future.id}`);
  const body = page.text.replace(/\s+/g, " ");
  ok("an upcoming class still shows its seats", /Seats left/i.test(body),
    "without this the whole assertion set above passes by breaking every class");
  ok("…and does not claim to have finished", !/This class has finished/i.test(body));

  /*
   * This is the assertion that stops the whole file passing by breaking
   * every class, so its accepted set has to be exactly right: 201 is a
   * created order, 200 an existing one returned, 409 "you already have one".
   * All three mean the guard let it through.
   */
  const checkout = await call("gita", "POST", "/api/payments/checkout", { sessionId: future.id });
  ok("…and can still be bought", [200, 201, 409].includes(checkout.status),
    `got ${checkout.status} ${JSON.stringify(checkout.json?.error)}`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
