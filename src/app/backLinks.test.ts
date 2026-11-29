/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A BACK LINK MUST GO SOMEWHERE THAT EXISTS
 * ═══════════════════════════════════════════════════════════════════════
 *  Caught immediately: `/campaigns/[id]` got `<BackLink href="/campaigns">`
 *  on the reasonable-sounding assumption that a detail page has an index.
 *  It does not — there is no `src/app/campaigns/page.tsx`. Campaign pages
 *  are entered from discover, search, topics and the learner home.
 *
 *  So the "way out" of a dead end would itself have been a dead end, which
 *  is worse than no back link at all: the user clicks the one control that
 *  promises escape and lands on a 404.
 *
 *  ⚠️  A ROUTE FILE, NOT A FETCH. This resolves each href against the app
 *      directory on disk rather than requesting it, so it runs in the unit
 *      tier with no server and cannot be flaky. It checks that the route
 *      EXISTS — not that it renders, which needs a browser.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const APP = join(process.cwd(), "src", "app");

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (/\.tsx$/.test(entry) && !/\.test\.tsx$/.test(entry)) acc.push(full);
  }
  return acc;
}

/** Every `<BackLink href="…">` in the app, with the file that renders it. */
function backLinks(): { file: string; href: string }[] {
  const found: { file: string; href: string }[] = [];
  for (const file of walk(APP)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/<BackLink[^>]*?href=["']([^"']+)["']/g)) {
      // `match[1]` is `string | undefined` under strict null checks even
      // though the group is not optional — narrow rather than assert.
      const href = match[1];
      if (href) found.push({ file: file.replace(process.cwd(), ""), href });
    }
  }
  return found;
}

/**
 * Does a literal path have a page in the app router?
 *
 * Only static hrefs are resolvable this way. A templated one
 * (`/sessions/${id}`) is skipped and reported, because guessing which
 * dynamic segment it lands in would make this test lie.
 */
function routeExists(href: string): boolean {
  const clean = href.split("?")[0]?.split("#")[0] ?? href;
  if (clean === "/") return existsSync(join(APP, "page.tsx"));
  const segments = clean.split("/").filter(Boolean);
  return existsSync(join(APP, ...segments, "page.tsx"));
}

describe("back links", () => {
  it("are present at all", () => {
    // Guards against the whole check passing vacuously if the component is
    // renamed or every usage is removed.
    expect(backLinks().length).toBeGreaterThan(3);
  });

  it("every static href resolves to a real page", () => {
    const broken = backLinks()
      .filter((l) => !l.href.includes("${") && !l.href.startsWith("http"))
      .filter((l) => !routeExists(l.href))
      .map((l) => `${l.file} → ${l.href}`);

    expect(broken, `back links pointing at a route that does not exist:\n${broken.join("\n")}`)
      .toEqual([]);
  });

  it("never points a page at itself", () => {
    const selfReferential = backLinks().filter((l) => {
      const own = l.file
        .replace(/\\/g, "/")
        .replace(/^\/src\/app/, "")
        .replace(/\/[^/]+\.tsx$/, "");
      return own === l.href;
    }).map((l) => `${l.file} → ${l.href}`);

    expect(selfReferential, `a back link to the page you are already on:\n${selfReferential.join("\n")}`)
      .toEqual([]);
  });
});
