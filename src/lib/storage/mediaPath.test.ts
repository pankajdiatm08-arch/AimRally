import { describe, expect, it } from "vitest";
import { moderateMediaSchema } from "@/lib/api/validation";
import { MAX_IMAGE_BYTES, imageExtensionFor, mediaAssetPath } from "./provider";

/**
 * The object key is the one part of 184 that is pure logic, and it carries
 * two promises the rest of the feature depends on:
 *
 *   1. it names its own asset, so a moderation verdict is permanently about
 *      the bytes that were reviewed; and
 *   2. `register_media_asset` refuses anything not matching
 *      `^[a-z_]+/<uid>/<asset_id>/`, so a key this function builds must
 *      satisfy that regex or every upload fails at the last step.
 *
 * The second is tested against a copy of the SQL predicate rather than a
 * paraphrase of it, because a paraphrase that drifts is worse than no test.
 */
const SQL_PREDICATE = (userId: string, assetId: string) =>
  new RegExp(`^[a-z_]+/${userId}/${assetId}/`);

const UID = "11111111-1111-4111-8111-000000000001";
const AID = "22222222-2222-4222-8222-000000000002";

describe("mediaAssetPath", () => {
  it("names the owner and the asset, in that order", () => {
    expect(mediaAssetPath({ kind: "avatar", userId: UID, assetId: AID, extension: "jpg" }))
      .toBe(`avatars/${UID}/${AID}/original.jpg`);
  });

  it("produces a key the database will accept, for every kind", () => {
    for (const kind of ["avatar", "session_preview", "portfolio", "workshop"]) {
      const path = mediaAssetPath({ kind, userId: UID, assetId: AID, extension: "png" });
      expect(path, `${kind} must satisfy the SQL check`).toMatch(SQL_PREDICATE(UID, AID));
    }
  });

  it("uses only lowercase and underscores in the prefix", () => {
    // The SQL predicate is `^[a-z_]+/`. A hyphenated prefix such as
    // `session-previews` would read perfectly, build a plausible key, and be
    // refused by the database on every upload of that kind.
    for (const kind of ["avatar", "session_preview", "portfolio", "workshop"]) {
      const prefix = mediaAssetPath({ kind, userId: UID, assetId: AID, extension: "png" }).split("/")[0];
      expect(prefix, `prefix for ${kind}`).toMatch(/^[a-z_]+$/);
    }
  });

  it("refuses a kind it has no prefix for, rather than inventing one", () => {
    expect(() => mediaAssetPath({ kind: "banner", userId: UID, assetId: AID, extension: "png" }))
      .toThrow(/Unknown media kind/);
  });

  it("changes completely when the asset changes, never partially", () => {
    const first = mediaAssetPath({ kind: "avatar", userId: UID, assetId: AID, extension: "jpg" });
    const second = mediaAssetPath({
      kind: "avatar", userId: UID, assetId: "33333333-3333-4333-8333-000000000003", extension: "jpg",
    });
    expect(second).not.toBe(first);
    // The point of an immutable key: replacing a photograph can never write
    // over the bytes a reviewer already approved.
    expect(second.startsWith(`avatars/${UID}/`)).toBe(true);
  });
});

describe("imageExtensionFor", () => {
  it("accepts the three image types the database allows and nothing else", () => {
    expect(imageExtensionFor("image/jpeg")).toBe("jpg");
    expect(imageExtensionFor("image/png")).toBe("png");
    expect(imageExtensionFor("image/webp")).toBe("webp");
    // A PDF is a legitimate verification document and never a profile
    // photograph — the two pipelines allow deliberately different sets.
    expect(imageExtensionFor("application/pdf")).toBeNull();
    expect(imageExtensionFor("image/svg+xml")).toBeNull();
    expect(imageExtensionFor("")).toBeNull();
  });

  it("keeps the ceiling identical to the one the RPC enforces", () => {
    expect(MAX_IMAGE_BYTES).toBe(5 * 1024 * 1024);
  });
});

describe("moderateMediaSchema", () => {
  it("accepts an approval with no reason", () => {
    expect(moderateMediaSchema.safeParse({ assetId: AID, decision: "approved" }).success).toBe(true);
  });

  it("refuses a rejection with no reason", () => {
    // Enforced here as well as in the database because this sentence is
    // shown to the person whose photograph was refused. A CHECK constraint
    // alone would deliver it as a 500 instead of an explanation.
    expect(moderateMediaSchema.safeParse({ assetId: AID, decision: "rejected" }).success).toBe(false);
    expect(moderateMediaSchema.safeParse({ assetId: AID, decision: "rejected", reason: "  " }).success).toBe(false);
    expect(moderateMediaSchema.safeParse({ assetId: AID, decision: "rejected", reason: "no" }).success).toBe(false);
  });

  it("accepts a rejection that says something", () => {
    expect(moderateMediaSchema.safeParse({
      assetId: AID, decision: "rejected", reason: "This is a photograph of a building, not of you.",
    }).success).toBe(true);
  });

  it("has no verdict that could set a trust badge", () => {
    // A photograph is never identity proof. If a third decision ever appears
    // here that sounds like vouching, this test is the place it gets caught.
    const decisions = ["approved", "rejected", "verified", "trusted"];
    const accepted = decisions.filter((decision) =>
      moderateMediaSchema.safeParse({ assetId: AID, decision, reason: "a sufficient reason" }).success
    );
    expect(accepted).toEqual(["approved", "rejected"]);
  });
});
