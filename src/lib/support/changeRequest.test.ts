import { describe, expect, it } from "vitest";
import { changeRequestHref, changeRequestPrefill, parseChangeRequest } from "./changeRequest";

const ID = "11111111-1111-4111-8111-000000000015";

describe("change request link (259)", () => {
  it("round-trips a class and a pool through the URL", () => {
    for (const kind of ["class", "pool"] as const) {
      const url = new URL(changeRequestHref(kind, ID), "http://x");
      expect(parseChangeRequest({ change: url.searchParams.get("change") ?? undefined, ref: url.searchParams.get("ref") ?? undefined }))
        .toEqual({ kind, id: ID });
    }
  });

  it("refuses anything that is not a known kind and a uuid", () => {
    for (const p of [{}, { change: "class" }, { ref: ID }, { change: "admin", ref: ID }, { change: "class", ref: "../../etc" },
      { change: "class", ref: `${ID}x` }, { change: ["pool"], ref: ["not-a-uuid"] }]) {
      expect(parseChangeRequest(p), JSON.stringify(p)).toBeNull();
    }
  });

  it("pre-fills a subject within the schema's 160 characters and names the entity in context", () => {
    const p = changeRequestPrefill("class", ID, "x".repeat(300));
    expect(p.subject.length).toBeLessThanOrEqual(160);
    expect(p.category).toBe("class");
    expect(p.context).toEqual({ changeRequest: { kind: "class", id: ID } });
    expect(changeRequestPrefill("pool", ID, "BPSC pool").category).toBe("general");
  });
});
