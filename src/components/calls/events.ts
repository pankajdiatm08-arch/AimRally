/**
 * How a "Call in app" button on a page hands a call it just started to the
 * one call host in the signed-in shell.
 *
 * A DOM event rather than a shared React context ON PURPOSE: the owner's
 * rule is that this feature adds one line to the class page and one to the
 * shell and touches no shared provider. The host lives in the root layout,
 * so it survives navigation and the call does not drop when the page changes.
 */
import type { CallWithIce } from "@/lib/calls/types";

export const CALL_ATTACH_EVENT = "inappcall:attach";
/** The host's root element. Its presence is how a button knows a host will pick the call up. */
export const CALL_HOST_ID = "in-app-call-host";

export type CallAttachDetail = CallWithIce & { existing?: boolean };

export function hostPresent(): boolean {
  return typeof document !== "undefined" && document.getElementById(CALL_HOST_ID) !== null;
}

/** Returns false when no host is mounted, so the caller can say so instead of ringing into the void. */
export function attachCall(detail: CallAttachDetail): boolean {
  if (!hostPresent()) return false;
  window.dispatchEvent(new CustomEvent<CallAttachDetail>(CALL_ATTACH_EVENT, { detail }));
  return true;
}

/**
 * Which tab owns an outgoing call. Two tabs of the same caller would
 * otherwise each send an offer, and the losing tab's failed connection would
 * end the winning tab's call.
 */
const OWNER_KEY = (callId: string) => `inappcall:owner:${callId}`;

export function claimCallOwnership(callId: string, tabId: string): boolean {
  try {
    const current = window.localStorage.getItem(OWNER_KEY(callId));
    if (current && current !== tabId) return false;
    window.localStorage.setItem(OWNER_KEY(callId), tabId);
    return true;
  } catch {
    // Storage blocked (private mode): fall back to "this tab owns it".
    return true;
  }
}

export function releaseCallOwnership(callId: string, tabId: string): void {
  try {
    if (window.localStorage.getItem(OWNER_KEY(callId)) === tabId) {
      window.localStorage.removeItem(OWNER_KEY(callId));
    }
  } catch {
    /* nothing to release */
  }
}
