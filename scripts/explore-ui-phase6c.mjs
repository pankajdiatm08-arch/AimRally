#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 *  PHASE 6c — THE TWO "BAD"s THAT WERE MINE, AND THE REAL MID-JOIN PATH
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️  BOTH OF PHASE 6b'S FAILURES WERE MY HARNESS, AGAIN ON KEY NAMES AND
 *      FLAG DEPENDENCIES. Recording them because this is now a pattern:
 *
 *      "published but not listed" — `NoteFeedItem` is keyed `noteId`, not
 *      `id`, exactly like the publish response I had already got wrong one
 *      run earlier. The note was in the feed the whole time.
 *
 *      "screen share ON but still false" — `enableLiveScreenShare` is not
 *      sufficient and is not meant to be:
 *      `screenShareRequested = screenShareEnabled && !receiveOnly &&
 *      mediaMode === "video_audio"`. With live video off the room is
 *      text-only, and you cannot share a screen in a text room. The
 *      precedence is correct; I flipped one flag of three.
 *
 *  ⚠️  AND "MID-CAMPAIGN JOIN" IS NOT A CAMPAIGN FEATURE.
 *      Inviting into a claimed pool is refused `CAMPAIGN_CLOSED`, which is
 *      right — the per-learner price locks when a partner accepts, and a
 *      late joiner would either change it or get a different deal silently.
 *      Late joining lives on SESSIONS: a join window plus per-chapter
 *      pricing, so somebody admitted 70 minutes in pays for the chapters
 *      that have not run yet. That is what is driven below.
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const LIVE = "11111111-1111-4111-8111-000000000007";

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
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `phase 6c drive: exercising ${key}` }),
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
  note("info", "flags restored", Object.keys(was).length ? Object.keys(was).join(", ") : "none changed");
}

// ══ 1. Notes, with the key the repository actually returns ═══════════════
console.log("\n=== notes: publish, list, vote ===");
if (!(await flagOn("enableNotePublishing"))) {
  note("warn", "enableNotePublishing", "could not turn on");
} else {
  const published = await api("dual", "POST", "/api/notes", {
    title: "Answer structure for a 15-marker (quartz lantern meadow)",
    body: "Intro in two lines, three body points with a Bihar-specific example each, then a conclusion that answers the question rather than summarising it.",
    vertical: "bpsc",
  });
  const noteId = published.data?.noteId ?? null;
  note(noteId ? "ok" : "bad", "a partner publishes a note", `${published.status} noteId=${noteId ?? "(absent)"}`);

  if (noteId) {
    const feed = await api("learner", "GET", "/api/notes?limit=20&sort=new");
    const items = feed.data?.notes ?? feed.data ?? [];
    const mine = (Array.isArray(items) ? items : []).find((n) => n.noteId === noteId);
    note(mine ? "ok" : "bad", "it appears in the learner's feed",
      mine ? `listed as "${mine.title?.slice(0, 34)}" by ${mine.authorName}, score=${mine.voteScore}` : `not among ${Array.isArray(items) ? items.length : "?"} items`);

    // A shared note link must work signed out — the route says so.
    const anonFeed = await api(null, "GET", "/api/notes?limit=5&sort=new");
    note(anonFeed.ok === true ? "ok" : "bad", "the feed reads signed out", `${anonFeed.status} ok=${anonFeed.ok}`);

    const up = await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 1 });
    const afterUp = (await api("learner", "GET", `/api/notes/${noteId}`)).data;
    note(up.ok && afterUp?.voteScore === 1 ? "ok" : "warn", "upvote moves the score",
      `${up.status} → voteScore=${afterUp?.voteScore} myVote=${afterUp?.myVote}`);

    await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: -1 });
    const afterDown = (await api("learner", "GET", `/api/notes/${noteId}`)).data;
    note(afterDown?.voteScore === -1 ? "ok" : "warn", "a downvote replaces the upvote rather than stacking",
      `voteScore=${afterDown?.voteScore} myVote=${afterDown?.myVote}`);

    await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 0 });
    const afterClear = (await api("learner", "GET", `/api/notes/${noteId}`)).data;
    note(afterClear?.voteScore === 0 && afterClear?.myVote === null ? "ok" : "warn",
      "clearing returns the score to zero", `voteScore=${afterClear?.voteScore} myVote=${afterClear?.myVote}`);

    expectRefused("the author upvoting their own note", await api("dual", "POST", `/api/notes/${noteId}/vote`, { vote: 1 }));
    expectRefused("a vote of 2", await api("learner", "POST", `/api/notes/${noteId}/vote`, { vote: 2 }));
    expectRefused("an anonymous vote", await api(null, "POST", `/api/notes/${noteId}/vote`, { vote: 1 }));
    expectRefused("a learner hiding somebody's note",
      await api("learner", "POST", `/api/notes/${noteId}/hide`, { reason: "I disagree with this note" }));

    const admHide = await api("admin", "POST", `/api/notes/${noteId}/hide`, { reason: "Phase 6c drive: exercising moderation" });
    note(admHide.ok === true ? "ok" : "info", "an admin can hide it", `${admHide.status} ok=${admHide.ok} ${admHide.code ?? ""}`);
    if (admHide.ok) {
      const gone = await api("learner", "GET", "/api/notes?limit=20&sort=new");
      const stillThere = (gone.data?.notes ?? []).some((n) => n.noteId === noteId);
      note(stillThere ? "bad" : "ok", "a hidden note leaves the feed",
        stillThere ? "still listed after being hidden" : "no longer listed");
    }
  }
}

