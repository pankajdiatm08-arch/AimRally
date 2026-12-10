"use client";

import { useEffect, useState } from "react";
import { LiveKitRoom, RoomAudioRenderer, VideoConference, useRoomContext } from "@livekit/components-react";
import { brand } from "@/config/brand";
import EmbeddedRoomHeartbeat from "../EmbeddedRoomHeartbeat";

function ExpiryDisconnect({ expiresAt }: { expiresAt: string }) {
  const room = useRoomContext();
  useEffect(() => {
    const remaining = Date.parse(expiresAt) - Date.now();
    const timer = window.setTimeout(() => { void room.disconnect(); }, Math.max(remaining, 0));
    return () => window.clearTimeout(timer);
  }, [expiresAt, room]);
  return null;
}

export default function LiveKitEmbed({
  sessionId,
  serverUrl,
  expiresAt,
}: {
  sessionId: string;
  serverUrl: string;
  expiresAt: string;
}) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const storageKey = `mentorpool:livekit:${sessionId}`;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const supplied = params.get("token");
    if (supplied) {
      sessionStorage.setItem(storageKey, supplied);
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
    const value = supplied ?? sessionStorage.getItem(storageKey);
    if (!value) setError("This room link has expired. Return to the class and join again.");
    else setToken(value);
  }, [sessionId]);

  if (error) {
    return <main className="grid min-h-screen place-items-center bg-primary p-6 text-primary-foreground"><section className="max-w-md text-center"><h1 className="text-xl font-bold">Could not open the live classroom</h1><p role="alert" className="mt-3">{error}</p><a className="btn-ghost mt-5 inline-flex" href={`/sessions/${sessionId}/live`}>Return to class</a></section></main>;
  }
  if (!token) {
    return <main className="grid min-h-screen place-items-center bg-primary text-primary-foreground"><p role="status">Preparing the live classroom…</p></main>;
  }

  return (
    <main className="flex min-h-screen flex-col bg-primary text-primary-foreground">
      <header className="flex items-center justify-between gap-3 border-b border-primary-foreground/20 px-4 py-3">
        <p className="font-bold">{brand.name} live classroom</p>
        <a className="btn-ghost btn-sm" href={`/sessions/${sessionId}/live`} target="_parent">Back to class</a>
      </header>
      <LiveKitRoom
        serverUrl={serverUrl}
        token={token}
        connect
        video
        audio
        onDisconnected={() => { window.location.assign(`/sessions/${sessionId}/live`); }}
        data-lk-theme="default"
        className="min-h-0 flex-1"
      >
        <EmbeddedRoomHeartbeat sessionId={sessionId} />
        <ExpiryDisconnect expiresAt={expiresAt} />
        <VideoConference />
        <RoomAudioRenderer />
      </LiveKitRoom>
    </main>
  );
}
