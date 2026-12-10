"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { JoinTicket } from "@/lib/live";

const ROOM_WINDOW = "mentorpool-video-room";

type TicketPayload = {
  url: string;
  security: JoinTicket["security"];
  screenShareAvailable: boolean;
};

function ticketExpiry(security: JoinTicket["security"]): number | null {
  return security.providerEnforcedExpiry && security.expiresInSeconds
    ? Date.now() + security.expiresInSeconds * 1000
    : null;
}

export default function VideoRoomLauncher({
  sessionId,
  initialUrl,
  initialSecurity,
  reconnectEnabled,
  screenShareAvailable: initialScreenShareAvailable,
}: {
  sessionId: string;
  initialUrl: string;
  initialSecurity: JoinTicket["security"];
  reconnectEnabled: boolean;
  screenShareAvailable: boolean;
}) {
  const [url, setUrl] = useState(initialUrl);
  const [security, setSecurity] = useState(initialSecurity);
  const [screenShareAvailable, setScreenShareAvailable] = useState(initialScreenShareAvailable);
  const [online, setOnline] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLaunched, setHasLaunched] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const videoWindow = useRef<Window | null>(null);
  const expiryAt = useRef<number | null>(ticketExpiry(initialSecurity));

  const fetchTicket = useCallback(async (): Promise<TicketPayload> => {
    const response = await fetch(`/api/sessions/${sessionId}/live`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    const body = await response.json();
    if (!body.ok || !body.data?.open || !body.data?.url || !body.data?.security) {
      throw new Error(body.error?.message ?? "The video room is not open right now.");
    }
    return {
      url: body.data.url,
      security: body.data.security,
      screenShareAvailable: body.data.screenShareAvailable === true,
    };
  }, [sessionId]);

  const applyTicket = useCallback((ticket: TicketPayload) => {
    setUrl(ticket.url);
    setSecurity(ticket.security);
    setScreenShareAvailable(ticket.screenShareAvailable);
    expiryAt.current = ticketExpiry(ticket.security);
  }, []);

  const refreshTicket = useCallback(async (rejoinExistingWindow: boolean) => {
    setRefreshing(true);
    setError("");
    try {
      const ticket = await fetchTicket();
      applyTicket(ticket);

      if (rejoinExistingWindow && videoWindow.current && !videoWindow.current.closed) {
        try {
          // A parent may navigate an already-open child even after that child
          // moved to another origin. We never read provider page content.
          videoWindow.current.location.href = ticket.url;
          videoWindow.current.focus();
          setMessage("Connection restored. The existing video tab has a fresh room link.");
        } catch {
          setMessage("Connection restored. Select Return to class.");
        }
      } else if (rejoinExistingWindow && hasLaunched) {
        // Browsers correctly block creating a new tab from a network event.
        // Do not claim it opened; require the learner's next click.
        setMessage("Connection restored. Select Return to class.");
      } else {
        setMessage("Fresh room link ready.");
      }
      return ticket.url;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not refresh the video-room link.");
      return null;
    } finally {
      setRefreshing(false);
    }
  }, [applyTicket, fetchTicket, hasLaunched]);

  useEffect(() => {
    setOnline(navigator.onLine);
    if (!reconnectEnabled) return;

    const wentOffline = () => {
      setOnline(false);
      setMessage("Connection lost. This tab will request a fresh room ticket when the network returns.");
    };
    const cameOnline = () => {
      setOnline(true);
      void refreshTicket(true);
    };
    window.addEventListener("offline", wentOffline);
    window.addEventListener("online", cameOnline);
    return () => {
      window.removeEventListener("offline", wentOffline);
      window.removeEventListener("online", cameOnline);
    };
  }, [reconnectEnabled, refreshTicket]);

  useEffect(() => {
    if (!reconnectEnabled || !security.providerEnforcedExpiry || !security.expiresInSeconds) return;
    const delay = Math.max((security.expiresInSeconds - 60) * 1000, 30_000);
    const timer = window.setTimeout(() => void refreshTicket(false), delay);
    return () => window.clearTimeout(timer);
  }, [reconnectEnabled, refreshTicket, security.expiresInSeconds, security.providerEnforcedExpiry]);

  async function openRoom() {
    setError("");
    setMessage("");
    if (!navigator.onLine) {
      setError("Reconnect to the internet before opening the video room.");
      return;
    }

    let targetUrl = url;
    const needsRefresh = reconnectEnabled
      && expiryAt.current !== null
      && expiryAt.current <= Date.now() + 30_000;

    const target = new URL(targetUrl, window.location.origin);
    const embeddedRoom = target.pathname.endsWith("/live/livekit") || target.pathname.endsWith("/live/zego");
    if (embeddedRoom) {
      if (needsRefresh) {
        const fresh = await refreshTicket(false);
        if (!fresh) return;
        targetUrl = fresh;
      }
      window.location.assign(targetUrl);
      return;
    }

    // Reserve the named window synchronously while this is still a user
    // gesture; otherwise a browser may block it after the ticket fetch.
    let child: Window | null = null;
    if (needsRefresh) {
      child = window.open("about:blank", ROOM_WINDOW);
      if (child) {
        try { child.opener = null; } catch { /* browser-controlled */ }
        child.document.title = "Preparing secure room…";
        child.document.body.textContent = "Preparing a fresh secure room link…";
      }
      const fresh = await refreshTicket(false);
      if (!fresh) {
        child?.close();
        return;
      }
      targetUrl = fresh;
    }

    if (!child) child = window.open(targetUrl, ROOM_WINDOW);
    if (!child) {
      setError("Your browser blocked the room tab. Allow pop-ups for this site and try again.");
      return;
    }
    try { child.opener = null; } catch { /* browser-controlled */ }
    if (needsRefresh) child.location.replace(targetUrl);
    videoWindow.current = child;
    child.focus();
    setHasLaunched(true);
    setMessage("Class opened.");
  }

  const securityCopy = security.identityBound && security.providerEnforcedExpiry
    ? `This link is tied to your signed-in account and expires in about ${Math.max(1, Math.round((security.expiresInSeconds ?? 60) / 60))} minutes.`
    : security.providerEnforcedExpiry
      ? `This provider link expires in about ${Math.max(1, Math.round((security.expiresInSeconds ?? 60) / 60))} minutes, but it is still a bearer link. Do not forward it.`
      : "This is a shared provider link and is not tied to your identity or an enforced platform expiry. Do not forward or post it publicly.";

  return (
    <div className="rounded-xl border border-border p-5 text-center">
      <p className="font-bold">The video room is open</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <button type="button" className="btn-primary" disabled={!online || refreshing} onClick={() => void openRoom()}>
          {hasLaunched ? "Return to class" : "Join class"}
        </button>
        {reconnectEnabled && (
          <button type="button" className="btn-ghost" disabled={!online || refreshing} onClick={() => void refreshTicket(hasLaunched)}>
            {refreshing ? "Refreshing…" : "Refresh secure link"}
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{securityCopy}</p>
      {screenShareAvailable && (
        <p className="mt-2 text-xs font-medium text-muted-foreground">
          Screen sharing is available to you in this interactive room.
        </p>
      )}
      {!online && <p role="status" className="notice-warning mt-3 text-sm">You are offline. The room link will be refreshed after reconnection; attendance heartbeats resume when this tab is online again.</p>}
      <div aria-live="polite" aria-atomic="true">
        {message && <p role="status" className="mt-3 text-xs font-medium text-success">{message}</p>}
        {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
      </div>
    </div>
  );
}
