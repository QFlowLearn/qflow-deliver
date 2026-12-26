// Only the public player shell. Never intercept API, assessment content or launch URLs.
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  )
    return;
  if (request.mode === "navigate" && (url.pathname !== "/session" || url.search)) return;
  if (
    request.mode !== "navigate" &&
    !["script", "style", "font", "worker"].includes(request.destination)
  )
    return;
  async function localPlayer() {
    // Only public shell URLs enter this cache. A module fetch can send Origin
    // while the same-origin prefetch omits it. Always respect the full URL.
    const cache = await caches.open("delivery-shell-v1");
    const response = await cache.match(request, { ignoreVary: true });
    if (response) return response;
    if (request.mode === "navigate")
      return new Response(
        "Offline player unavailable. Preserve this profile and reconnect with exam staff.",
        { status: 503, headers: { "Content-Type": "text/plain" } },
      );
    return Response.error();
  }
  event.respondWith(self.navigator.onLine ? fetch(request).catch(localPlayer) : localPlayer());
});
