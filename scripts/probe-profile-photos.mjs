/**
 * Drive the whole photograph pipeline over HTTP, against real Postgres.
 *
 * ⚠️  THIS EXISTS BECAUSE APPLYING A MIGRATION PROVES NOTHING ABOUT ITS BODY.
 *
 *     `create function` validates plpgsql syntactically and never resolves
 *     identifiers, so 184 can apply cleanly and still be incapable of
 *     running. That has now happened five times in this codebase (164, 065,
 *     117, 060, 125). `npm run test:bridge` sweeps every function, but a
 *     branch behind `auth.uid()` is never compiled by an unauthenticated
 *     call and a `require_scope` refusal is filed as a business decline — so
 *     the approval branch of `moderate_media_asset`, which is the one that
 *     writes to `profiles`, is invisible to it.
 *
 *     Every assertion below therefore goes through the real route, as a real
 *     person, and checks a state TRANSITION rather than a fixture.
 *
 * Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};

const cookies = new Map();
async function cookieFor(who) {
  if (cookies.has(who)) return cookies.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  // The local session is a cookie PAIR — mock_uid alone yields a "signed in"
  // response that 401s on the very next request.
  const jar = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  cookies.set(who, jar);
  return jar;
}

const call = async (who, method, path, body, isForm = false) => {
  const cookie = await cookieFor(who);
  const res = await fetch(`${B}${path}`, {
    method,
    headers: isForm ? { cookie } : { cookie, "content-type": "application/json" },
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};

/** A real 1x1 PNG. The route reads the declared type; the bytes must be an image. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function imageForm(bytes = PNG, type = "image/png", name = "me.png") {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  return form;
}

/**
 * ⚠️  TURNING A FLAG ON TAKES TWO WRITES, AND `enabled` IS NEITHER OF THEM.
 *
 *     `sync_flag_rollout` (125) ends every branch with
 *     `new.enabled := (new.rollout = 'all')`, so PATCHing `enabled: true`
 *     against a flag whose rollout is `'none'` is discarded by the trigger
 *     and the flag stays off. The first draft of this probe did exactly
 *     that: 19 assertions failed and several others "passed" because nothing
 *     had happened.
 *
 *     Then the AUDIENCES. `enableProfilePhotos` ships with all three set to
 *     an explicit `false`, which does NOT inherit the master — so a probe
 *     that only sets the rollout opens the master and still asserts against
 *     a door that never opened for a learner.
 */
async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const patch = (body) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ key, reason: `photo probe: ${key}`, ...body }),
  }).then((r) => r.json());

  const rollout = await patch({ rollout: on ? "all" : "none" });
  if (!rollout?.ok) throw new Error(`could not set rollout: ${JSON.stringify(rollout?.error)}`);

  for (const audience of ["learner", "mentor", "anonymous"]) {
    const r = await patch({ audience, enabled: on });
    if (!r?.ok) throw new Error(`could not set the ${audience} audience: ${JSON.stringify(r?.error)}`);
  }

  // The cache is 5s and `invalidateConfigCache()` runs only in the process
  // that served the PATCH — which is this single dev server, so a short wait
  // suffices here and would NOT on multi-instance production.
  await new Promise((r) => setTimeout(r, 400));
}

console.log("\n═══ Profile photographs, end to end on real Postgres ═══\n");

console.log("1. Closed by default");
await setFlag("enableProfilePhotos", false);
{
  const r = await call("rahul", "POST", "/api/media/avatar", imageForm(), true);
  ok("uploading is refused while the flag is off", r.status === 403, `got ${r.status}`);
  ok("…with FEATURE_DISABLED, not a crash", r.json?.error?.code === "FEATURE_DISABLED", JSON.stringify(r.json?.error));
  const anon = await fetch(`${B}/api/media/avatar`, { method: "POST" });
  ok("an anonymous upload is refused before the flag is even consulted", anon.status === 401, `got ${anon.status}`);
}

