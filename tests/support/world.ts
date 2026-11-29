/**
 * The scenario World.
 *
 * Holds the browser context, the current actor, the last HTTP response, and
 * the list of everything that must be torn down. Accessors throw rather than
 * returning undefined so a missing arrangement fails with a sentence instead
 * of "Cannot read properties of undefined".
 */
import { World, type IWorldOptions, setWorldConstructor } from "@cucumber/cucumber";
import type { BrowserContext, Page } from "@playwright/test";
import { env } from "./env";
import type { Actor } from "./actors";
import type { HealthMonitor } from "./health";
import { isErrEnvelope, isOkEnvelope, type ApiEnvelope, type ApiErr } from "./types";

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

export type CapturedResponse = {
  status: number;
  /** Parsed envelope, or undefined when the response was not JSON (a 404 page). */
  body: ApiEnvelope | undefined;
  /** Raw text, kept so a failed assertion can show what actually came back. */
  raw: string;
  /** Headers actually sent, when the call was made from the page. */
  requestHeaders?: Record<string, string>;
};

export class MentorPoolWorld extends World {
  private browserContext?: BrowserContext;
  private currentPage?: Page;

  actor?: Actor;
  readonly actors = new Map<string, Actor>();

  /** Last HTTP response captured by a When step. */
  response?: CapturedResponse;

  /* ── scenario scratch, one field per thing a step must remember ──── */
  /** Address chosen by the "no account exists" step. */
  signupEmail?: string;
  /** Interests named by a Given, written by a later step. */
  interests?: string[];
  /** Vertical under test in the feature-flag scenarios. */
  verticalKey?: string;
  /** Route probes collected while hunting for a public admin endpoint. */
  probes: Array<{ method: HttpMethod; path: string; status: number }> = [];
  /** User id observed before an action that must not disturb the session. */
  sessionUserIdBefore?: string;
  /** Running health monitor backing "no deployment occurred". */
  healthMonitor?: HealthMonitor;

  /* ── teardown ledger ─────────────────────────────────────────────── */
  readonly createdUserIds: string[] = [];
  readonly createdAdminDomains = new Set<string>();
  /** key → enabled value to restore. */
  readonly verticalsToRestore = new Map<string, boolean>();
  readonly flagsToRestore = new Map<string, boolean>();

  constructor(options: IWorldOptions) {
    super(options);
  }

  attachContext(context: BrowserContext, page: Page): void {
    this.browserContext = context;
    this.currentPage = page;
  }

  get context(): BrowserContext {
    if (!this.browserContext) throw new Error("[world] no browser context — Before hook failed");
    return this.browserContext;
  }

  get page(): Page {
    if (!this.currentPage) throw new Error("[world] no page — Before hook failed");
    return this.currentPage;
  }

  get hasContext(): boolean {
    return this.browserContext !== undefined;
  }

  url(path: string): string {
    return new URL(path, env.baseUrl).toString();
  }

  async open(path: string): Promise<void> {
    await this.page.goto(this.url(path), { waitUntil: "domcontentloaded" });
  }

  /**
   * Call the API with the browser context's cookie jar.
   *
   * context.request shares cookies with the browser, so a request made here is
   * authenticated exactly as the page would be — including any cookie a step
   * has forged.
   */
  async api(method: HttpMethod, path: string, body?: unknown): Promise<CapturedResponse> {
    const response = await this.context.request.fetch(this.url(path), {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { data: body }),
      failOnStatusCode: false,
    });

    const raw = await response.text();
    const captured: CapturedResponse = {
      status: response.status(),
      body: parseEnvelope(raw),
      raw,
    };
    this.response = captured;
    return captured;
  }

  /**
   * Call the API from inside the page and capture the headers the browser
   * actually sent.
   *
   * Needed by the forged-cookie scenario: asserting a 403 proves nothing
   * unless the tampered cookie demonstrably reached the server.
   */
  async apiFromPage(method: HttpMethod, path: string, body?: unknown): Promise<CapturedResponse> {
    const target = this.url(path);

    const [request, raw] = await Promise.all([
      this.page.waitForRequest((r) => r.url() === target, { timeout: 15_000 }),
      this.page.evaluate(
        async (args: { url: string; method: string; body: string | null }) => {
          const res = await fetch(args.url, {
            method: args.method,
            headers: { "Content-Type": "application/json" },
            ...(args.body === null ? {} : { body: args.body }),
          });
          return { status: res.status, text: await res.text() };
        },
        { url: target, method, body: body === undefined ? null : JSON.stringify(body) }
      ),
    ]);

    const captured: CapturedResponse = {
      status: raw.status,
      body: parseEnvelope(raw.text),
      raw: raw.text,
      requestHeaders: await request.allHeaders(),
    };
    this.response = captured;
    return captured;
  }

  /* ── response accessors ──────────────────────────────────────────── */

  lastResponse(): CapturedResponse {
    if (!this.response) throw new Error("[world] no response captured — a When step must run first");
    return this.response;
  }

  /** The last response as an error envelope, or a failure explaining what came back. */
  lastError(): ApiErr {
    const captured = this.lastResponse();
    if (!isErrEnvelope(captured.body)) {
      throw new Error(
        `[world] expected an error envelope but got status ${captured.status}. ` +
          `Body: ${describeBody(captured)}`
      );
    }
    return captured.body;
  }

  lastData<T>(): T {
    const captured = this.lastResponse();
    if (!isOkEnvelope<T>(captured.body)) {
      throw new Error(
        `[world] expected a success envelope but got status ${captured.status}. ` +
          `Body: ${describeBody(captured)}`
      );
    }
    return captured.body.data;
  }
}

/**
 * Non-JSON is not an error here: probing a page route for absence returns an
 * HTML 404, and that response's status is the whole point. Steps that need an
 * envelope get a precise failure from lastError()/lastData() instead.
 */
function parseEnvelope(text: string): ApiEnvelope | undefined {
  if (text.trim().length === 0) return undefined;
  try {
    return JSON.parse(text) as ApiEnvelope;
  } catch {
    return undefined;
  }
}

function describeBody(captured: CapturedResponse): string {
  if (captured.body !== undefined) return JSON.stringify(captured.body);
  if (captured.raw.trim().length === 0) return "(empty)";
  return `(not JSON) ${captured.raw.slice(0, 200)}`;
}

setWorldConstructor(MentorPoolWorld);
