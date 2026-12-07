/// <reference lib="webworker" />

const SHELL_CACHE = "vs-shell-v1";
const ASSET_CACHE = "vs-assets-v1";
const PAGE_CACHE = "vs-pages-v1";

const PRECACHE_URLS = [
  "/offline",
  "/manifest.webmanifest",
  "/icon.svg",
  "/pwa/icon-192",
  "/pwa/icon-512",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: "reload" })),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  const allowed = new Set([SHELL_CACHE, ASSET_CACHE, PAGE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("vs-") && !allowed.has(k))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isBypassedPath(pathname) {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/signup") ||
    pathname.startsWith("/verify-email") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/reset-password") ||
    pathname.startsWith("/onboarding")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Immutable Next.js build assets & PWA icons: Cache-First
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/pwa/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches
              .open(ASSET_CACHE)
              .then((cache) => cache.put(request, clone))
              .catch(() => {});
          }
          return response;
        });
      }),
    );
    return;
  }

  // Never intercept API calls or the sign-in screens
  if (isBypassedPath(url.pathname)) return;

  // HTML document navigations: Network-First -> Cached Route -> /offline Cockpit
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (
            response &&
            response.ok &&
            !response.redirected &&
            (url.pathname === "/offline" || url.pathname.startsWith("/app"))
          ) {
            const clone = response.clone();
            caches
              .open(PAGE_CACHE)
              .then((cache) => cache.put(request, clone))
              .catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cachedPage = await caches.match(request);
          if (cachedPage) return cachedPage;
          const offlineFallback = await caches.match("/offline");
          if (offlineFallback) return offlineFallback;
          return new Response("Offline — reconnect to load Visibility Studio.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }),
    );
    return;
  }

  // RSC flight payloads & same-origin static resources: Network-First with cache fallback
  if (url.pathname.startsWith("/_next/image") || url.pathname === "/offline") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches
              .open(ASSET_CACHE)
              .then((c) => c.put(request, clone))
              .catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(request)),
    );
  }
});

// Client <-> Service Worker coordination (offline route warming & logout purge)
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  if (data.type === "CLEAR_USER_CACHES") {
    event.waitUntil(
      caches.delete(PAGE_CACHE).then(() => {
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: true });
        }
      }),
    );
    return;
  }

  if (data.type === "WARM_OFFLINE_CACHE" && Array.isArray(data.urls)) {
    const safeUrls = data.urls.filter(
      (u) => typeof u === "string" && u.startsWith("/"),
    );
    event.waitUntil(
      caches
        .open(PAGE_CACHE)
        .then(async (cache) => {
          await Promise.allSettled(
            safeUrls.map(async (u) => {
              const res = await fetch(u, { credentials: "same-origin" });
              if (res && res.ok && !res.redirected) {
                await cache.put(u, res.clone());
              }
            }),
          );
          if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({ ok: true, cached: safeUrls.length });
          }
        })
        .catch(() => {
          if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({ ok: false });
          }
        }),
    );
  }
});

// Native Web Push Notifications
self.addEventListener("push", (event) => {
  let payload = {
    title: "Visibility Studio",
    body: "Workspace activity update ready to view.",
    url: "/app",
    tag: "vs-update",
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url:
          typeof parsed.url === "string" && parsed.url.startsWith("/")
            ? parsed.url
            : "/app",
        tag: parsed.tag || payload.tag,
      };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/pwa/icon-192",
      badge: "/pwa/icon-192",
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || "/app";
  const targetUrl = new URL(
    typeof rawUrl === "string" && rawUrl.startsWith("/") ? rawUrl : "/app",
    self.location.origin,
  ).toString();

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if (client.url.startsWith(self.location.origin) && "focus" in client) {
            if ("navigate" in client) {
              return client.navigate(targetUrl).then((c) => (c ? c.focus() : undefined));
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }),
  );
});
