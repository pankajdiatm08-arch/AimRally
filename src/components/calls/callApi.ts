/**
 * The browser's view of the in-app call API. Every call is `no-store` and
 * same-origin (signalling is plain HTTPS polling — no Realtime, no socket),
 * and every failure comes back as data rather than an exception, so a
 * flaky network can never throw out of a polling loop.
 */
import type {
  CallPoll, CallPreference, CallSignalKind, CallTargets, CallView, CallWithIce, ClientEndReason,
} from "@/lib/calls/types";

export type ApiFailure = { ok: false; status: number; code: string; message: string; reason: string | null };
export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

type Envelope<T> = {
  ok?: boolean;
  data?: T;
  error?: { code?: string; message?: string; reason?: string };
};

async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      cache: "no-store",
      credentials: "same-origin",
      ...init,
      headers: { ...(init?.body ? { "content-type": "application/json" } : {}) },
    });
    const json = (await res.json().catch(() => null)) as Envelope<T> | null;
    if (res.ok && json?.ok) return { ok: true, data: json.data as T };
    return {
      ok: false,
      status: res.status,
      code: json?.error?.code ?? "NETWORK",
      message: json?.error?.message ?? "Something went wrong. Try again.",
      reason: json?.error?.reason ?? null,
    };
  } catch {
    return { ok: false, status: 0, code: "NETWORK", message: "You appear to be offline.", reason: null };
  }
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const path = (id: string, rest = "") => `/api/calls/${encodeURIComponent(id)}${rest}`;

export const callApi = {
  start: (sessionId: string, calleeId: string | null) =>
    request<CallWithIce & { existing: boolean }>("/api/calls", post({ sessionId, calleeId })),
  incoming: () =>
    request<{ call: CallView | null } & Partial<Pick<CallWithIce, "iceServers" | "turnConfigured">>>("/api/calls/incoming"),
  poll: (id: string, since: number) => request<CallPoll>(path(id, `?since=${since}`)),
  signal: (id: string, kind: CallSignalKind, payload: Record<string, unknown>) =>
    request<{ id: number | null }>(path(id, "/signal"), post({ kind, payload })),
  respond: (id: string, action: "accept" | "decline", device: string) =>
    request<CallWithIce & { claimed: boolean }>(path(id, "/respond"), post({ action, device })),
  connected: (id: string) => request<{ call: CallView }>(path(id, "/connected"), post({})),
  end: (id: string, reason: ClientEndReason) =>
    request<{ call: CallView; alreadyEnded: boolean }>(path(id, "/end"), post({ reason })),
  targets: (sessionId: string) =>
    request<CallTargets>(`/api/calls/targets?sessionId=${encodeURIComponent(sessionId)}`),
  preference: () => request<CallPreference>("/api/calls/preference"),
  setPreference: (allow: boolean) =>
    request<CallPreference>("/api/calls/preference", { method: "PUT", body: JSON.stringify({ allowLearnerCalls: allow }) }),
};

/**
 * Best-effort hang-up while the page is being torn down. `keepalive` lets the
 * request outlive the tab; if it is lost anyway, the other side's heartbeat
 * check ends the call within a minute.
 */
export function endOnUnload(id: string): void {
  try {
    void fetch(path(id, "/end"), {
      method: "POST",
      keepalive: true,
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason: "hangup" }),
    }).catch(() => undefined);
  } catch {
    /* the page is going away; nothing useful to do */
  }
}
