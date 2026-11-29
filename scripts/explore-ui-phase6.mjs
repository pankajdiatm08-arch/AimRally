#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 *  PHASE 6 — THE LEFTOVERS, EACH WITH A FIXTURE IT ACTUALLY HAS
 * ══════════════════════════════════════════════════════════════════════════
 *  Phase 5b could not test rating ("no completed class") or note voting
 *  ("nothing published"), and both were true: `GET /api/sessions` lists
 *  upcoming classes, and the notes feed is empty until somebody publishes.
 *  A missing fixture is not a finding — so this phase creates what it needs
 *  and then asks.
 *
 *  Covers: rating a finished class, publishing a note and voting on it,
 *  what the join ticket says about screen sharing, joining a pool that
 *  already has a partner, and answering a co-teaching offer.
 *
 *  ⚠️  SCREEN SHARING HAS NO IN-APP BUTTON, AND THAT IS NOT A GAP.
 *      `VideoRoomLauncher` renders a sentence — "Screen sharing is available
 *      to you in this interactive room" — because the sharing itself happens
 *      in the external video room the join ticket points at. So the thing to
 *      assert is the ticket's `screenShareAvailable`, per person, not a
 *      control that was never meant to exist. Counting buttons would have
 *      filed this as broken.
 *
 *  ⚠️  RUN INSIDE A SNAPSHOT — publishes, rates and joins:
 *        node scripts/mock-snapshot.mjs save
 *        node scripts/explore-ui-phase6.mjs
 *        node scripts/mock-snapshot.mjs restore
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3100";

const COMPLETED = "11111111-1111-4111-8111-000000000003";
const LIVE = "11111111-1111-4111-8111-000000000007";
const MENTOR3_ID = "00000000-0000-0000-0000-000000000008";

const findings = [];
const note = (level, area, detail) => {
  findings.push({ level, area, detail });
  console.log(`${{ ok: "  ok  ", warn: " WARN ", bad: " BAD  ", info: " info " }[level]} ${area} — ${detail}`);
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}
async function api(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}
function outcome(r) {
  if (r.status >= 500) return { level: "bad", word: `SERVER ERROR ${r.status} — unanswered` };
  if (r.code === "FEATURE_DISABLED") return { level: "warn", word: "refused BY THE FLAG — not an authz answer" };
  if (r.ok === false || [401, 403, 404, 405].includes(r.status)) return { level: "ok", word: `refused ${r.code ?? r.status}` };
  return { level: "bad", word: "*** ALLOWED ***" };
}
const expectRefused = (label, r) => { const v = outcome(r); note(v.level, label, `${r.status} ${v.word}`); };

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH", headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `phase 6 drive: exercising ${key}` }),
  });
  return res.ok;
}
async function waitForFlag(key, expected) {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie: await cookieFor("learner") } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return true;
    await new Promise((s) => setTimeout(s, 1200));
  }
  return false;
}
const asFound = {};
async function flagOn(key) {
  const cfg = await api("learner", "GET", "/api/config");
  asFound[key] = cfg.data?.flags?.[key] === true;
  if (asFound[key]) return true;
  return (await setFlag(key, true)) && (await waitForFlag(key, true));
}

const WORDS = ["amber", "cobalt", "harbour", "lantern", "meadow", "quartz", "thistle", "walnut"];
const stamp = () => Array.from({ length: 3 }, (_, i) => WORDS[(i * 3 + WORDS.length) % WORDS.length]).join(" ");

// ══ 1. Rating a class that has actually finished ══════════════════════════
console.log("\n=== rating a finished class ===");
const done = await api("learner", "GET", `/api/sessions/${COMPLETED}`);
note(done.data?.session?.status === "completed" ? "ok" : "warn", "the fixture is genuinely finished",
  `status=${done.data?.session?.status} — ${done.data?.session?.title?.slice(0, 40)}`);

expectRefused("six stars out of five", await api("learner", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 6 }));
expectRefused("zero stars", await api("learner", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 0 }));
expectRefused("two and a half stars", await api("learner", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 2.5 }));
expectRefused("a two-character review", await api("learner", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 4, review: "ok" }));
expectRefused("rating a class you never attended", await api("newbie", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 5, review: `Never attended but rating anyway (${stamp()})` }));
expectRefused("an anonymous rating", await api(null, "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 1 }));
expectRefused("the partner rating their own class", await api("dual", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 5, review: `Rating my own teaching (${stamp()})` }));

const rated = await api("learner", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 5, review: `Clear and well paced (${stamp()})` });
note(rated.ok === true ? "ok" : "info", "an attendee rating the class",
  `${rated.status} ok=${rated.ok} ${rated.code ?? ""} ${(rated.message ?? "").slice(0, 60)}`);
if (rated.ok) {
  const changed = await api("learner", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 3, review: `Changed my mind on reflection (${stamp()})` });
  note("info", "rating the same class twice", `${changed.status} ok=${changed.ok} ${changed.code ?? ""} — ` +
    (changed.ok ? "treated as an edit" : "refused, one rating per person"));
}

