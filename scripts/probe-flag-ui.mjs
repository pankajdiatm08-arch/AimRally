/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A SWITCHED-OFF FEATURE MUST NOT LEAVE ITS BUTTON BEHIND
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. `FollowButton` rendered regardless of
 *      `enableMentorFollows`. With the feature off, `followMentor`
 *      silently no-ops — so the button flipped optimistically to
 *      "Following", the API answered `ok: true`, and nothing was recorded.
 *      The learner was told they had subscribed to somebody and would then
 *      never hear from them.
 *
 *      `followState` had returned `enabled` all along. The page read only
 *      `.following`. Nothing caught it: `verify:flag-pages` checks whether
 *      a ROUTE is reachable, `probe:flags` checks persona × flag access,
 *      and neither looks at a CONTROL inside a page that loads fine either
 *      way.
 *
 *  ⚠️  IT ASSERTS BOTH DIRECTIONS, WHICH IS THE ONLY WAY IT MEANS
 *      ANYTHING.
 *
 *      "Absent when off" alone passes for a control that is absent
 *      always — including one broken by a typo'd selector, or a feature
 *      somebody deleted. Every case here must also be PRESENT when on, or
 *      the check is measuring nothing. That is the same vacuity trap as
 *      the "0 of 0" flag console and the un-awaited privacy tests.
 *
 *  ⚠️  AND A CONTROL THAT ENDS SOMETHING STAYS. Unfollowing works with
 *      the flag off on purpose: a control that can create a subscription
 *      must always be able to end one. So `alsoWhenOff` marks text that
 *      is EXPECTED to survive — hiding it would trap somebody in a
 *      subscription whose notifications resume the moment an admin
 *      switches the feature back on.
 *
 *  Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const findings = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else {
    fail++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
    findings.push(`${label}${detail ? ` — ${detail}` : ""}`);
  }
};
const abort = (why) => { console.log(`\n  ABORT — ${why}.\n`); process.exit(1); };

const jar = new Map();
async function cookieFor(who) {
  if (who === "anonymous") return "";
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  if (!r.ok) abort(`mock-signin as ${who} answered ${r.status}`);
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}

/** The rendered text of a page, tags and scripts stripped. */
async function textOf(path, who) {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, { headers: cookie ? { cookie } : {}, cache: "no-store" });
  const html = await res.text();
  return {
    status: res.status,
    text: html
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " "),
  };
}

const restore = [];
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `flag-ui probe: ${key}`, ...b }),
  }).then((r) => r.json());

  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key}: ${JSON.stringify(r?.error)}`);
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
  if (!restore.includes(key)) restore.push(key);
  // 5s flag cache; the PATCH invalidates it in the serving process.
  await new Promise((res) => setTimeout(res, 400));
}

/**
 * Each case: with the flag ON the control must be THERE; with it OFF the
 * control must be GONE, while anything in `alsoWhenOff` must remain.
 *
 * `url` must be a page that answers 200 in BOTH states — this probe is
 * about controls inside a working page, not about route gating, which
 * `verify:flag-pages` already covers.
 */
const CASES = [
  {
    flag: "enableMentorFollows",
    url: "/mentors/00000000-0000-0000-0000-000000000002",
    persona: "learner",
    control: ["Follow"],
    why: "the Follow button offered a subscription the service silently refused",
  },
  {
    flag: "enableQrSharing",
    url: "/install",
    persona: "learner",
    /*
     * "QR code" alone matched the card HEADING, which is prose. The
     * heading was wrong too — it announced a QR code with the feature
     * off — so both were fixed; this now asserts the phrase that only
     * appears when a QR is actually offered.
     */
    control: ["from a QR code"],
    why: "the card announced a QR code and then showed none",
  },
  {
    flag: "enableNotePublishing",
    url: "/notes",
    persona: "learner",
    // The control, not the page title: "Published notes" is the heading
    // and stays either way, because reading the feed is still allowed.
    control: ["Publish a note"],
    why: "the feed offered a primary button that led to a 404",
  },
  {
    flag: "enableStandingPoolRequests",
    url: "/search?q=beekeeping%20in%20antarctica",
    persona: "learner",
    control: ["Keep looking for me"],
    why: "the zero-result screen promises persistence the feature cannot deliver",
  },
  {
    flag: "enableWiderNetworkResults",
    url: "/search?q=PCR",
    persona: "learner",
    control: ["Wider network"],
    why: "external results must vanish entirely, not merely stop loading",
  },
];

console.log("\n═══ A switched-off feature leaves no control behind ═══\n");

for (const c of CASES) {
  console.log(`${c.flag}  ->  ${c.url}`);

  /* ── ON: the control must exist, or the OFF assertion proves nothing ── */
  await setFlag(c.flag, true);
  const on = await textOf(c.url, c.persona);
  if (on.status !== 200) {
    ok(`the page loads with ${c.flag} on`, false, `HTTP ${on.status}`);
    continue;
  }
  const presentWhenOn = c.control.filter((t) => on.text.includes(t));
  ok(`with it ON, the control is there`,
    presentWhenOn.length === c.control.length,
    `missing: ${c.control.filter((t) => !on.text.includes(t)).join(", ")} — ` +
    `without this the OFF check below is vacuous`);

  /* ── OFF: the control must be gone, the page must still work ────────── */
  await setFlag(c.flag, false);
  const off = await textOf(c.url, c.persona);
  ok(`…the page still loads with it OFF`, off.status === 200, `HTTP ${off.status}`);

  const leftBehind = c.control.filter((t) => off.text.includes(t));
  ok(`…and the control is gone`, leftBehind.length === 0,
    `still showing: ${leftBehind.join(", ")} — ${c.why}`);

  for (const t of c.alsoWhenOff ?? []) {
    ok(`…while "${t}" correctly survives`, off.text.includes(t),
      "a control that ends something must always be reachable");
  }

  await setFlag(c.flag, true);
  console.log("");
}

/* ── put everything back ──────────────────────────────────────────────── */
for (const key of restore) await setFlag(key, true);
console.log(`  restored ${restore.length} flag(s) to on\n`);

console.log(`  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
