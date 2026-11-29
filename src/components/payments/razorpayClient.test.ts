/**
 * THE GATEWAY SCRIPT LOADER, AND WHETHER A FAILED LOAD CAN BE RETRIED.
 *
 * It could not. `loader` was assigned once and never cleared, so a single
 * failed fetch of checkout.js returned the SAME rejected promise for the rest
 * of the session — every subsequent press of Pay re-read an old failure
 * instead of trying again.
 *
 * ⚠️  THESE TESTS MUST FAIL AGAINST THE OLD CODE, OR THEY ARE DECORATION.
 *     Verified by reverting: `retries after a failure` and `removes the dead
 *     script node` both fail with the cached-promise version, and
 *     `caches a SUCCESSFUL load` passes in both — which is the point, since
 *     the fix must not turn one network call into many.
 *
 * The environment is `node`, so there is no DOM. The stub below is
 * deliberately small: only the four surfaces the loader actually touches
 * (`querySelector`, `head.appendChild`, the `onload`/`onerror` properties and
 * `addEventListener`). A fuller fake would test jsdom, not this module.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

type Listener = () => void;

class FakeScript {
  src = "";
  async = false;
  dataset: Record<string, string> = {};
  onload: Listener | null = null;
  onerror: Listener | null = null;
  removed = false;
  private listeners: Record<string, Listener[]> = {};

  addEventListener(type: string, fn: Listener) {
    (this.listeners[type] ??= []).push(fn);
  }
  remove() {
    this.removed = true;
    document_.scripts = document_.scripts.filter((s) => s !== this);
  }
  fire(type: "load" | "error") {
    if (type === "load") this.onload?.();
    else this.onerror?.();
    for (const fn of this.listeners[type] ?? []) fn();
  }
}

const document_ = {
  scripts: [] as FakeScript[],
  head: {
    appendChild(node: FakeScript) {
      document_.scripts.push(node);
      return node;
    },
  },
  createElement(_tag: string) {
    return new FakeScript();
  },
  querySelector(_selector: string) {
    // The loader only ever asks for its own tagged script.
    return document_.scripts[0] ?? null;
  },
  documentElement: {},
};

/** Freshly imported per test, because `loader` is module-level state. */
async function freshLoader() {
  vi.resetModules();
  return (await import("./razorpayClient")).loadRazorpayCheckout;
}

beforeEach(() => {
  document_.scripts = [];
  (globalThis as Record<string, unknown>).window = {};
  (globalThis as Record<string, unknown>).document = document_;
  (globalThis as Record<string, unknown>).getComputedStyle = () => ({ getPropertyValue: () => "" });
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>).window;
  delete (globalThis as Record<string, unknown>).document;
  delete (globalThis as Record<string, unknown>).getComputedStyle;
});

describe("loadRazorpayCheckout", () => {
  it("rejects when the script fails to load", async () => {
    const load = await freshLoader();
    const pending = load();
    document_.scripts[0]!.fire("error");
    await expect(pending).rejects.toThrow("razorpay_script_failed");
  });

  it("RETRIES after a failure instead of replaying the cached rejection", async () => {
    const load = await freshLoader();

    const first = load();
    expect(document_.scripts).toHaveLength(1);
    document_.scripts[0]!.fire("error");
    await expect(first).rejects.toThrow();

    // The whole defect: this second call used to return the same settled
    // promise without requesting anything, so a learner pressing Pay again
    // was not retrying — they were re-reading the first failure.
    const second = load();
    expect(document_.scripts).toHaveLength(1);
    document_.scripts[0]!.fire("load");
    await expect(second).resolves.toBeUndefined();
  });

  it("removes the dead script node, so the retry does not adopt it and hang", async () => {
    const load = await freshLoader();

    const first = load();
    const dead = document_.scripts[0]!;
    dead.fire("error");
    await expect(first).rejects.toThrow();

    // Clearing the cached promise alone is not enough. If the errored node
    // stayed in the DOM, the `existing` branch would attach listeners to a
    // element that has ALREADY fired, and wait for an event that can never
    // come again — turning a recoverable failure into a permanent hang.
    expect(dead.removed).toBe(true);
    expect(document_.scripts).toHaveLength(0);

    const second = load();
    expect(document_.scripts).toHaveLength(1);
    expect(document_.scripts[0]).not.toBe(dead);
    document_.scripts[0]!.fire("load");
    await expect(second).resolves.toBeUndefined();
  });

  it("caches a SUCCESSFUL load — the fix must not turn one request into many", async () => {
    const load = await freshLoader();

    const first = load();
    const second = load();
    expect(document_.scripts).toHaveLength(1);

    document_.scripts[0]!.fire("load");
    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    expect(document_.scripts).toHaveLength(1);
  });

  it("short-circuits once the gateway is already on the page", async () => {
    const load = await freshLoader();
    (globalThis as Record<string, unknown>).window = { Razorpay: function () {} };
    await expect(load()).resolves.toBeUndefined();
    expect(document_.scripts).toHaveLength(0);
  });

  it("rejects off the browser, without touching the DOM", async () => {
    const load = await freshLoader();
    delete (globalThis as Record<string, unknown>).window;
    await expect(load()).rejects.toThrow("browser_required");
  });
});
