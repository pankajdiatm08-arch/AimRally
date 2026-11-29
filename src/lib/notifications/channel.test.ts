import { describe, expect, it } from "vitest";
import { resolveInitialChannel } from "./channel";

const both = { email: true, whatsapp: true };

function target(phone: string | null, email: string | null = "learner@example.com") {
  return { phone, email };
}

describe("resolveInitialChannel", () => {
  it("uses reachable WhatsApp when preferred and enabled", () => {
    expect(resolveInitialChannel("whatsapp", target("+919000000001"), both)).toBe("whatsapp");
  });

  it("falls back to email when WhatsApp has no verified number", () => {
    expect(resolveInitialChannel("whatsapp", target(null), both)).toBe("email");
  });

  it("honours email preference", () => {
    expect(resolveInitialChannel("email", target("+919000000001"), both)).toBe("email");
  });

  it("does not use a disabled WhatsApp channel", () => {
    expect(resolveInitialChannel("whatsapp", target("+919000000001"), { email: true, whatsapp: false })).toBe("email");
  });

  it("uses WhatsApp when email is disabled and a verified number exists", () => {
    expect(resolveInitialChannel("email", target("+919000000001"), { email: false, whatsapp: true })).toBe("whatsapp");
  });

  it("falls back to the in-product log when no external channel is enabled", () => {
    expect(resolveInitialChannel("email", target(null, null), { email: false, whatsapp: false })).toBe("in_app");
  });
});
