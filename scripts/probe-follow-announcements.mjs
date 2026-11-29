/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FOLLOW SOMEBODY, HEAR WHAT THEY MAKE — AND STOP WHEN YOU UNFOLLOW
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  The requirement, in the owner's words: if Sonu follows Anita and Anita
 *  creates a campaign or publishes an article, Sonu gets a notification
 *  every time — and Sonu can unfollow at any time and then get nothing.
 *
 *  ⚠️  THIS DRIVES THE PRODUCT'S OWN ROUTES, NOT THE SERVICE FUNCTIONS.
 *
 *      A unit test on `announceNewNote` proves the announcer works. It
 *      does not prove the note-publishing ROUTE calls it, which is the
 *      part that was missing for campaigns and articles in the first
 *      place — `mentor_published` existed and only sessions raised it.
 *      So every step here is an HTTP call a browser makes.
 *
 *  ⚠️  AND IT ASSERTS THE NEGATIVES, WHICH ARE THE EXPENSIVE HALF.
 *
 *      A follow feature that cannot be switched off is a spam feature. The
 *      three negatives — after unfollowing, with the flag off, and about
 *      your own work — are each a way this becomes unwanted mail.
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
const note = (m) => console.log(`  · ${m}`);
const abort = (why) => { console.log(`\n  ABORT — ${why}.\n`); process.exit(1); };

const jar = new Map();
async function cookieFor(who) {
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
const call = async (who, method, path, body) => {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, {
    method, headers: { cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

/** Sets the audiences too — `rollout` alone leaves an explicit false in place. */
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (b) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `follow-announcement probe: ${key}`, ...b }),
  }).then((r) => r.json());
  const r = await patch({ rollout: on ? "all" : "none" });
  if (!r?.ok) abort(`could not set ${key}: ${JSON.stringify(r?.error)}`);
  for (const a of ["learner", "mentor", "anonymous"]) await patch({ audience: a, enabled: on });
  // The flag cache is 5s; the PATCH invalidates it in the serving process.
  await new Promise((res) => setTimeout(res, 400));
}

/** Sonu's unread notifications about a given entity. */
async function noticesFor(who, eventType) {
  const r = await call(who, "GET", "/api/notifications?limit=50&offset=0");
  const items = r.json?.data?.items ?? [];
  return items.filter((i) => i.eventType === eventType);
}

const SONU = "learner";   // Ravi — a learner who follows people
const ANITA = "dual";     // Anita — learner AND verified partner, so she publishes

console.log("\n═══ Follow announcements: campaigns and articles ═══\n");

const anitaId = (await call(ANITA, "GET", "/api/me")).json?.data?.user?.id;
if (!anitaId) abort("could not resolve Anita's user id");
note(`following target: ${anitaId.slice(0, 8)}`);

await setFlag("enableMentorFollows", true);
await setFlag("enableStudentCampaigns", true);
await setFlag("enableNotePublishing", true);

/* ─── 1. Sonu follows Anita ─────────────────────────────────────────────── */
console.log("1. Sonu follows Anita");
{
  const r = await call(SONU, "POST", "/api/mentors/follow", { mentorId: anitaId });
  ok("the follow is accepted", [200, 201].includes(r.status),
    `got ${r.status} ${JSON.stringify(r.json?.error)}`);
  ok("…and the product reports him as following", r.json?.data?.following === true,
    `following=${r.json?.data?.following}`);
  note(`Anita now has ${r.json?.data?.followers} follower(s)`);
}

/* ─── 2. Anita opens a learning pool ───────────────────────────────────── */
console.log("\n2. Anita creates a campaign — Sonu should hear about it");
let campaignId = null;
{
  const before = (await noticesFor(SONU, "mentor_published_campaign")).length;

  const created = await call(ANITA, "POST", "/api/campaigns", {
    title: "LIC AAO reasoning intensive",
    verticalKey: "bank_po",
    description: "Pooling for a focused reasoning set.",
    perLearnerPaise: 49900,
    viabilityPaise: 249500,
    floorLearners: 5,
    expiresInDays: 30,
  });
  ok("the campaign is created", [200, 201].includes(created.status),
    `got ${created.status} ${JSON.stringify(created.json?.error)}`);
  campaignId = created.json?.data?.campaign?.id ?? null;

  // The announcement is fire-and-forget so the campaign is never lost to a
  // notification failure — give it a moment to land.
  await new Promise((r) => setTimeout(r, 900));

  const after = await noticesFor(SONU, "mentor_published_campaign");
  ok("Sonu is notified about the new pool", after.length > before,
    `${before} -> ${after.length}`);

  const latest = after[0];
  if (latest) {
    note(`"${latest.subject}"`);
    ok("…the notice names the pool", /LIC AAO/.test(`${latest.subject} ${latest.body}`));
    ok("…calls it a pool rather than a class",
      /pool/i.test(latest.subject) && !/class/i.test(latest.subject),
      latest.subject);
    ok("…reads as an Update, never Done", latest.tone === "neutral" || latest.tone == null,
      `tone=${latest.tone}`);
    ok("…and links to the pool itself",
      typeof latest.href === "string" && latest.href.startsWith("/campaigns/"),
      String(latest.href));
  }
}