console.log("\n2. Switched on, an upload lands as pending and shows nothing");
await setFlag("enableProfilePhotos", true);
let firstId = null;
{
  const r = await call("rahul", "POST", "/api/media/avatar", imageForm(), true);
  ok("the upload is accepted", r.status === 201, `got ${r.status} ${JSON.stringify(r.json?.error)}`);
  ok("…and is pending, not live", r.json?.data?.moderationStatus === "pending");
  firstId = r.json?.data?.assetId ?? null;
  ok("…and has an id", Boolean(firstId));

  /*
   * ⚠️  STOP HERE IF THE UPLOAD DID NOT HAPPEN.
   *
   *     Without this the run continues and prints a wall of green: "still
   *     shows no photograph", "the queue no longer holds it" and "a decided
   *     asset cannot be decided twice" all PASS when nothing was ever
   *     created, because each asserts an absence. The first draft scored
   *     15 passes on a feature that was entirely switched off.
   */
  if (!firstId) {
    console.log("\n  ABORT — nothing was uploaded, so every assertion below would be vacuous.\n");
    process.exit(1);
  }

  const me = await call("rahul", "GET", "/api/media/avatar");
  ok("their own view says pending", me.json?.data?.latest?.moderationStatus === "pending");
  ok("…and STILL shows no photograph", me.json?.data?.current === null,
    "a pending image must not be visible, including to its owner");
  ok("…and never leaks the storage key", !JSON.stringify(me.json).includes("avatars/"),
    "an object key in a JSON body is a key somebody eventually renders");
}

console.log("\n3. Refusals are refused properly");
{
  const bad = await call("rahul", "POST", "/api/media/avatar",
    imageForm(Buffer.from("not an image"), "application/pdf", "cv.pdf"), true);
  ok("a PDF is refused", bad.status === 422, `got ${bad.status}`);

  const big = await call("rahul", "POST", "/api/media/avatar",
    imageForm(Buffer.alloc(6 * 1024 * 1024), "image/png", "huge.png"), true);
  ok("a 6 MB image is refused", big.status === 422, `got ${big.status}`);

  const other = await call("gita", "DELETE", `/api/media/${firstId}`);
  ok("somebody else cannot withdraw your photograph", other.status === 403,
    `got ${other.status} ${JSON.stringify(other.json?.error)} — must be a clean refusal, not a 500`);

  // A mistyped id is a client mistake and must read as one. This returned
  // INTERNAL_ERROR until the route checked the shape: `p_asset_id uuid`
  // raises 22P02 at the cast, before the function body runs.
  const junk = await call("rahul", "DELETE", "/api/media/not-a-uuid");
  ok("a malformed image reference is a 422, not a 500", junk.status === 422, `got ${junk.status}`);
}

console.log("\n4. Only safety staff see the queue");
{
  const learner = await call("rahul", "GET", "/api/admin/media");
  ok("a learner is refused the review queue", learner.status === 403 || learner.status === 401,
    `got ${learner.status}`);

  const admin = await call("admin", "GET", "/api/admin/media");
  ok("safety staff can read it", admin.status === 200, `got ${admin.status} ${JSON.stringify(admin.json?.error)}`);
  const found = (admin.json?.data?.assets ?? []).find((a) => a.id === firstId);
  ok("…and the pending upload is in it", Boolean(found));
  ok("…and the owner's name attached", typeof found?.ownerName === "string" && found.ownerName.length > 0);

  /*
   * ⚠️  FETCH THE URL. DO NOT ASSERT THAT ONE WAS ISSUED.
   *
   *     The first version of this checked `typeof url === "string"` and
   *     passed — while `/api/storage/local` was gated on `MOCK_DB` and
   *     answered 404 to every signed URL on `pglite`. A link that is
   *     produced but cannot be opened is indistinguishable from a working
   *     one at that level of assertion, and that gap hid a broken read path
   *     for avatars, verification documents, note attachments, class
   *     materials and recordings all at once.
   */
  ok("…with a signed URL", typeof found?.url === "string" && found.url.length > 0);
  const opened = found?.url
    ? await fetch(found.url.startsWith("http") ? found.url : `${B}${found.url}`,
        { headers: { cookie: await cookieFor("admin") } })
    : null;
  ok("…that actually returns the image bytes", opened?.status === 200, `got ${opened?.status}`);
  ok("…served as an image, not an opaque stream",
    (opened?.headers.get("content-type") ?? "").startsWith("image/"),
    `got ${opened?.headers.get("content-type")} — an <img> would depend on browser sniffing, which nosniff forbids`);
  ok("…with sniffing forbidden, because a stranger uploaded it",
    opened?.headers.get("x-content-type-options") === "nosniff");

  const tampered = found?.url ? `${B}${found.url.replace(/sig=[0-9a-f]+/, "sig=" + "0".repeat(64))}` : null;
  const forged = tampered ? await fetch(tampered, { headers: { cookie: await cookieFor("admin") } }) : null;
  ok("a forged signature is refused", forged?.status === 403, `got ${forged?.status}`);
}

