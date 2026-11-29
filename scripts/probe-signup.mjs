/**
 * SIGN-UP, END TO END, INCLUDING THE STEP A BROWSER CANNOT DO ON ITS OWN:
 * reading the six-digit code out of the server log, because OTP_DRY_RUN
 * prints it there instead of sending an SMS.
 *
 * ⚠️  THIS IS THE FIRST THING IN THE REPOSITORY THAT CREATES AN ACCOUNT
 *     THROUGH THE PRODUCT'S OWN PATH.
 *
 *     Every unit test, journey and cucumber scenario signs in as a persona
 *     that was seeded directly into the database — `mock-signin` hands out a
 *     cookie for a row that already exists, and the cucumber fixtures insert
 *     users through the service role. So "a new human arrives" had no
 *     coverage at all, which is exactly why nobody noticed that the only
 *     paths creating accounts left `username` null.
 *
 * ⚠️  RUN THIS AFTER `npm run journeys`, OR ON A FRESH SERVER.
 *
 *     Sign-up and sign-in share ONE rate-limit bucket, keyed by caller — two
 *     buckets would mean twice the SMS against one handset for anyone
 *     alternating between the doors, which is exactly what probing looks
 *     like. So this probe consumes budget the journeys also need.
 *
 *     Running it first cost three journey failures that all reported
 *     something other than the truth: two claimed an unknown number produced
 *     no "no account" panel, and one claimed a seeded phone was refused. All
 *     three were `429`. Both now detect a rate limit and say so.
 *
 *     usage: node scripts/probe-signup.mjs <serverLogPath> [baseUrl]
 */
import { readFileSync } from "node:fs";

const LOG = process.argv[2];
const BASE = process.argv[3] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000";

if (!LOG) {
  console.error("  give me the dev server's log file (it carries the dry-run OTP)");
  process.exit(1);
}

/** A number that cannot be allocated in India, so it can never be a real person's. */
const NEW_PHONE = "+9155500" + String(Date.now()).slice(-5);
const NEW_NAME = "Journey Newcomer";
const NEW_USERNAME = "newcomer_" + Date.now().toString(36).slice(-6);

let failures = 0;
let checks = 0;

function check(label, condition, detail) {
  checks += 1;
  if (condition) console.log(`  PASS  ${label}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${label}`);
    if (detail) console.log(`        ${detail}`);
  }
}

