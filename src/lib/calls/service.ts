/**
 * In-app voice calls — the server-side service the routes and the class page
 * call. Thin on purpose: every rule lives in migration 229 (and its mock
 * twin), so this only adds what the database cannot know — the ICE servers,
 * which come from the environment.
 *
 * ⚠️  NEVER LOGS A REQUEST OR A RESPONSE. A signal payload carries SDP, and
 *     SDP carries IP addresses. Nothing here writes to the console except
 *     the ICE configuration warning, which names no value.
 */
import { serviceStore, store } from "@/lib/db";
import { iceConfig } from "./iceConfig";
import type {
  CallPoll, CallPreference, CallSignalKind, CallTargets, CallView, CallWithIce, ClientEndReason,
} from "./types";

function ice(): Pick<CallWithIce, "iceServers" | "turnConfigured"> {
  const { iceServers, turnConfigured } = iceConfig();
  return { iceServers, turnConfigured };
}

export function callTargets(sessionId: string): Promise<CallTargets> {
  return store().calls.targets(sessionId);
}

export async function startCall(sessionId: string, calleeId: string | null): Promise<CallWithIce & { existing: boolean }> {
  const { call, existing } = await store().calls.start(sessionId, calleeId);
  return { call, existing, ...ice() };
}

export async function incomingCall(): Promise<{ call: CallView | null } & Partial<Pick<CallWithIce, "iceServers" | "turnConfigured">>> {
  const call = await store().calls.incoming();
  return call ? { call, ...ice() } : { call: null };
}

export function pollCall(callId: string, since: number): Promise<CallPoll> {
  return store().calls.poll(callId, since);
}

export function postSignal(callId: string, kind: CallSignalKind, payload: Record<string, unknown>): Promise<{ id: number | null }> {
  return store().calls.signal(callId, kind, payload);
}

export async function respondToCall(
  callId: string, action: "accept" | "decline", device: string | null,
): Promise<CallWithIce & { claimed: boolean }> {
  const { call, claimed } = await store().calls.respond(callId, action, device);
  return { call, claimed, ...ice() };
}

export async function markConnected(callId: string): Promise<{ call: CallView }> {
  return { call: await store().calls.markConnected(callId) };
}

export function endCall(callId: string, reason: ClientEndReason): Promise<{ call: CallView; alreadyEnded: boolean }> {
  return store().calls.end(callId, reason);
}

export function myCallPreference(): Promise<CallPreference> {
  return store().calls.preference();
}

export function setCallPreference(allow: boolean): Promise<CallPreference> {
  return store().calls.setPreference(allow);
}

/** Service role only — reached from the cron route after its secret check. */
export function sweepCalls(): Promise<{ settled: number; purgedSignals: number }> {
  return serviceStore().calls.sweep();
}
