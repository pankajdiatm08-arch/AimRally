"use client";

import { useEffect, useState } from "react";
import { clearOfflineMaterials } from "@/lib/offline/encryptedStore";

export default function OfflineBootstrap({ enabled, ownerId }: { enabled: boolean; ownerId: string | null }) {
  const [online, setOnline] = useState(true);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    setOnline(navigator.onLine);
    const wentOffline = () => { setOnline(false); setRestored(false); };
    const wentOnline = () => { setOnline(true); setRestored(true); window.setTimeout(() => setRestored(false), 3500); };
    window.addEventListener("offline", wentOffline);
    window.addEventListener("online", wentOnline);

    // A missing explicit sign-out (expired cookie, closed browser or account
    // switch) must not leave the previous person's offline key/materials
    // reachable in the same browser profile. Remember only the opaque owner
    // id, clear that owner's records on change, then store the current one.
    const ownerMarker = "mentorpool:offline-owner";
    try {
      const previousOwner = localStorage.getItem(ownerMarker);
      if (previousOwner && previousOwner !== ownerId) {
        void clearOfflineMaterials(previousOwner).catch(() => undefined);
      }
      if (enabled && ownerId) localStorage.setItem(ownerMarker, ownerId);
      else localStorage.removeItem(ownerMarker);
    } catch {
      // Storage can be unavailable in hardened/private browser modes. The
      // explicit sign-out path still attempts the same cleanup.
    }

    if ("serviceWorker" in navigator) {
      if (enabled) {
        void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
          console.warn("[offline] service worker registration failed", error);
        });
      } else {
        void navigator.serviceWorker.getRegistrations().then((registrations) =>
          Promise.all(registrations
            .filter((registration) => registration.active?.scriptURL.endsWith("/sw.js"))
            .map((registration) => registration.unregister()))
        );
        if ("caches" in window) {
          void caches.keys().then((keys) => Promise.all(
            keys.filter((key) => key.startsWith("mentorpool-shell-"))
              .map((key) => caches.delete(key))
          ));
        }
      }
    }
    return () => {
      window.removeEventListener("offline", wentOffline);
      window.removeEventListener("online", wentOnline);
    };
  }, [enabled, ownerId]);

  if (!enabled || (online && !restored)) return null;
  return (
    <div role="status" aria-live="polite" className={`fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-xl px-4 py-3 text-center text-sm font-bold shadow-lg ${online ? "bg-success text-success-foreground" : "bg-urgent/100 text-urgent-foreground"}`}>
      {online ? "Connection restored. Pending progress can sync again." : "You are offline. Saved learning materials and previously loaded public pages remain available."}
    </div>
  );
}
