/**
 * Phone OTP signs you in. It must never sign you up.
 *
 * ⚠️  THIS RULE HAD NO TEST, WHICH IS HOW IT WENT THE OTHER WAY FOR SO LONG.
 *
 *     `completePhoneSigninAndRespond` used to create an account for any
 *     number it did not recognise, writing `username: null` and whatever name
 *     the sign-in form happened to collect. That made phone OTP a silent
 *     signup path collecting a phone number and nothing else — and since
 *     every person-picker in the product resolves by username, the resulting
 *     account could sign in and yet be findable by no other human.
 *
 *     The 9 tests in `mock/phoneSignin.test.ts` all passed throughout,
 *     because they cover the RPC layer (`request_phone_signin` /
 *     `complete_phone_signin`), which correctly returns a VERDICT and writes
 *     nothing. The account creation was in the application layer above them,
 *     where nothing looked.
 *
 * Runs over HTTP against a live server, so it exercises the route, the flag
 * gate, the rate limiter and the driver exactly as a browser would.
 *
 * ⚠️  RUN THIS AFTER `npm run journeys`, OR ON A FRESH SERVER — it consumes
 *     the `phoneSignin` rate-limit budget that sign-up and sign-in share, and
 *     the journeys need it too. See the note in `probe-signup.mjs`.
 *
 *     node scripts/probe-phone-signin-is-not-signup.mjs
 */

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";

/** A number no seeded profile holds. 5550000000 cannot be allocated in India. */
const UNKNOWN = "+915550000000";
/** Ravi. Seeded with `phone_verified = true`, so a code is legitimately sendable. */
const KNOWN = "+919000000001";

let failures = 0;
let checks = 0;

function check(label, condition, detail) {
  checks += 1;
  if (condition) {
    console.log(`  PASS  ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${label}`);
    if (detail) console.log(`        ${detail}`);
  }
}

async function post(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

/** Count profiles, so "no account was created" is measured and not assumed. */
async function profileCount() {
  const res = await fetch(`${BASE}/api/dev/count-profiles`).catch(() => null);
  if (!res || !res.ok) return null;
  const json = await res.json().catch(() => ({}));
  return json?.data?.count ?? null;
}

async function main() {
  console.log(`\n  base  ${BASE}\n`);

  const before = await profileCount();

  // ── 1. An unknown number is refused, and no code is issued ───────────────
  const unknown = await post("/api/auth/phone-signin/send", { phone: UNKNOWN });

  /**
   * ⚠️  A RATE LIMIT MEANS "COULD NOT TEST", NOT "TEST FAILED". The bucket is
   *     shared with sign-up and with `npm run journeys`; whichever runs
   *     second gets 429, which reported as a failure looks exactly like a
   *     broken refusal. See the same guard in `probe-signup.mjs`.
   */
  if (unknown.json?.error?.code === "RATE_LIMITED" || unknown.status === 429) {
    console.log("  BLOCKED  the shared phoneSignin rate limit is exhausted.");
    console.log("           Restart the dev server and run this before the journeys.");
    console.log("           Nothing was tested.\n");
    process.exit(2);
  }

  check(
    "an unknown number is refused at /send",
    unknown.json?.ok === false,
    `expected ok:false, got ${unknown.status} ${JSON.stringify(unknown.json).slice(0, 200)}`,
  );
  check(
    "…with ACCOUNT_NOT_FOUND, so the UI can offer sign-up instead of a retry",
    unknown.json?.error?.code === "ACCOUNT_NOT_FOUND",
    `got code ${unknown.json?.error?.code}`,
  );
  check(
    "…and the message tells them to sign up",
    /sign up/i.test(String(unknown.json?.error?.message ?? "")),
    `message was: ${unknown.json?.error?.message}`,
  );

  // ── 2. Completion refuses too, for anyone posting straight at it ─────────
  const forged = await post("/api/auth/phone-signin/complete", {
    phone: UNKNOWN,
    code: "000000",
    next: "/",
  });
  check(
    "posting straight to /complete with an unknown number does not create an account",
    forged.json?.ok === false,
    `expected a refusal, got ${forged.status} ${JSON.stringify(forged.json).slice(0, 200)}`,
  );

  // ── 3. No account came into existence along the way ──────────────────────
  const after = await profileCount();
  if (before != null && after != null) {
    check(
      "the profile count is unchanged after both attempts",
      before === after,
      `before ${before}, after ${after} — an account was created`,
    );
  } else {
    console.log("  SKIP  profile count (no /api/dev/count-profiles on this build)");
  }

  // ── 4. A number that DOES have an account still works ────────────────────
  //     The point of the change is to refuse strangers, not to break sign-in.
  //     A regression here would be far worse than the bug being fixed.
  const known = await post("/api/auth/phone-signin/send", { phone: KNOWN });
  const rateLimited = known.json?.error?.code === "OTP_RATE_LIMITED";
  if (rateLimited) {
    console.log("  SKIP  a known number still gets a code (rate-limited from an earlier run)");
  } else {
    check(
      "a number that DOES have an account still gets a code",
      known.json?.ok === true,
      `expected ok:true, got ${known.status} ${JSON.stringify(known.json).slice(0, 200)}`,
    );
  }

  console.log(`\n  ${checks - failures}/${checks} checks passed\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
