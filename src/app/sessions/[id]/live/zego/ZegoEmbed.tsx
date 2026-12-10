"use client";

import { useEffect, useRef, useState } from "react";
import { brand } from "@/config/brand";
import EmbeddedRoomHeartbeat from "../EmbeddedRoomHeartbeat";

type ZegoRoomKit = {
  joinRoom(config: Record<string, unknown>): void;
  destroy(): void;
};
type ZegoPrebuiltModule = {
  ZegoUIKitPrebuilt: {
    GroupCall: unknown;
    create(token: string): ZegoRoomKit;
  };
};

export default function ZegoEmbed({ sessionId, expiresAt }: { sessionId: string; expiresAt: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<ZegoRoomKit | null>(null);
  const [status, setStatus] = useState("Preparing the live classroom…");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let expiryTimer: number | undefined;
    const storageKey = `mentorpool:zego:${sessionId}`;

    async function boot() {
      try {
        const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
        const incoming = fragment.get("token");
        if (incoming) {
          sessionStorage.setItem(storageKey, incoming);
          history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
        }
        const token = incoming ?? sessionStorage.getItem(storageKey);
        if (!token) throw new Error("This room link has expired. Return to the class and join again.");
        const sdk = await import("@zegocloud/zego-uikit-prebuilt") as unknown as ZegoPrebuiltModule;
        if (cancelled || !containerRef.current) return;

        const kit = sdk.ZegoUIKitPrebuilt.create(token);
        roomRef.current = kit;
        kit.joinRoom({
          container: containerRef.current,
          scenario: { mode: sdk.ZegoUIKitPrebuilt.GroupCall },
          showPreJoinView: true,
          turnOnMicrophoneWhenJoining: true,
          turnOnCameraWhenJoining: true,
          showMyCameraToggleButton: true,
          showMyMicrophoneToggleButton: true,
          showAudioVideoSettingsButton: true,
          showScreenSharingButton: true,
          showTextChat: true,
          showUserList: true,
          showRoomDetailsButton: false,
          showLayoutButton: true,
          maxUsers: 50,
          layout: "Auto",
        });
        setStatus("Choose your camera and microphone, then join.");
        const remaining = Date.parse(expiresAt) - Date.now();
        expiryTimer = window.setTimeout(() => {
          roomRef.current?.destroy();
          roomRef.current = null;
          window.location.assign(`/sessions/${sessionId}/live`);
        }, Math.max(remaining, 0));
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "The live classroom could not start.");
          setStatus("");
        }
      }
    }

    void boot();
    return () => {
      cancelled = true;
      if (expiryTimer !== undefined) window.clearTimeout(expiryTimer);
      roomRef.current?.destroy();
      roomRef.current = null;
    };
  }, [expiresAt, sessionId]);

  return (
    <main className="flex min-h-screen flex-col bg-primary text-primary-foreground">
      <header className="flex items-center justify-between gap-3 border-b border-primary-foreground/20 px-4 py-3">
        <div><p className="font-bold">{brand.name} live classroom</p><p role="status" className="text-sm">{status}</p></div>
        <a className="btn-ghost btn-sm" href={`/sessions/${sessionId}/live`} target="_parent">Back to class</a>
      </header>
      {error ? <section className="card m-auto max-w-lg p-6 text-center text-foreground"><h1 className="text-xl font-bold">Could not open the live classroom</h1><p role="alert" className="mt-3">{error}</p></section> : <><EmbeddedRoomHeartbeat sessionId={sessionId} /><div ref={containerRef} className="min-h-0 flex-1" /></>}
    </main>
  );
}
