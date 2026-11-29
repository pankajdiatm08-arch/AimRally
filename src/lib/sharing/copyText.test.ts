import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText, shareOrCopy } from "./copyText";

/**
 * The contract these tests exist to hold: a copy button NEVER reports
 * success it did not achieve, and NEVER throws.
 *
 * Both halves were violated in the shipped code — see the header of
 * `copyText.ts`. `scripts/monkey.mjs` found the throw; the lie was found
 * while fixing it.
 *
 * ⚠️  THE DOM HERE IS A STUB, NOT jsdom. `vitest.config.ts` is
 *     `environment: "node"` and says why: unit tests cover pure logic, and
 *     anything needing a browser belongs in the journeys. A fake `document`
 *     exercising the three branches beats adding a test dependency to this
 *     project for one file — and the real browser path is covered by the
 *     monkey run that found the bug.
 */

type ClipboardStub = { writeText: ReturnType<typeof vi.fn> } | undefined;

function withClipboard(stub: ClipboardStub) {
  Object.defineProperty(globalThis, "navigator", {
    value: { ...globalThis.navigator, clipboard: stub },
    configurable: true,
    writable: true,
  });
}

function withShare(stub: ((data: unknown) => Promise<void>) | undefined) {
  Object.defineProperty(globalThis, "navigator", {
    value: { ...globalThis.navigator, share: stub },
    configurable: true,
    writable: true,
  });
}

/** Tracks what the fallback appended, so we can assert it cleans up. */
let attached: unknown[] = [];

/**
 * The smallest `document` the `execCommand` fallback touches. `execCommand`
 * either returns a verdict or throws — both are real browser behaviours.
 */
function withDocument(execCommand: (() => boolean) | (() => never) | null) {
  attached = [];
  if (execCommand === null) {
    Reflect.deleteProperty(globalThis, "document");
    return;
  }
  Object.defineProperty(globalThis, "document", {
    value: {
      createElement: () => ({
        value: "",
        style: {} as Record<string, string>,
        setAttribute: () => undefined,
        select: () => undefined,
      }),
      body: {
        appendChild: (node: unknown) => attached.push(node),
        removeChild: (node: unknown) => {
          attached = attached.filter((n) => n !== node);
        },
      },
      execCommand,
    },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  withClipboard(undefined);
  withShare(undefined);
  withDocument(null);
  vi.restoreAllMocks();
});

describe("copyText", () => {
  it("reports success when the clipboard accepts the write", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    withClipboard({ writeText });

    await expect(copyText("https://example.test/install")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://example.test/install");
  });

  it("does not throw when the clipboard REJECTS — the monkey's pageerror", async () => {
    // The exact failure: "Failed to execute 'writeText' on 'Clipboard':
    // Write permission denied."
    withClipboard({ writeText: vi.fn().mockRejectedValue(new Error("Write permission denied.")) });
    withDocument(() => false);

    await expect(copyText("https://example.test/install")).resolves.toBe(false);
  });

  it("falls back to execCommand when the clipboard rejects, and says it worked", async () => {
    withClipboard({ writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    withDocument(() => true);

    await expect(copyText("https://example.test/x")).resolves.toBe(true);
  });

  it("falls back when navigator.clipboard is ABSENT — the plain-http case", async () => {
    /*
     * Not hypothetical: `navigator.clipboard` is undefined on every
     * non-secure origin, which is how this product gets opened on a phone
     * pointed at a dev box.
     */
    withClipboard(undefined);
    withDocument(() => true);

    await expect(copyText("https://example.test/x")).resolves.toBe(true);
  });

  it("returns FALSE rather than claiming success when nothing worked", async () => {
    // The bug in `InstallHubClient`: `?.` guarded undefined, then said
    // "Copied" anyway.
    withClipboard(undefined);
    withDocument(() => false);

    await expect(copyText("https://example.test/x")).resolves.toBe(false);
  });

  it("survives execCommand itself throwing", async () => {
    withClipboard(undefined);
    withDocument((() => {
      throw new Error("not supported");
    }) as () => never);

    await expect(copyText("https://example.test/x")).resolves.toBe(false);
  });

  it("returns false rather than throwing when there is no document at all", async () => {
    // Server-side render, or a worker. A helper that throws here would
    // take the page with it.
    withClipboard(undefined);
    withDocument(null);

    await expect(copyText("https://example.test/x")).resolves.toBe(false);
  });

  it("leaves no textarea behind on the page", async () => {
    withClipboard(undefined);
    withDocument(() => true);

    await copyText("https://example.test/x");
    expect(attached).toHaveLength(0);
  });
});

describe("shareOrCopy", () => {
  it("uses the native sheet when the device has one", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    withShare(share);

    await expect(shareOrCopy("https://example.test/c/1", { title: "A class" }))
      .resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "A class", url: "https://example.test/c/1" });
  });

  it("treats DISMISSING the sheet as cancelled, not as a failure", async () => {
    /*
     * And specifically does NOT fall back to a silent copy — putting a link
     * on the clipboard they just declined to share is the wrong answer to
     * "no thanks".
     */
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, "navigator", {
      value: {
        ...globalThis.navigator,
        clipboard: { writeText },
        share: vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError")),
      },
      configurable: true,
      writable: true,
    });

    await expect(shareOrCopy("https://example.test/c/1")).resolves.toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("falls back to a copy when the sheet fails for a real reason", async () => {
    Object.defineProperty(globalThis, "navigator", {
      value: {
        ...globalThis.navigator,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
        share: vi.fn().mockRejectedValue(new Error("share unavailable")),
      },
      configurable: true,
      writable: true,
    });

    await expect(shareOrCopy("https://example.test/c/1")).resolves.toBe("copied");
  });

  it("copies when there is no native sheet at all", async () => {
    withClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });

    await expect(shareOrCopy("https://example.test/c/1")).resolves.toBe("copied");
  });

  it("reports failed when neither route works, so the caller can say so", async () => {
    withClipboard(undefined);
    withDocument(() => false);

    await expect(shareOrCopy("https://example.test/c/1")).resolves.toBe("failed");
  });
});