// ══ 2. Publishing a note, then voting on it ══════════════════════════════
console.log("\n=== notes: publish, then vote ===");
if (!(await flagOn("enableNotePublishing"))) {
  note("warn", "enableNotePublishing", "could not turn on — note voting untested");
} else {
  const published = await api("dual", "POST", "/api/notes", {
    title: `Answer structure for a 15-marker (${stamp()})`,
    body: "Intro in two lines, three body points with one Bihar-specific example each, then a conclusion that answers the question asked rather than summarising.",
    vertical: "bpsc",
  });
  note(published.ok === true ? "ok" : "bad", "a partner publishes a note",
    `${published.status} ok=${published.ok} ${published.code ?? ""} ${(published.message ?? "").slice(0, 70)}`);

  const noteId = published.data?.note?.id ?? published.data?.id ?? null;
  if (!noteId) {
    note("warn", "note id", `not in the response — keys: ${Object.keys(published.data ?? {}).join(", ")}`);
  } else {
    const feed = await api("learner", "GET", "/api/notes?limit=20&sort=new");
    const visible = (feed.data?.notes ?? []).some((n) => n.id === noteId);
    note(visible ? "ok" : "bad", "it appears in the learner's feed", visible ? "found in the feed" : "published but not listed");

    const up = await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 1 });
    note(up.ok === true ? "ok" : "bad", "upvote", `${up.status} ok=${up.ok} ${up.code ?? ""} score=${JSON.stringify(up.data ?? {}).slice(0, 60)}`);
    const down = await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: -1 });
    note(down.ok === true ? "ok" : "bad", "changing it to a downvote", `${down.status} ok=${down.ok} ${down.code ?? ""}`);
    const clear = await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 0 });
    note(clear.ok === true ? "ok" : "bad", "clearing the vote", `${clear.status} ok=${clear.ok} ${clear.code ?? ""}`);

    expectRefused("a vote of 2", await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 2 }));
    expectRefused("an anonymous vote", await api(null, "POST", `/api/notes/${noteId}/vote`, { vote: 1 }));
    expectRefused("voting on a note that does not exist",
      await api("learner", "POST", "/api/notes/99999999-9999-4999-8999-999999999999/vote", { vote: 1 }));

    const selfVote = await api("dual", "POST", `/api/notes/${noteId}/vote`, { vote: 1 });
    note("info", "the author upvoting their own note", `${selfVote.status} ok=${selfVote.ok} ${selfVote.code ?? ""}`);

    expectRefused("a learner hiding somebody's note",
      await api("learner", "POST", `/api/notes/${noteId}/hide`, { reason: "I disagree with this note" }));
  }
  if (!asFound.enableNotePublishing) { await setFlag("enableNotePublishing", false); await waitForFlag("enableNotePublishing", false); }
}

// ══ 3. Screen sharing: what the join ticket grants, per person ════════════
console.log("\n=== screen sharing, via the join ticket ===");
if (!(await flagOn("enableLiveSessions"))) {
  note("warn", "enableLiveSessions", "could not turn on — ticket untested");
} else {
  const partnerTicket = await api("dual", "GET", `/api/sessions/${LIVE}/live`);
  const learnerTicket = await api("learner", "GET", `/api/sessions/${LIVE}/live`);
  note("info", "the partner's ticket",
    `${partnerTicket.status} screenShare=${partnerTicket.data?.screenShareAvailable} security=${JSON.stringify(partnerTicket.data?.security ?? partnerTicket.data?.linkSecurity ?? null)}`);
  note("info", "a learner's ticket",
    `${learnerTicket.status} screenShare=${learnerTicket.data?.screenShareAvailable}`);

  const strangerTicket = await api("newbie", "GET", `/api/sessions/${LIVE}/live`);
  expectRefused("a non-participant asking for a join ticket", strangerTicket);
  expectRefused("an anonymous join ticket", await api(null, "GET", `/api/sessions/${LIVE}/live`));

  const strangerOpens = await api("mentor3", "POST", `/api/sessions/${LIVE}/live`, {});
  expectRefused("a stranger opening somebody else's room", strangerOpens);
  const learnerCloses = await api("learner", "DELETE", `/api/sessions/${LIVE}/live`);
  expectRefused("a learner closing the room", learnerCloses);
  if (!asFound.enableLiveSessions) { await setFlag("enableLiveSessions", false); await waitForFlag("enableLiveSessions", false); }
}

// ══ 4. Joining a pool that already has a partner ═════════════════════════
console.log("\n=== joining mid-campaign ===");
const campaigns = (await api("learner", "GET", "/api/campaigns?limit=40")).data?.campaigns ?? [];
note("info", "campaigns", Object.entries(campaigns.reduce((a, c) => ({ ...a, [c.status]: (a[c.status] ?? 0) + 1 }), {}))
  .map(([k, v]) => `${k}=${v}`).join(" ") || "none listed");

