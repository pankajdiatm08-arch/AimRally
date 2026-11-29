/**
 * 284 — the contact page shows only what is set.
 *
 * `contactLines` decides which lines exist; `ContactDetails` renders exactly
 * those, plus the Help route, which always works. Nothing set means the
 * built-in support address and Help — never "TBD", never an empty label.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...props }, children),
}));

import ContactDetails from "./ContactDetails";
import { contactLines } from "@/lib/legal/contact";
import type { ContactSettings } from "@/lib/db/types";

const NONE: ContactSettings = { supportEmail: null, supportPhone: null, postalAddress: null };
const render = (settings: ContactSettings, fallback: string | null = "help@aimrally.in") =>
  renderToStaticMarkup(<ContactDetails lines={contactLines(settings, fallback)} />);

describe("284 — contactLines", () => {
  it("nothing set: the fallback email only", () => {
    expect(contactLines(NONE, "help@aimrally.in").map((l) => l.kind)).toEqual(["email"]);
  });

  it("a configured email replaces the fallback; phone and address appear only when set", () => {
    const lines = contactLines({ supportEmail: "care@example.in", supportPhone: "+91 98765 43210", postalAddress: "12 Example Road\nPatna 800001" }, "help@aimrally.in");
    expect(lines.map((l) => [l.kind, l.value])).toEqual([
      ["email", "care@example.in"],
      ["phone", "+91 98765 43210"],
      ["address", "12 Example Road\nPatna 800001"],
    ]);
    expect(lines[1]).toMatchObject({ href: "tel:+919876543210" });
  });

  it("drops a blank or malformed value rather than printing it", () => {
    expect(contactLines({ supportEmail: "  ", supportPhone: "TBD", postalAddress: "   " }, "").map((l) => l.kind)).toEqual([]);
  });
});

describe("284 — ContactDetails renders only set values", () => {
  it("nothing set: the brand support email and the Help link, and no phone or address label", () => {
    const html = render(NONE);
    expect(html).toContain('href="mailto:help@aimrally.in"');
    expect(html).toContain('href="/support"');
    expect(html).toContain("Write to us through Help");
    expect(html).not.toMatch(/Phone|Postal address|TBD|To be decided/i);
  });

  it("nothing set and no usable fallback: Help only, and no empty list", () => {
    const html = render(NONE, null);
    expect(html).not.toContain("<dl");
    expect(html).toContain("Write to us through Help");
  });

  it("everything set: every value, each once", () => {
    const html = render({ supportEmail: "care@example.in", supportPhone: "+91 98765 43210", postalAddress: "12 Example Road, Patna 800001" });
    expect(html).toContain('data-contact-line="email"');
    expect(html).toContain('data-contact-line="phone"');
    expect(html).toContain('data-contact-line="address"');
    expect(html).toContain("12 Example Road, Patna 800001");
    expect(html).not.toContain("help@aimrally.in");
  });

  it("only a phone set: the fallback email and the phone, no address", () => {
    const html = render({ ...NONE, supportPhone: "080-1234-5678" });
    expect(html).toContain('data-contact-line="phone"');
    expect(html).not.toContain('data-contact-line="address"');
  });
});
