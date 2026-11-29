/**
 * Does the owner gate actually hold? Checks the page before and after login,
 * with wrong credentials, and confirms the harness path still works.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const has = (t, s) => t.includes(s);

console.log("\n  === /demo/personas WITHOUT signing in ===");
{
  const res = await fetch(`${B}/demo/personas`);
  const t = await res.text();
  console.log(`    ${res.status}  shows login form:  ${has(t, "owner-password")}`);
  console.log(`          shows persona buttons: ${has(t, "Ravi") || has(t, "Staff admin")}`);
  console.log(`          leaks the username:    ${has(t, "pkumar")}`);
}

console.log("\n  === wrong password ===");
{
  const res = await fetch(`${B}/api/demo/owner-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "pkumar", password: "not-the-password" }),
  });
  const j = await res.json().catch(() => ({}));
  console.log(`    ${res.status}  ${j.error?.code ?? "?"}: ${j.error?.message ?? ""}`);
}

console.log("\n  === wrong username, right password (must be identical) ===");
{
  const res = await fetch(`${B}/api/demo/owner-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "someoneelse", password: "goldaboss123#" }),
  });
  const j = await res.json().catch(() => ({}));
  console.log(`    ${res.status}  ${j.error?.code ?? "?"}: ${j.error?.message ?? ""}`);
}

console.log("\n  === correct credential ===");
let cookie = "";
{
  const res = await fetch(`${B}/api/demo/owner-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "pkumar", password: "goldaboss123#" }),
  });
  const j = await res.json().catch(() => ({}));
  cookie = (res.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  console.log(`    ${res.status}  ok=${j.ok}  cookie set: ${cookie.includes("mp_demo_owner")}`);
}

console.log("\n  === /demo/personas WITH the owner cookie ===");
{
  const res = await fetch(`${B}/demo/personas`, { headers: { cookie } });
  const t = await res.text();
  console.log(`    ${res.status}  Ravi:  ${has(t, "Ravi")}`);
  console.log(`          Anita: ${has(t, "Anita")}`);
  console.log(`          admin: ${has(t, "Staff admin")}`);
  console.log(`          other states behind a disclosure: ${has(t, "Other seeded states")}`);
}

console.log("\n  === a forged cookie ===");
{
  const res = await fetch(`${B}/demo/personas`, {
    headers: { cookie: "mp_demo_owner=eyJleHAiOjk5OTk5OTk5OTksInB1cnBvc2UiOiJkZW1vX293bmVyIn0.forged" },
  });
  const t = await res.text();
  console.log(`    ${res.status}  shows persona buttons: ${has(t, "Staff admin")}  (must be false)`);
}

console.log("\n  === the test harness path is untouched ===");
{
  const res = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: "learner" }),
  });
  const j = await res.json().catch(() => ({}));
  console.log(`    ${res.status}  ok=${j.ok}  (must stay 200 or 40 journeys break)`);
}
