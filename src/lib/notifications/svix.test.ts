import { createHmac, randomBytes } from "crypto";
import { describe, expect, it } from "vitest";
import { verifySvixSignature } from "./svix";

function signed(input: { body: string; id?: string; timestamp?: number; secretBytes?: Buffer }) {
  const id = input.id ?? "msg_01HZX";
  const timestamp = input.timestamp ?? 1_800_000_000;
  const secretBytes = input.secretBytes ?? randomBytes(32);
  const secret = `whsec_${secretBytes.toString("base64")}`;
  const signature = createHmac("sha256", secretBytes)
    .update(`${id}.${timestamp}.${input.body}`)
    .digest("base64");
  return { id, timestamp, secret, signature: `v1,${signature}` };
}

describe("verifySvixSignature", () => {
  it("accepts the exact raw body and any matching v1 signature", () => {
    const body = '{"type":"email.delivered","data":{"email_id":"em_1"}}';
    const value = signed({ body });
    expect(verifySvixSignature({
      rawBody: body,
      svixId: value.id,
      svixTimestamp: String(value.timestamp),
      svixSignature: `v1,not-valid ${value.signature}`,
      secret: value.secret,
      nowSeconds: value.timestamp,
    })).toEqual({ ok: true, timestamp: value.timestamp });
  });

  it("rejects a re-serialised or tampered body", () => {
    const body = '{"a":1}';
    const value = signed({ body });
    expect(verifySvixSignature({
      rawBody: '{ "a": 1 }',
      svixId: value.id,
      svixTimestamp: String(value.timestamp),
      svixSignature: value.signature,
      secret: value.secret,
      nowSeconds: value.timestamp,
    })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects replay outside the five-minute tolerance", () => {
    const body = "{}";
    const value = signed({ body });
    expect(verifySvixSignature({
      rawBody: body,
      svixId: value.id,
      svixTimestamp: String(value.timestamp),
      svixSignature: value.signature,
      secret: value.secret,
      nowSeconds: value.timestamp + 301,
    })).toEqual({ ok: false, reason: "timestamp_outside_tolerance" });
  });
});