async function post(path, body, cookie) {
  const headers = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  const cookies = (res.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  return { status: res.status, json, cookies };
}

const codesFromLog = () => {
  try {
    return [...readFileSync(LOG, "utf8").matchAll(/(\d{6}) is your/g)].map((m) => m[1]);
  } catch {
    return [];
  }
};

async function main() {
  console.log(`\n  base   ${BASE}`);
  console.log(`  phone  ${NEW_PHONE}`);
  console.log(`  user   ${NEW_USERNAME}\n`);

  const before = codesFromLog().length;

  // ── 1. Send a code to a number with no account ──────────────────────────
  const sent = await post("/api/auth/phone-signup/send", { phone: NEW_PHONE });

  /**
   * ⚠️  A RATE LIMIT MEANS "COULD NOT TEST", NOT "TEST FAILED".
   *
   *     Sign-up shares one bucket with sign-in, and `npm run journeys`
   *     exercises the same routes. Whichever runs second gets `429`. Reported
   *     as failures, that produced "0/2 checks passed" and looked exactly
   *     like a broken sign-up — so it says what it actually is, and what to
   *     do about it, and exits distinctly.
   */
  if (sent.json?.error?.code === "RATE_LIMITED" || sent.status === 429) {
    console.log("  BLOCKED  the shared phoneSignin rate limit is exhausted.");
    console.log("           Restart the dev server and run this before the journeys,");
    console.log("           or wait for the window to reset. Nothing was tested.\n");
    process.exit(2);
  }

  check(
    "sign-up sends a code to a number that has no account",
    sent.json?.ok === true,
    `got ${sent.status} ${JSON.stringify(sent.json).slice(0, 200)}`,
  );

  // Poll the log: the write is a console.info on the server, not in our process.
  let code = null;
  for (let waited = 0; waited < 8000 && !code; waited += 200) {
    const all = codesFromLog();
    if (all.length > before) code = all.at(-1);
    else await new Promise((r) => setTimeout(r, 200));
  }
  check("the dry-run code reached the server log", Boolean(code), "no new 6-digit code appeared");
  if (!code) {
    console.log(`\n  ${checks - failures}/${checks} checks passed\n`);
    process.exit(1);
  }

  // ── 2. A username is REQUIRED — the whole point of the new route ─────────
  const noUsername = await post("/api/auth/phone-signup/complete", {
    phone: NEW_PHONE, code, fullName: NEW_NAME,
  });
  check(
    "creating an account WITHOUT a username is refused at the boundary",
    noUsername.json?.ok === false && noUsername.status === 422,
    `expected 422, got ${noUsername.status} ${JSON.stringify(noUsername.json).slice(0, 200)}`,
  );

  // ── 3. A username somebody already holds is refused ──────────────────────
  const taken = await post("/api/auth/phone-signup/complete", {
    phone: NEW_PHONE, code, fullName: NEW_NAME, username: "ravi",
  });
  check(
    "a username somebody already holds is refused",
    taken.json?.error?.code === "CONFLICT",
    `got ${taken.status} ${JSON.stringify(taken.json).slice(0, 200)}`,
  );
  // ── 4. The real thing, WITH THE SAME CODE ────────────────────────────────
  //     Reusing `code` here is the assertion that the two refusals above did
  //     not consume the challenge. A person who mistypes a username or forgets
  //     one must not lose their one-time code as well — punished twice for a
  //     single recoverable mistake. If either refusal consumed it, this call
  //     fails with OTP_NOT_FOUND and says so.
  const created = await post("/api/auth/phone-signup/complete", {
    phone: NEW_PHONE, code, fullName: NEW_NAME, username: NEW_USERNAME, next: "/join/learner",
  });
  check(
    "a new account is created, with the SAME code the two refusals used",
    created.json?.ok === true && created.json?.data?.isNewAccount === true,
    `got ${created.status} ${JSON.stringify(created.json).slice(0, 220)}`,
  );
  check("…and it is signed in", Boolean(created.cookies), "no session cookie was set");
  check(
    "…and it is sent to the profile step, not dropped on the home page",
    created.json?.data?.redirectTo === "/join/learner",
    `redirectTo was ${created.json?.data?.redirectTo}`,
  );

  // ── 5. THE ASSERTION THIS WHOLE EXERCISE EXISTS FOR ──────────────────────
  const me = await fetch(`${BASE}/api/me`, { headers: { cookie: created.cookies } });
  const mj = await me.json().catch(() => ({}));
  check(
    "the new account HAS A USERNAME — no account may be created without one",
    mj?.data?.user?.username === NEW_USERNAME,
    `username is ${JSON.stringify(mj?.data?.user?.username)}`,
  );
  check(
    "…and the name it was given",
    mj?.data?.user?.fullName === NEW_NAME,
    `fullName is ${JSON.stringify(mj?.data?.user?.fullName)}`,
  );
  check(
    "…and an active learner role, as handle_new_user would grant",
    (mj?.data?.roles ?? []).some((r) => r.role === "learner" && r.status === "active"),
    `roles: ${JSON.stringify(mj?.data?.roles)}`,
  );

  // ── 6. The two doors refuse each other's cases ───────────────────────────
  const again = await post("/api/auth/phone-signup/send", { phone: NEW_PHONE });
  check(
    "signing UP with a number that now has an account is refused",
    again.json?.error?.code === "PHONE_ALREADY_USED",
    `got ${again.status} ${JSON.stringify(again.json).slice(0, 200)}`,
  );

  const sentAgain = codesFromLog().length;
  const signin = await post("/api/auth/phone-signin/send", { phone: NEW_PHONE });
  const limited = signin.json?.error?.code === "OTP_RATE_LIMITED" || signin.status === 429;
  if (limited) {
    console.log("  SKIP  the same number can now SIGN IN (rate-limited this run)");
  } else {
    check(
      "…and the same number can now SIGN IN, which it could not before",
      signin.json?.ok === true,
      `got ${signin.status} ${JSON.stringify(signin.json).slice(0, 200)}`,
    );

    /**
     * ── 7. THE ROUND TRIP, WHICH IS THE ONLY THING THAT PROVES AN ACCOUNT ──
     *
     *     Creating an account that cannot then be signed into is worse than
     *     not creating one. This is also the step that caught phone sign-in
     *     gating on `MOCK_DB` alone and therefore never working on pglite —
     *     nothing else in the repository ever signs in through the product's
     *     own route, because every test uses `/api/dev/mock-signin`.
     */
    let signinCode = null;
    for (let waited = 0; waited < 8000 && !signinCode; waited += 200) {
      const all = codesFromLog();
      if (all.length > sentAgain) signinCode = all.at(-1);
      else await new Promise((r) => setTimeout(r, 200));
    }
    const back = await post("/api/auth/phone-signin/complete", {
      phone: NEW_PHONE, code: signinCode ?? "000000", next: "/discover",
    });
    check(
      "…and signing in with that code actually works",
      back.json?.ok === true,
      `got ${back.status} ${JSON.stringify(back.json).slice(0, 220)}`,
    );
    const backMe = await fetch(`${BASE}/api/me`, { headers: { cookie: back.cookies } });
    const bmj = await backMe.json().catch(() => ({}));
    check(
      "…and the session it hands out is the SAME account",
      bmj?.data?.user?.username === NEW_USERNAME,
      `signed in as ${JSON.stringify(bmj?.data?.user?.username)}`,
    );
  }

  console.log(`\n  ${checks - failures}/${checks} checks passed\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
