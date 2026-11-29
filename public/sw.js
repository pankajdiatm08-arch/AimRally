/* MentorPool public-asset service worker.
 *
 * No server-rendered HTML is cached. Even the public landing route shares a
 * layout that can contain signed-in navigation, so caching `/` could expose
 * one account's shell on a shared browser. Private routes and every API
 * response are network-only. Opt-in learning materials are encrypted in
 * IndexedDB by the authenticated page and never enter this cache.
 */
// v4 (8 Oct 2026): the offline page and icon changed colour and lost the old
// product name; a new cache name is what makes installed clients refetch them.
const VERSION = "mentorpool-shell-v4";
const SHELL = ["/offline-fallback.html", "/manifest.webmanifest", "/icon.svg"];
const PRIVATE_PREFIXES = [
  "/api/", "/orders", "/checkout", "/pay/", "/support", "/admin",
  "/auth", "/login", "/settings", "/recording", "/sessions/",
  "/advisory", "/cohorts", "/institutions", "/offline", "/progress",
  "/certificates", "/referrals", "/mentor", "/join/",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith("mentorpool-shell-") && key !== VERSION)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function isPrivate(url) {
  return PRIVATE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isPrivate(url)) return;

  if (request.mode === "navigate") {
    // Network-only for every HTML document. The static fallback contains no
    // account data and is the only navigation response served from cache.
    event.respondWith(
      fetch(request).catch(async () =>
        (await caches.match("/offline-fallback.html")) || Response.error()
      )
    );
    return;
  }

  if (["style", "script", "image", "font"].includes(request.destination)) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        // Cache only successful basic/CORS static responses. Opaque third-party
        // responses are neither inspected nor retained.
        if (response.ok && response.type !== "opaque") {
          void caches.open(VERSION).then((cache) => cache.put(request, response.clone()));
        }
        return response;
      }))
    );
  }
});
