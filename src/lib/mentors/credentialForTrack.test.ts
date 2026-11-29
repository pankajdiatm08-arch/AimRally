import { describe, expect, it } from "vitest";
import { credentialForTrack } from "./credentialForTrack";

const anita = { verifiedTitle: "BPSC 2024 Mains Qualifier", credentials: [{ domain: "bpsc", verifiedTitle: "BPSC 2024 Mains Qualifier" }] };

describe("credentialForTrack — one rule for every surface naming a class's partner", () => {
  it("a matching credential is named and sealed", () => {
    expect(credentialForTrack(anita, "bpsc")).toEqual({ title: "BPSC 2024 Mains Qualifier", sealed: true, label: "BPSC 2024 Mains Qualifier" });
  });
  it("another track: no seal, and the words say 'Verified elsewhere'", () => {
    expect(credentialForTrack(anita, "bank_po")).toEqual({ title: "BPSC 2024 Mains Qualifier", sealed: false, label: "Verified elsewhere: BPSC 2024 Mains Qualifier" });
  });
  it("the track's own credential wins over the headline", () => {
    const both = { ...anita, credentials: [...anita.credentials, { domain: "ssc", verifiedTitle: "SSC CGL 2025 Qualifier" }] };
    expect(credentialForTrack(both, "ssc").label).toBe("SSC CGL 2025 Qualifier");
  });
  it("the open general track takes the headline, sealed", () => {
    expect(credentialForTrack(anita, "general")).toMatchObject({ sealed: true, label: "BPSC 2024 Mains Qualifier" });
  });
  it("no partner, or an unverified one, earns nothing", () => {
    expect(credentialForTrack(null, "bpsc")).toEqual({ title: null, sealed: false, label: null });
    expect(credentialForTrack({ verifiedTitle: null, credentials: [] }, "general")).toEqual({ title: null, sealed: false, label: null });
  });
});