/* ─── 3. Anita publishes an article ────────────────────────────────────── */
console.log("\n3. Anita publishes an article — Sonu should hear about that too");
{
  const before = (await noticesFor(SONU, "mentor_published_note")).length;

  const published = await call(ANITA, "POST", "/api/notes", {
    title: "Why Group D steno carries more reasoning than you expect",
    body: "A short note on where the marks actually are, with three worked examples.",
  });
  ok("the article is published", [200, 201].includes(published.status),
    `got ${published.status} ${JSON.stringify(published.json?.error)}`);

  await new Promise((r) => setTimeout(r, 900));

  const after = await noticesFor(SONU, "mentor_published_note");
  ok("Sonu is notified about the article", after.length > before,
    `${before} -> ${after.length}`);

  const latest = after[0];
  if (latest) {
    note(`"${latest.subject}"`);
    ok("…the notice names the article", /Group D steno/.test(`${latest.subject} ${latest.body}`));
    ok("…promises nothing to pay", /nothing to pay/i.test(latest.body), latest.body?.slice(0, 80));
    ok("…and links to the article",
      typeof latest.href === "string" && latest.href.startsWith("/notes/"),
      String(latest.href));
  }
}

/* ─── 4. Sonu unfollows. Nothing more should arrive ────────────────────── */
console.log("\n4. Sonu unfollows — and must stop hearing anything");
{
  const r = await call(SONU, "DELETE", "/api/mentors/follow", { mentorId: anitaId });
  ok("the unfollow is accepted", [200, 204].includes(r.status),
    `got ${r.status} ${JSON.stringify(r.json?.error)}`);

  const beforeCampaign = (await noticesFor(SONU, "mentor_published_campaign")).length;
  const beforeNote = (await noticesFor(SONU, "mentor_published_note")).length;

  await call(ANITA, "POST", "/api/campaigns", {
    title: "UPSC essay structure clinic",
    verticalKey: "bpsc",
    description: "After unfollowing — Sonu must not hear about this.",
    perLearnerPaise: 49900, viabilityPaise: 249500, floorLearners: 5, expiresInDays: 30,
  });
  await call(ANITA, "POST", "/api/notes", {
    title: "After the unfollow — nobody should be told about this",
    body: "If this reaches an unfollowed learner, the subscription outlived the follow.",
  });
  await new Promise((r) => setTimeout(r, 900));

  ok("no new pool notice after unfollowing",
    (await noticesFor(SONU, "mentor_published_campaign")).length === beforeCampaign,
    "the follower list must be read at send time, not captured at follow time");
  ok("no new article notice after unfollowing",
    (await noticesFor(SONU, "mentor_published_note")).length === beforeNote);
}

/* ─── 5. The admin switch ──────────────────────────────────────────────── */
console.log("\n5. With the feature switched off, nothing is announced at all");
{
  // Re-follow first, so the only thing being tested is the flag.
  await call(SONU, "POST", "/api/mentors/follow", { mentorId: anitaId });
  await setFlag("enableMentorFollows", false);

  const before = (await noticesFor(SONU, "mentor_published_note")).length;
  await call(ANITA, "POST", "/api/notes", {
    title: "Published while following is switched off",
    body: "An admin turned the whole feature off; this must reach nobody.",
  });
  await new Promise((r) => setTimeout(r, 900));

  ok("the flag silences announcements for everybody",
    (await noticesFor(SONU, "mentor_published_note")).length === before,
    "an admin must be able to switch this off product-wide");

  await setFlag("enableMentorFollows", true);
  const still = await call(SONU, "DELETE", "/api/mentors/follow", { mentorId: anitaId });
  ok("…and unfollowing still works regardless of the flag",
    [200, 204].includes(still.status),
    "a control that can create a subscription must always be able to end one");
}

/* ─── 6. Never about your own work ─────────────────────────────────────── */
console.log("\n6. Anita does not get told about her own publishing");
{
  // Anita follows herself is not offerable in the UI; assert the announcer
  // skips the author even if the follow row somehow exists.
  const mine = await noticesFor(ANITA, "mentor_published_note");
  const aboutHerOwn = mine.filter((n) => /Group D steno|unfollow|switched off/i.test(n.subject ?? ""));
  ok("no self-announcements in her own bell", aboutHerOwn.length === 0,
    `${aboutHerOwn.length} found`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
