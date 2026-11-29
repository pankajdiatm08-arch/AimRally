/**
 * Small browser-side reader for the API envelope returned by `api/response`.
 *
 * A submit form cannot assume every response is JSON: a proxy, an expired
 * deployment, or a storage edge can answer with HTML after the browser has
 * already sent the request. Treating `response.json()` as infallible made
 * those failures look like a button that did nothing.
 *
 * This deliberately does not retry writes. A request may have reached the
 * server even when its response was lost, so an automatic retry could create
 * a duplicate application or submission. The caller keeps its form state and
 * tells the person how to check before choosing to retry.
 */
export type ApiEnvelope<T> = {
  ok?: boolean;
  data?: T;
  error?: { code?: string; message?: string };
};

export type ClientApiSuccess<T> = { ok: true; data: T; status: number };
export type ClientApiFailure = {
  ok: false;
  status: number;
  code?: string;
  message: string;
  /** True when a missing/malformed response means a write may have landed. */
  outcomeUnconfirmed: boolean;
};
export type ClientApiResult<T> = ClientApiSuccess<T> | ClientApiFailure;

export const UNCONFIRMED_WRITE_MESSAGE =
  "We couldn't confirm whether this was sent. Your entries are still here; refresh to check before trying again.";

/**
 * Send one request and convert every failure into data a form can show.
 *
 * Callers supply their own headers so uploads keep their browser-generated
 * multipart boundary. `credentials` and `cache` match the existing form
 * requests, but are explicit here so this helper remains safe when reused.
 */
export async function requestApi<T>(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<ClientApiResult<T>> {
  try {
    const response = await fetch(input, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
    });
    const body = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;

    if (response.ok && body?.ok === true && Object.prototype.hasOwnProperty.call(body, "data")) {
      return { ok: true, data: body.data as T, status: response.status };
    }

    // A 4xx product refusal reached the authority before it made a write, so
    // it is safe to retry after the person fixes the reported issue. A 5xx
    // may follow a partial multi-step route write or a lost commit response;
    // keep that outcome unconfirmed instead of inviting a duplicate retry.
    if (body?.ok === false) {
      if (response.status >= 500) {
        return {
          ok: false,
          status: response.status,
          code: body.error?.code,
          message: UNCONFIRMED_WRITE_MESSAGE,
          outcomeUnconfirmed: true,
        };
      }
      return {
        ok: false,
        status: response.status,
        code: body.error?.code,
        message: body.error?.message ?? "We couldn't complete that. Your entries are still here; please try again.",
        outcomeUnconfirmed: false,
      };
    }

    // Do not claim that nothing was saved: a gateway can lose the response
    // after the server commits a write.
    return {
      ok: false,
      status: response.status,
      message: UNCONFIRMED_WRITE_MESSAGE,
      outcomeUnconfirmed: true,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      message: UNCONFIRMED_WRITE_MESSAGE,
      outcomeUnconfirmed: true,
    };
  }
}
