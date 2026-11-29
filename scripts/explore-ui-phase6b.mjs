#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 *  PHASE 6b — THE FOUR THREADS PHASE 6 LEFT HANGING
 * ══════════════════════════════════════════════════════════════════════════
 *  1. Note voting — phase 6 read `data.note.id`; the route returns `noteId`.
 *  2. Rating — the "attendee rates" case came back 409, because Ravi already
 *     has a seeded rating on that class. So the real question is whether a
 *     rating can be revised, and by whom.
 *  3. Screen sharing — `screenShareAvailable` was false for everybody
 *     because `enableLiveScreenShare` is off. Drive the flag.
 *  4. Mid-campaign join — there was no pool with a partner attached, so
 *     make one: a verified partner claims the pot, THEN a late learner is
 *     invited in. That is the moat's full arc, and the point at which the
 *     price locks.
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const COMPLETED = "11111111-1111-4111-8111-000000000003";
const LIVE = "11111111-1111-4111-8111-000000000007";
const MEERA = "00000000-0000-0000-0000-000000000007";

const findings = [];
const note = (level, area, detail) => {
  findings.push({ level, area, detail });
  console.log(`${{ ok: "  ok  ", warn: " WARN ", bad: " BAD  ", info: " info " }[level]} ${area} — ${detail}`);
};
async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ as }),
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
  if (r.code === "FEATURE_DISABLED") return { level: "warn", word: "refused BY THE FLAG" };
  if (r.ok === false || [401, 403, 404, 405].includes(r.status)) return { level: "ok", word: `refused ${r.code ?? r.status}` };
  return { level: "bad", word: "*** ALLOWED ***" };
}
const expectRefused = (label, r) => { const v = outcome(r); note(v.level, label, `${r.status} ${v.word}`); };
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH", headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `phase 6b drive: exercising ${key}` }),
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
const was = {};
async function flagOn(key) {
  const cfg = await api("learner", "GET", "/api/config");
  was[key] = cfg.data?.flags?.[key] === true;
  if (was[key]) return true;
  return (await setFlag(key, true)) && (await waitForFlag(key, true));
}
async function restore() {
  for (const [k, on] of Object.entries(was)) if (!on) { await setFlag(k, false); await waitForFlag(k, false); }
  note("info", "flags restored", Object.keys(was).join(", "));
}

// ══ 1. Note voting, with the key the route actually returns ══════════════
console.log("\n=== notes: publish, then vote ===");
if (!(await flagOn("enableNotePublishing"))) {
  note("warn", "enableNotePublishing", "could not turn on");
} else {
  const published = await api("dual", "POST", "/api/notes", {
    title: "Answer structure for a 15-marker (quartz lantern meadow)",
    body: "Intro in two lines, three body points with one Bihar-specific example each, then a conclusion that answers the question rather than summarising it.",
    vertical: "bpsc",
  });
  const noteId = published.data?.noteId ?? published.data?.note?.id ?? null;
  note(noteId ? "ok" : "bad", "a partner publishes a note", `${published.status} noteId=${noteId ?? "(absent)"}`);

  if (noteId) {
    const feed = await api("learner", "GET", "/api/notes?limit=20&sort=new");
    const found = (feed.data?.notes ?? []).find((n) => n.id === noteId);
    note(found ? "ok" : "bad", "it appears in the learner's feed",
      found ? `listed, score=${found.score ?? found.votes ?? "?"}` : "published but not listed");

    const up = await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 1 });
    note(up.ok === true ? "ok" : "bad", "upvote", `${up.status} ${JSON.stringify(up.data ?? {}).slice(0, 70)}`);
    const down = await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: -1 });
    note(down.ok === true ? "ok" : "bad", "changing it to a downvote", `${down.status} ${JSON.stringify(down.data ?? {}).slice(0, 70)}`);
    const cleared = await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 0 });
    note(cleared.ok === true ? "ok" : "bad", "clearing the vote", `${cleared.status} ${JSON.stringify(cleared.data ?? {}).slice(0, 70)}`);

    expectRefused("a vote of 2", await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 2 }));
    expectRefused("an anonymous vote", await api(null, "POST", `/api/notes/${noteId}/vote`, { vote: 1 }));
    expectRefused("voting on a note that does not exist",
      await api("learner", "POST", "/api/notes/99999999-9999-4999-8999-999999999999/vote", { vote: 1 }));
    expectRefused("a learner hiding somebody's note",
      await api("learner", "POST", `/api/notes/${noteId}/hide`, { reason: "I disagree with this note" }));

    const selfVote = await api("dual", "POST", `/api/notes/${noteId}/vote`, { vote: 1 });
    note("info", "the author upvoting their own note", `${selfVote.status} ok=${selfVote.ok} ${selfVote.code ?? ""}`);
  }
}

// ══ 2. Can a rating be revised? ═════════════════════════════════════════
console.log("\n=== revising a rating ===");
const existing = await api("learner", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 3, review: "On reflection, the middle section dragged (cobalt walnut)" });
note("info", "the same learner rating again", `${existing.status} ${existing.code ?? "ok"} — ` +
  (existing.ok ? "accepted as an edit" : "refused; one rating per person, and it stands"));
const secondRater = await api("learner2", "POST", `/api/sessions/${COMPLETED}/rating`, { stars: 4, review: "Useful, would attend again (harbour thistle)" });
note("info", "a different attendee rating", `${secondRater.status} ${secondRater.code ?? "ok"}`);

