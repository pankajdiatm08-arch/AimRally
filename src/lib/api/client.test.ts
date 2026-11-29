import { afterEach, describe, expect, it, vi } from "vitest";
import { requestApi, UNCONFIRMED_WRITE_MESSAGE } from "./client";

afterEach(() => vi.unstubAllGlobals());

describe("requestApi", () => {
  it("returns the successful product envelope", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: true, data: { nextStep: "/mentor/verify" } }),
      { status: 201, headers: { "content-type": "application/json" } },
    )));

    await expect(requestApi<{ nextStep: string }>("/api/register/mentor", { method: "POST" }))
      .resolves.toEqual({ ok: true, data: { nextStep: "/mentor/verify" }, status: 201 });
  });

  it("keeps a deliberate API refusal actionable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: false, error: { code: "PHONE_VERIFICATION_REQUIRED", message: "Verify your phone first." } }),
      { status: 403, headers: { "content-type": "application/json" } },
    )));

    await expect(requestApi("/api/register/mentor", { method: "POST" })).resolves.toMatchObject({
      ok: false,
      status: 403,
      code: "PHONE_VERIFICATION_REQUIRED",
      message: "Verify your phone first.",
      outcomeUnconfirmed: false,
    });
  });

  it("does not turn a non-JSON response into a silent form failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("upstream error", { status: 502 })));

    await expect(requestApi("/api/verify", { method: "POST" })).resolves.toMatchObject({
      ok: false,
      status: 502,
      message: UNCONFIRMED_WRITE_MESSAGE,
      outcomeUnconfirmed: true,
    });
  });

  it("does not invite a retry after a JSON 5xx that may follow a committed write", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: false, error: { code: "INTERNAL_ERROR", message: "Request could not be completed." } }),
      { status: 500, headers: { "content-type": "application/json" } },
    )));

    await expect(requestApi("/api/register/mentor", { method: "POST" })).resolves.toMatchObject({
      ok: false,
      status: 500,
      code: "INTERNAL_ERROR",
      message: UNCONFIRMED_WRITE_MESSAGE,
      outcomeUnconfirmed: true,
    });
  });

  it("does not treat an incomplete success envelope as a completed write", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: true }),
      { status: 201, headers: { "content-type": "application/json" } },
    )));

    await expect(requestApi("/api/verify", { method: "POST" })).resolves.toMatchObject({
      ok: false,
      status: 201,
      message: UNCONFIRMED_WRITE_MESSAGE,
      outcomeUnconfirmed: true,
    });
  });

  it("does not throw when the browser loses the response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network unavailable")));

    await expect(requestApi("/api/verify/upload", { method: "POST" })).resolves.toMatchObject({
      ok: false,
      status: 0,
      message: UNCONFIRMED_WRITE_MESSAGE,
      outcomeUnconfirmed: true,
    });
  });
});
