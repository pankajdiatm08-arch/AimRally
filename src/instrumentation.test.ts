import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestError } from "./instrumentation";

describe("onRequestError", () => {
  let logged: unknown[][] = [];

  beforeEach(() => {
    logged = [];
    vi.stubEnv("SENTRY_DSN", "");
    vi.spyOn(console, "error").mockImplementation((...args) => {
      logged.push(args);
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const request = {
    path: "/u/ravi?email=ravi@example.com",
    method: "GET",
    headers: { cookie: "sb-access-token=secret-session" },
  };
  const context = {
    routerKind: "App Router" as const,
    routePath: "/u/[username]",
    routeType: "render" as const,
    renderSource: "react-server-components" as const,
    revalidateReason: undefined,
  };

  it("reports an uncaught render error under the digest the learner is shown", async () => {
    const err = Object.assign(new Error("boom"), { digest: "2304738123" });
    await onRequestError(err, request, context);
    const line = JSON.stringify(logged);
    expect(line).toContain("[error 2304738123]");
    expect(line).toContain("GET /u/[username]");
    expect(line).toContain("react-server-components");
  });

  it("never reports the real path or a request header", async () => {
    await onRequestError(new Error("boom"), request, context);
    const line = JSON.stringify(logged);
    expect(line).not.toContain("ravi");
    expect(line).not.toContain("secret-session");
  });

  it("mints a correlation id when there is no digest (route handlers)", async () => {
    await onRequestError(new Error("boom"), request, { ...context, routeType: "route" });
    expect(String(logged[0]![0])).toMatch(/^\[error [0-9a-v]{12}\] GET \/u\/\[username\]$/);
  });
});
