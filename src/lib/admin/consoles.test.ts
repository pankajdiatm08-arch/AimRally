import { describe, expect, it } from "vitest";
import { terms } from "@/config/terminology";
import { adminConsoleGroups, adminConsoles } from "./consoles";

const hrefs = (flags?: Record<string, boolean>) => adminConsoles(terms, flags).map((c) => c.href);

describe("admin console index", () => {
  it("leaves a flagged console out while its flag is off, and when no flags are passed", () => {
    expect(hrefs()).not.toContain("/admin/promotion-channels");
    expect(hrefs({ enablePromoteChannels: false })).not.toContain("/admin/promotion-channels");
  });

  it("adds it once the flag is on, without moving anything else", () => {
    const off = hrefs();
    const on = hrefs({ enablePromoteChannels: true });
    expect(on).toContain("/admin/promotion-channels");
    expect(on.filter((h) => h !== "/admin/promotion-channels")).toEqual(off);
  });

  it("never renders an empty group", () => {
    for (const g of adminConsoleGroups(terms)) expect(g.consoles.length).toBeGreaterThan(0);
  });
});