// ══ 3. Screen sharing, driven by its own flag ════════════════════════════
console.log("\n=== screen sharing ON and OFF ===");
if (!(await flagOn("enableLiveSessions"))) {
  note("warn", "enableLiveSessions", "could not turn on");
} else {
  const off = await api("dual", "GET", `/api/sessions/${LIVE}/live`);
  note(off.data?.screenShareAvailable === false ? "ok" : "warn", "screen share OFF",
    `screenShareAvailable=${off.data?.screenShareAvailable}`);

  if (await flagOn("enableLiveScreenShare")) {
    const on = await api("dual", "GET", `/api/sessions/${LIVE}/live`);
    const learnerOn = await api("learner", "GET", `/api/sessions/${LIVE}/live`);
    note(on.data?.screenShareAvailable === true ? "ok" : "bad", "screen share ON for the partner",
      `screenShareAvailable=${on.data?.screenShareAvailable}`);
    note("info", "screen share ON for a learner",
      `screenShareAvailable=${learnerOn.data?.screenShareAvailable} — ` +
      (learnerOn.data?.screenShareAvailable ? "learners may share too" : "partner only"));
  } else {
    note("warn", "enableLiveScreenShare", "could not turn on");
  }
}

// ══ 4. The full arc: pool fills, partner claims it, a late learner joins ══
console.log("\n=== a partner claims the pot, then a late learner joins ===");
const open = (await api("learner", "GET", "/api/campaigns?limit=40")).data?.campaigns ?? [];
const claimable = open.find((c) => c.status === "open_to_mentors");
note(claimable ? "ok" : "warn", "a pool is open to partners",
  claimable ? `${claimable.title?.slice(0, 42)} — ${claimable.learnerCount} committed, ₹${(claimable.pooledPaise ?? 0) / 100} pooled` : "none in the seed");

if (claimable) {
  expectRefused("a learner claiming the pot",
    await api("learner", "POST", `/api/campaigns/${claimable.id}/accept`, { outline: "I would teach polity first, then Bihar geography, over four sessions." }));
  expectRefused("an anonymous claim",
    await api(null, "POST", `/api/campaigns/${claimable.id}/accept`, { outline: "I would teach polity first, then Bihar geography, over four sessions." }));
  expectRefused("a claim with no outline",
    await api("mentor3", "POST", `/api/campaigns/${claimable.id}/accept`, {}));

  const claimed = await api("mentor3", "POST", `/api/campaigns/${claimable.id}/accept`,
    { outline: "Four sessions: polity foundations, Bihar-specific geography, answer structure, then a timed mock with feedback." });
  note(claimed.ok === true ? "ok" : "info", "a verified partner claims the pot",
    `${claimed.status} ok=${claimed.ok} ${claimed.code ?? ""} status=${claimed.data?.campaign?.status} ${(claimed.message ?? "").slice(0, 60)}`);

  if (claimed.ok) {
    const twice = await api("dual", "POST", `/api/campaigns/${claimable.id}/accept`,
      { outline: "A second partner trying to claim a pot that is already taken by someone else." });
    expectRefused("a second partner claiming the same pot", twice);

    // The late joiner: the price is locked and a partner is named.
    const invite = await api("learner", "POST", `/api/campaigns/${claimable.id}/invites`, { inviteeUserId: MEERA });
    const token = invite.data?.invite?.token ?? invite.data?.token;
    note(invite.ok === true ? "ok" : "info", "a member can still invite after the pot is claimed",
      `${invite.status} ${invite.code ?? ""}`);

    if (token) {
      const preview = await api(null, "GET", `/api/invites/${token}`);
      note(preview.data?.mentor?.fullName ? "ok" : "warn",
        "a late joiner is told who is teaching before committing",
        `partner=${preview.data?.mentor?.fullName ?? "(not named)"} ` +
        `profile=${preview.data?.mentor?.profileUrl ?? "-"} price=₹${(preview.data?.campaign?.perLearnerPaise ?? 0) / 100}`);

      const before = (await api("learner", "GET", `/api/campaigns/${claimable.id}`)).data?.campaign;
      const joined = await api("newbie", "POST", `/api/invites/${token}/accept`);
      const after = (await api("learner", "GET", `/api/campaigns/${claimable.id}`)).data?.campaign;
      note(joined.ok === true ? "ok" : "info", "joining a pool that already has a partner",
        `${joined.status} ok=${joined.ok} ${joined.code ?? ""} ${(joined.message ?? "").slice(0, 60)}`);
      note("info", "what the late join changed",
        `committed ${before?.learnerCount} → ${after?.learnerCount}, ` +
        `per-learner ₹${(before?.perLearnerPaise ?? 0) / 100} → ₹${(after?.perLearnerPaise ?? 0) / 100}, ` +
        `pooled ₹${(before?.pooledPaise ?? 0) / 100} → ₹${(after?.pooledPaise ?? 0) / 100}`);
      note(after?.perLearnerPaise === before?.perLearnerPaise ? "ok" : "warn",
        "the price the earlier members agreed to did not move",
        `₹${(before?.perLearnerPaise ?? 0) / 100} → ₹${(after?.perLearnerPaise ?? 0) / 100}`);
      note(joined.data?.paymentCaptured === false ? "ok" : "warn",
        "no money was taken on the join itself", `paymentCaptured=${joined.data?.paymentCaptured}`);
    }
  }
}

await restore();
const tally = findings.reduce((a, f) => ({ ...a, [f.level]: (a[f.level] ?? 0) + 1 }), {});
console.log(`\n=== phase 6b: bad=${tally.bad ?? 0} warn=${tally.warn ?? 0} ok=${tally.ok ?? 0} info=${tally.info ?? 0} ===`);
for (const f of findings.filter((f) => f.level === "bad" || f.level === "warn")) {
  console.log(`  ${f.level.toUpperCase()} ${f.area} — ${f.detail}`);
}