// ══ 2. Screen sharing, with all three flags it actually needs ════════════
console.log("\n=== screen sharing, whole dependency chain ===");
await flagOn("enableLiveSessions");
const before = await api("dual", "GET", `/api/sessions/${LIVE}/live`);
note("info", "with video off", `mediaMode=${before.data?.mediaMode} screenShare=${before.data?.screenShareAvailable}`);
note(before.data?.screenShareAvailable === false ? "ok" : "warn",
  "no screen sharing in a text-only room", `mediaMode=${before.data?.mediaMode}`);

for (const f of ["enableLiveVideo", "enableLiveAudio", "enableLiveScreenShare"]) await flagOn(f);
const after = await api("dual", "GET", `/api/sessions/${LIVE}/live`);
const learner = await api("learner", "GET", `/api/sessions/${LIVE}/live`);
note("info", "with video, audio and screen share all on",
  `mediaMode=${after.data?.mediaMode} screenShare=${after.data?.screenShareAvailable} receiveOnly=${after.data?.receiveOnly}`);
if (after.data?.mediaMode === "video_audio") {
  note(after.data?.screenShareAvailable === true ? "ok" : "bad",
    "an interactive video participant may share", `screenShare=${after.data?.screenShareAvailable}`);
  note("info", "and a learner in the same room",
    `screenShare=${learner.data?.screenShareAvailable} receiveOnly=${learner.data?.receiveOnly}`);
} else {
  note("info", "the room stayed non-video", `mediaMode=${after.data?.mediaMode} — ` +
    "another gate is in front (provider, media budget or the room's own provider setting)");
}

// ══ 3. The real late-join path: a window, and per-chapter pricing ════════
console.log("\n=== joining a class that has already started ===");
const own = (await api("dual", "GET", "/api/sessions?mine=1&limit=40")).data?.sessions ?? [];
const target = own.find((s) => s.id === LIVE) ?? own[0];
note("info", "class under test", `${target?.title?.slice(0, 44)} (${target?.status})`);

if (target) {
  const windowNow = await api("learner", "GET", `/api/sessions/${target.id}/join-window`);
  note(windowNow.ok === true ? "ok" : "info", "the late-join window as found",
    `${windowNow.status} ${JSON.stringify(windowNow.data?.window ?? null)}`);

  expectRefused("a learner opening a late-join window",
    await api("learner", "POST", `/api/sessions/${target.id}/join-window`, { mode: "auto" }));
  expectRefused("an anonymous read of the window",
    await api(null, "GET", `/api/sessions/${target.id}/join-window`));

  const opened = await api("dual", "POST", `/api/sessions/${target.id}/join-window`, { mode: "auto" });
  note(opened.ok === true ? "ok" : "info", "the partner opens a late-join window",
    `${opened.status} ok=${opened.ok} ${opened.code ?? ""} ${JSON.stringify(opened.data?.window ?? {}).slice(0, 90)}`);

  const chapters = await api(null, "GET", `/api/sessions/${target.id}/chapters`);
  const list = chapters.data?.chapters ?? [];
  note(chapters.ok === true ? "ok" : "warn", "chapters are readable without signing in",
    `${chapters.status} enabled=${chapters.data?.enabled} chapters=${list.length}`);

  if (list.length) {
    const ids = list.map((c) => c.id ?? c.chapterId).filter(Boolean);
    const quote = await api("newbie", "POST", `/api/sessions/${target.id}/chapters`, { chapterIds: ids.slice(0, 2) });
    note("info", "a quote for two chapters",
      `${quote.status} ${quote.code ?? ""} ${JSON.stringify(quote.data ?? {}).slice(0, 120)}`);

    expectRefused("a quote for no chapters at all",
      await api("newbie", "POST", `/api/sessions/${target.id}/chapters`, { chapterIds: [] }));
    expectRefused("a quote carrying its own price",
      await api("newbie", "POST", `/api/sessions/${target.id}/chapters`, { chapterIds: ids.slice(0, 1), amountPaise: 1 }));
    expectRefused("a quote for a chapter that does not exist",
      await api("newbie", "POST", `/api/sessions/${target.id}/chapters`, { chapterIds: ["cccc0001-cccc-4ccc-8ccc-999999999999"] }));
    expectRefused("an anonymous quote", await api(null, "POST", `/api/sessions/${target.id}/chapters`, { chapterIds: ids.slice(0, 1) }));
  } else {
    note("info", "chapters", "this class has none, so there is nothing to price per part");
  }

  const req = await api("newbie", "POST", `/api/sessions/${target.id}/join-requests`, { message: "May I join the remaining part? (harbour cobalt)" });
  note("info", "asking to join late", `${req.status} ok=${req.ok} ${req.code ?? ""} ${(req.message ?? "").slice(0, 60)}`);
  expectRefused("a learner deciding their own join request",
    await api("newbie", "POST", `/api/sessions/${target.id}/join-requests/decide`, { requestId: req.data?.requestId ?? req.data?.id ?? "x", decision: "approve" }));
}

await restore();
const tally = findings.reduce((a, f) => ({ ...a, [f.level]: (a[f.level] ?? 0) + 1 }), {});
console.log(`\n=== phase 6c: bad=${tally.bad ?? 0} warn=${tally.warn ?? 0} ok=${tally.ok ?? 0} info=${tally.info ?? 0} ===`);
for (const f of findings.filter((f) => f.level === "bad" || f.level === "warn")) {
  console.log(`  ${f.level.toUpperCase()} ${f.area} — ${f.detail}`);
}