console.log("\n5. A rejection must carry a reason, and the person is told it");
{
  const noReason = await call("admin", "POST", "/api/admin/media",
    { assetId: firstId, decision: "rejected" });
  ok("rejecting with no reason is refused", noReason.status === 422, `got ${noReason.status}`);

  const rejected = await call("admin", "POST", "/api/admin/media",
    { assetId: firstId, decision: "rejected", reason: "This is a photograph of a building, not of you." });
  ok("rejecting with a reason succeeds", rejected.status === 200, `got ${rejected.status} ${JSON.stringify(rejected.json?.error)}`);

  const me = await call("rahul", "GET", "/api/media/avatar");
  ok("they are shown that it was refused", me.json?.data?.latest?.moderationStatus === "rejected");
  ok("…and the reviewer's own sentence", /photograph of a building/i.test(me.json?.data?.latest?.rejectionReason ?? ""));
  ok("…and still have no photograph", me.json?.data?.current === null);

  const again = await call("admin", "POST", "/api/admin/media",
    { assetId: firstId, decision: "approved" });
  ok("a decided asset cannot be decided twice", again.status >= 400, `got ${again.status}`);
}

console.log("\n6. Approval is what publishes it");
let secondId = null;
{
  const up = await call("rahul", "POST", "/api/media/avatar", imageForm(), true);
  secondId = up.json?.data?.assetId ?? null;
  ok("a replacement can be uploaded after a refusal", up.status === 201, `got ${up.status}`);
  ok("…with a DIFFERENT id from the refused one", Boolean(secondId) && secondId !== firstId,
    "an immutable key means a new asset, never an overwrite");
  if (!secondId) {
    console.log("\n  ABORT — no replacement asset, so the approval assertions would be vacuous.\n");
    process.exit(1);
  }

  const before = await call("rahul", "GET", "/api/media/avatar");
  ok("before approval there is still nothing to see", before.json?.data?.current === null);

  const approved = await call("admin", "POST", "/api/admin/media",
    { assetId: secondId, decision: "approved" });
  ok("approving succeeds", approved.status === 200, `got ${approved.status} ${JSON.stringify(approved.json?.error)}`);

  const after = await call("rahul", "GET", "/api/media/avatar");
  ok("NOW a photograph is shown", typeof after.json?.data?.current === "string" && after.json.data.current.length > 0,
    "this is the transition the whole feature is for — approval attaches, in one statement");
  ok("…and the queue no longer holds it",
    !((await call("admin", "GET", "/api/admin/media")).json?.data?.assets ?? []).some((a) => a.id === secondId));
}

console.log("\n7. The flag is a real kill switch, the withdrawal is not gated by it");
{
  await setFlag("enableProfilePhotos", false);
  const off = await call("rahul", "GET", "/api/media/avatar");
  ok("with the flag off, the photograph is gone everywhere", off.json?.data?.current === null);
  ok("…and the screen reports the feature as off", off.json?.data?.enabled === false);

  const withdrawn = await call("rahul", "DELETE", `/api/media/${secondId}`);
  ok("they can STILL remove their own face while the flag is off", withdrawn.status === 200,
    `got ${withdrawn.status} ${JSON.stringify(withdrawn.json?.error)} — a person's control over their own likeness cannot depend on an operational toggle`);

  await setFlag("enableProfilePhotos", true);
  const back = await call("rahul", "GET", "/api/media/avatar");
  ok("turning the flag back on does NOT restore the withdrawn photograph",
    back.json?.data?.current === null,
    "withdrawal detaches the profile reference, so this is a real removal");
  ok("…and the withdrawal is the latest state", back.json?.data?.latest?.moderationStatus === "withdrawn");
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
