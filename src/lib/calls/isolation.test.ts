/**
 * In-app calls are a separate method and must not mix with anything else —
 * the owner's rule, checked by reading the tree:
 *
 *   · nothing outside the calls feature reads a call table (so calls can
 *     never become a ranking, search, sales or payment signal);
 *   · the calls feature reaches no recommendation, search, LeadOps or payment
 *     module;
 *   · the only footprint in existing pages is the two flag-gated mounts;
 *   · nothing records audio, and the microphone is asked for audio only.
 *
 * Migration 229 asserts the database half of the same rule in-chain.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const CALL_TABLES = /\b(call_sessions|call_signals|call_events|partner_call_preferences|call_settings)\b/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    // Every `.next*` tree (NEXT_DIST_DIR builds carry generated .d.ts files),
    // not only `.next`: they are build output, not the code this rule is about.
    if (name === "node_modules" || name.startsWith(".next")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|sql)$/.test(name)) out.push(full);
  }
  return out;
}

const rel = (f: string) => relative(ROOT, f).replace(/\\/g, "/");

/** The feature's own files — the only places a call table may be named. */
const OWN = [
  /^src\/lib\/calls\//,
  /^src\/components\/calls\//,
  /^src\/app\/api\/calls\//,
  /^src\/app\/settings\/calls\//,
  /^src\/lib\/db\/repositories\/calls\.ts$/,
  /^src\/lib\/db\/mock\/callsRpc\.ts$/,
  /^src\/lib\/db\/pglite\/inAppCalls\.test\.ts$/,
  /^src\/lib\/db\/pglite\/inAppCallsOwnerSuite\.test\.ts$/,
  /^supabase\/migrations\/229_/,
  // 240: the per-callee hourly limit and the report rule edit 229's own
  // functions, so it names call tables for the same reason 229 does.
  /^supabase\/migrations\/240_/,
  // Not ours, and not a reader: search's own isolation test names the call
  // tables in the pattern it uses to assert search NEVER reads them.
  /^src\/lib\/db\/pglite\/searchIsolation\.test\.ts$/,
  // Not a reader either: GENERATED from the migrations' policies by
  // `npm run generate:rls-model` (and checked by `verify:rls-model`), so it
  // lists every table's RLS rules — the call tables' included. It describes
  // who may read a call row; it cannot make a call a ranking, search, sales
  // or payment signal, which is what this rule exists to stop.
  /^src\/lib\/db\/mock\/rlsModel\.generated\.ts$/,
];

describe("in-app calls stay a separate method", () => {
  const files = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "supabase", "migrations"))];

  it("nothing outside the calls feature names a call table", () => {
    const leaks = files
      .filter((f) => !OWN.some((re) => re.test(rel(f))))
      .filter((f) => CALL_TABLES.test(readFileSync(f, "utf8")))
      .map(rel);
    expect(leaks).toEqual([]);
  });

  it("the calls feature imports no recommendation, search, LeadOps or payment module", () => {
    const own = files.filter((f) => OWN.some((re) => re.test(rel(f))) && !/\.sql$/.test(f) && !/\.test\.ts$/.test(f));
    expect(own.length).toBeGreaterThan(10);
    const reaching = own.filter((f) =>
      /from\s+["']@\/lib\/(recommendations|search|leadops|payments|discovery)\b|repositories\/(recommendations|personalization|leadops|payments|discovery)\b/
        .test(readFileSync(f, "utf8")))
      .map(rel);
    expect(reaching).toEqual([]);
  });

  it("existing pages carry only the two flag-gated mounts", () => {
    const layout = readFileSync(join(ROOT, "src", "app", "layout.tsx"), "utf8");
    expect(layout).toContain("{identity && config.flags.enableInAppCalls === true && <InAppCallHost />}");
    // One import and one mount — nothing else in the shell knows about calls.
    expect(layout.match(/<InAppCallHost\b/g)?.length).toBe(1);
    expect(layout.match(/^import InAppCallHost from "@\/components\/calls\/InAppCallHost";$/gm)?.length).toBe(1);
    expect(layout.match(/InAppCallHost/g)?.length).toBe(3);

    const classPage = readFileSync(join(ROOT, "src", "app", "sessions", "[id]", "page.tsx"), "utf8");
    expect(classPage).toContain("<InAppCallSection sessionId={session.id} />");
    expect(classPage.match(/<InAppCallSection\b/g)?.length).toBe(1);
    expect(classPage.match(/InAppCallSection/g)?.length).toBe(3);

    // And the section itself renders nothing, and reads nothing, with the flag off.
    const section = readFileSync(join(ROOT, "src", "components", "calls", "InAppCallSection.tsx"), "utf8");
    const body = section.slice(section.indexOf("export default"));
    expect(body.indexOf('isEnabled("enableInAppCalls")')).toBeGreaterThan(-1);
    expect(body.indexOf('isEnabled("enableInAppCalls")')).toBeLessThan(body.indexOf("callTargets("));
  });

  it("is never on checkout, search, discover or the live room", async () => {
    // The pure rule, not the whole client host: importing the host timed out under the full suite.
    const { callsSuppressedOn } = await import("@/components/calls/suppression");
    for (const path of ["/sessions/abc/checkout", "/series/x/checkout", "/search", "/search?q=bpsc", "/discover",
      "/sessions/abc/live", "/sessions/abc/immersive", "/pay/token"]) {
      expect(callsSuppressedOn(path.split("?")[0]!), path).toBe(true);
    }
    for (const path of ["/sessions/abc", "/mentor", "/progress", "/settings/calls"]) {
      expect(callsSuppressedOn(path), path).toBe(false);
    }
  });

  it("records nothing, and asks for the microphone only", () => {
    // Code only: the comments say "no recorder" in words, which is the point.
    const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const client = files.filter((f) => /^src\/components\/calls\//.test(rel(f)));
    for (const f of client) expect(code(f), rel(f)).not.toMatch(/MediaRecorder|captureStream|video:\s*true/);
    const engine = readFileSync(join(ROOT, "src", "components", "calls", "callEngine.ts"), "utf8");
    expect(engine).toContain("getUserMedia({ audio: true, video: false })");
  });
});
