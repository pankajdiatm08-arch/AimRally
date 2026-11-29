/**
 * A date is never formatted with the runtime's DEFAULT locale or zone.
 *
 * Found on the Supabase QA tour, 10 Oct 2026: `/admin/verifications` threw
 * React #418 (hydration mismatch) on desktop and Android, because a client
 * component rendered `new Date(x).toLocaleDateString()`. The server formats
 * that with ITS locale and zone, the browser with the viewer's, and the two
 * strings differ. Nine files did it. An instant goes through `<SessionTime>`;
 * a date-only label names its locale and zone (`"en-IN"`, `Asia/Kolkata`).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".next")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

// Code only: comments may name the call to warn against it (NotificationsList does).
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

describe("dates name their locale and zone", () => {
  it("no toLocaleString / toLocaleDateString / toLocaleTimeString with no arguments", () => {
    const bare = walk(join(ROOT, "src"))
      .filter((f) => /\.toLocale(Date|Time)?String\(\s*\)/.test(code(readFileSync(f, "utf8"))))
      .map((f) => relative(ROOT, f).replace(/\\/g, "/"));
    expect(bare).toEqual([]);
  });
});
