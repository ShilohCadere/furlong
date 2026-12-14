// Downloads are explicit. Only fall back on connection failure, never on HTTP errors.
const prefix = "furlong-offline-v2-";
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);

async function currentAccount(clear = false) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("furlong-planner-v2", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("documents");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("documents", clear ? "readwrite" : "readonly");
      const store = tx.objectStore("documents");
      const req = clear
        ? store.delete("currentUser")
        : store.get("currentUser");
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function download({ userId, tripId, urls }) {
  if (
    !Number.isInteger(userId) ||
    !Number.isInteger(tripId) ||
    (await currentAccount()) !== userId
  )
    throw Error("Reopen this trip while signed in.");
  const root = "/trip/" + tripId + "/";
  const key = prefix + userId + "-" + tripId;
  const resources = [
    ...new Set(
      urls.map((path) => {
        const u = new URL(path, self.location.origin);
        if (
          u.origin !== self.location.origin ||
          !(
            u.pathname.startsWith("/static/") ||
            u.pathname === root + "plan" ||
            u.pathname.startsWith(root + "planner-files/")
          )
        )
          throw Error(
            "An attachment belongs to another trip. Check the trip files before downloading.",
          );
        return u.href;
      }),
    ),
  ];
  const cache = await caches.open(key);
  // addAll commits the batch only if all responses succeed.
  await cache.addAll(
    resources.map(
      (url) => new Request(url, { redirect: "error", cache: "reload" }),
    ),
  );
  if ((await currentAccount()) !== userId) {
    await caches.delete(key);
    throw Error("The signed-in account changed. Download again.");
  }
  for (const request of await cache.keys())
    if (!resources.includes(request.url)) await cache.delete(request);
}

self.addEventListener("message", (event) => {
  if (event.data?.type !== "DOWNLOAD") return;
  event.waitUntil(
    download(event.data).then(
      () => event.ports[0].postMessage({ ok: true }),
      (error) =>
        event.ports[0].postMessage({
          ok: false,
          error: "Offline copy unavailable. " + error.message,
        }),
    ),
  );
});

async function fallback(request, url) {
  try {
    return await fetch(request);
  } catch (error) {
    const id = await currentAccount();
    if (!id) throw error;
    for (const name of await caches.keys()) {
      if (!name.startsWith(prefix + id + "-")) continue;
      const cache = await caches.open(name);
      const response = await cache.match(request, {
        ignoreSearch: url.pathname.startsWith("/trip/"),
      });
      if (response) return response;
    }
    return new Response(
      "This item is unavailable offline. Reconnect and update your offline copy.",
      { status: 503 },
    );
  }
}
self.addEventListener("fetch", (event) => {
  const req = event.request,
    url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.method === "POST" && url.pathname === "/logout") {
    event.respondWith(
      (async () => {
        const response = await fetch(req);
        if (response.ok || response.type === "opaqueredirect") {
          await currentAccount(true);
          for (const name of await caches.keys())
            if (name.startsWith(prefix)) await caches.delete(name);
        }
        return response;
      })(),
    );
  } else if (
    req.method === "GET" &&
    (url.pathname.startsWith("/static/") ||
      /^\/trip\/\d+\/(plan$|planner-files\/)/.test(url.pathname))
  ) {
    event.respondWith(fallback(req, url));
  }
});