const withPartner = campaigns.find((c) => c.mentorId && ["mentor_accepted", "confirmed", "scheduled"].includes(c.status))
  ?? campaigns.find((c) => c.mentorId);
if (!withPartner) {
  note("info", "mid-campaign join", "no campaign with a partner attached to join into");
} else {
  note("info", "target pool", `${withPartner.title?.slice(0, 40)} (${withPartner.status}, ${withPartner.learnerCount} committed)`);
  const invite = await api("learner", "POST", `/api/campaigns/${withPartner.id}/invites`, { inviteeUserId: "00000000-0000-0000-0000-000000000007" });
  if (invite.ok) {
    const token = invite.data?.invite?.token ?? invite.data?.token;
    const preview = await api(null, "GET", `/api/invites/${token}`);
    note("ok", "a late joiner sees the partner named before committing",
      `partner=${preview.data?.mentor?.fullName ?? "none"} price=₹${(preview.data?.campaign?.perLearnerPaise ?? 0) / 100} committed=${preview.data?.campaign?.learnerCount}`);
    const joined = await api("newbie", "POST", `/api/invites/${token}/accept`);
    note(joined.ok === true ? "ok" : "info", "joining after a partner has accepted",
      `${joined.status} ok=${joined.ok} ${joined.code ?? ""} count=${joined.data?.campaign?.learnerCount} paymentCaptured=${joined.data?.paymentCaptured}`);
  } else {
    note("info", "inviting into a pool with a partner", `${invite.status} ${invite.code} ${(invite.message ?? "").slice(0, 70)}`);
  }
}

// ══ 5. Answering a co-teaching offer ════════════════════════════════════
console.log("\n=== answering a co-teaching offer ===");
if (!(await flagOn("enableCoTeaching"))) {
  note("warn", "enableCoTeaching", "could not turn on — co-teaching response untested");
} else {
  const own = (await api("dual", "GET", "/api/sessions?mine=1&limit=40")).data?.sessions ?? [];
  const teach = own.find((s) => ["scheduled", "confirmed"].includes(s.status)) ?? own[0];
  if (!teach) {
    note("info", "co-teaching", "the partner has no class to co-teach");
  } else {
    const offered = await api("dual", "POST", `/api/sessions/${teach.id}/co-mentors`, { mentorId: MENTOR3_ID, shareBps: 2500 });
    note(offered.ok === true ? "ok" : "info", "the offer is made", `${offered.status} ok=${offered.ok} ${offered.code ?? ""}`);

    expectRefused("a learner answering somebody's co-teaching offer",
      await api("learner", "POST", "/api/co-mentor-invites", { sessionId: teach.id, accept: true }));
    expectRefused("the lead accepting on the invitee's behalf",
      await api("dual", "POST", "/api/co-mentor-invites", { sessionId: teach.id, accept: true }));
    expectRefused("answering with no session id",
      await api("mentor3", "POST", "/api/co-mentor-invites", { accept: true }));

    const accepted = await api("mentor3", "POST", "/api/co-mentor-invites", { sessionId: teach.id, accept: true });
    note(accepted.ok === true ? "ok" : "bad", "the invited partner accepts",
      `${accepted.status} ok=${accepted.ok} ${accepted.code ?? ""} ${(accepted.message ?? "").slice(0, 60)}`);

    const roster = await api("dual", "GET", `/api/sessions/${teach.id}/co-mentors`);
    const onIt = JSON.stringify(roster.data ?? {}).includes(MENTOR3_ID);
    note(onIt ? "ok" : "bad", "the roster shows them", onIt ? "the co-partner is on the class" : "accepted but absent from the roster");

    // The flag may go off with an offer outstanding — the route says
    // answering must stay possible, because an unanswered offer blocks a
    // payout. Worth confirming rather than trusting the comment.
    if (!asFound.enableCoTeaching) {
      await setFlag("enableCoTeaching", false);
      await waitForFlag("enableCoTeaching", false);
      const stillAnswerable = await api("mentor3", "POST", "/api/co-mentor-invites", { sessionId: teach.id, accept: true });
      note(stillAnswerable.code === "FEATURE_DISABLED" ? "bad" : "ok",
        "answering still works with co-teaching switched off",
        `${stillAnswerable.status} ${stillAnswerable.code ?? "ok"} — ` +
        (stillAnswerable.code === "FEATURE_DISABLED"
          ? "the flag can freeze an outstanding offer, and with it a payout"
          : "the flag does not trap an outstanding offer"));
    }
  }
}

const tally = findings.reduce((a, f) => ({ ...a, [f.level]: (a[f.level] ?? 0) + 1 }), {});
console.log(`\n=== phase 6: bad=${tally.bad ?? 0} warn=${tally.warn ?? 0} ok=${tally.ok ?? 0} info=${tally.info ?? 0} ===`);
for (const f of findings.filter((f) => f.level === "bad" || f.level === "warn")) {
  console.log(`  ${f.level.toUpperCase()} ${f.area} — ${f.detail}`);
}
