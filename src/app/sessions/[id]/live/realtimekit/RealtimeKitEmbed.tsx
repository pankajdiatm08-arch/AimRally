"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { brand } from "@/config/brand";

type RealtimeKitMeeting = { leave?: () => Promise<void> | void };
type RealtimeKitClientGlobal = {
  init(input: { authToken: string }): Promise<RealtimeKitMeeting>;
};

declare global {
  interface Window {
    RealtimeKitClient?: RealtimeKitClientGlobal;
  }
  namespace JSX {
    interface IntrinsicElements {
      "rtk-meeting": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        "show-setup-screen"?: string;
        mode?: string;
      };
    }
  }
}

const CORE_URL = process.env.NEXT_PUBLIC_REALTIMEKIT_CORE_URL
  ?? "https://cdn.jsdelivr.net/npm/@cloudflare/realtimekit@2.0.0/dist/browser.js";
const UI_LOADER_URL = process.env.NEXT_PUBLIC_REALTIMEKIT_UI_LOADER_URL
  ?? "https://cdn.jsdelivr.net/npm/@cloudflare/realtimekit-ui@2.0.1/loader/index.es2017.js";

function loadClassicScript(src: string): Promise<void> {
  const existing = Array.from(document.scripts).find((script) => script.dataset.mentorpoolSrc === src) ?? null;
  if (existing?.dataset.loaded === "true") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = existing ?? document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.mentorpoolSrc = src;
    script.addEventListener("load", () => { script.dataset.loaded = "true"; resolve(); }, { once: true });
    script.addEventListener("error", () => reject(new Error("Could not load the video room. Check your connection and try again.")), { once: true });
    if (!existing) document.head.appendChild(script);
  });
}

export default function RealtimeKitEmbed({ sessionId }: { sessionId: string }) {
  const meetingElement = useRef<HTMLElement | null>(null);
  const meetingInstance = useRef<RealtimeKitMeeting | null>(null);
  const [status, setStatus] = useState("Getting the room ready…");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const storageKey = `mentorpool:realtimekit:${sessionId}`;

    async function boot() {
      try {
        const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
        const fromFragment = fragment.get("authToken");
        if (fromFragment) {
          sessionStorage.setItem(storageKey, fromFragment);
          history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
        }
        const authToken = fromFragment ?? sessionStorage.getItem(storageKey);
        if (!authToken) throw new Error("This link has expired. Go back to the class and join again.");

        await Promise.all([
          loadClassicScript(CORE_URL),
          import(/* webpackIgnore: true */ UI_LOADER_URL).then((module: { defineCustomElements?: () => void }) => {
            if (typeof module.defineCustomElements !== "function") {
              throw new Error("The video room could not start.");
            }
            module.defineCustomElements();
          }),
        ]);
        await customElements.whenDefined("rtk-meeting");
        if (!window.RealtimeKitClient) throw new Error("The video room could not start.");

        const meeting = await window.RealtimeKitClient.init({ authToken });
        if (cancelled) {
          await meeting.leave?.();
          return;
        }
        meetingInstance.current = meeting;
        if (!meetingElement.current) throw new Error("The video room could not start.");
        (meetingElement.current as HTMLElement & { meeting?: RealtimeKitMeeting }).meeting = meeting;
        setStatus("Choose your camera and microphone, then join the room.");
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "The video room could not start.");
          setStatus("");
        }
      }
    }

    void boot();
    return () => {
      cancelled = true;
      void meetingInstance.current?.leave?.();
    };
  }, [sessionId]);

  return (
    /* The room's dark-ink surface, on tokens (was a raw slate), matching
       `LiveHeader`. The bar sits ABOVE the meeting element, never over it, so
       it cannot cover the call controls RealtimeKit draws inside. */
    <main className="min-h-screen bg-primary text-primary-foreground">
      <div className="flex min-h-screen flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-primary-foreground/20 px-4 py-3">
          <div><p className="text-sm font-bold">{brand.name} live room</p><p role="status" className="text-sm text-primary-foreground">{status}</p></div>
          <a href={`/sessions/${sessionId}/live`} target="_parent" className="btn-ghost btn-sm shrink-0 focus-visible:outline-white">Back to class</a>
        </div>
        {error ? (
          /* A white card on the dark room: red text on deep indigo was
             unreadable, and this is the one message that must be read. */
          <div className="card m-auto max-w-lg p-6 text-center text-foreground"><h1 className="text-xl font-bold">Media could not start</h1><p role="alert" className="notice-error mt-3 text-left">{error}</p><a href={`/sessions/${sessionId}/live`} target="_parent" className="btn-primary mt-5 inline-flex">Refresh from the class room</a></div>
        ) : (
          <rtk-meeting ref={meetingElement} mode="fill" show-setup-screen="true" className="min-h-0 flex-1" />
        )}
      </div>
    </main>
  );
}
