// The phone's service worker (step 72): shows the hub's alerts while the app is
// closed. A push holds only a house's name; tapping it opens that house.
// It also keeps the page's own files, so the Home Screen app still opens with the
// Mac asleep (the page then shows the grey street). It never touches /api: the
// page alone decides what an answer from a quiet Mac looks like.

// v2 (step 159): drops the v1 copy of the old hub that "/" used to serve.
const SHELL_CACHE = "hub-shell-v2";
const SHELL_FILES = /^\/(phone|widget|village)\//;
const STAGE = "/phone/versions/stage/index.html";
const PAGE_PATHS = new Set([STAGE, "/pair"]);
// A Mac asleep over Tailscale can leave a fetch hanging for a minute; the kept file answers sooner.
const NETWORK_WAIT_MS = 6000;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.add(STAGE)).catch(() => {}));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name !== SHELL_CACHE).map((name) => caches.delete(name)))));
});

/** Fresh from the Mac when it answers (and kept for next time), else the kept copy. */
async function freshElseKept(request, key) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(NETWORK_WAIT_MS) });
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (problem) {
    const kept = await cache.match(key);
    if (kept !== undefined) return kept;
    throw problem;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && PAGE_PATHS.has(url.pathname)) event.respondWith(freshElseKept(request, url.pathname));
  else if (SHELL_FILES.test(url.pathname) || url.pathname === "/manifest.webmanifest") event.respondWith(freshElseKept(request, request));
});

// iOS shows an alert that replaces one with the same tag silently, so every alert
// gets its own tag (and its sound), and the house's older alerts are closed first.
async function showAlone(house, title, body, post) {
  const older = await self.registration.getNotifications();
  for (const notification of older) if (notification.data?.house === house) notification.close();
  await self.registration.showNotification(title, { body, tag: `house:${house}:${Date.now()}`, data: { house, post }, icon: "/phone/icons/icon-192.png" });
}

self.addEventListener("push", (event) => {
  let alert = {};
  try {
    alert = event.data?.json() ?? {};
  } catch {
    // An unreadable push still shows, so a waiting approval isn't missed.
  }
  const house = typeof alert.house === "string" ? alert.house : "";
  event.waitUntil(showAlone(house, typeof alert.title === "string" ? alert.title : "A house needs you", typeof alert.body === "string" ? alert.body : "", typeof alert.post === "string" ? alert.post : ""));
});

const CLASSROOM_HOUSE = "classroom";

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const house = event.notification.data?.house ?? "";
  // The stage opens a house's room from ?open=; it has no classroom room, so the report card opens the stage itself.
  const post = event.notification.data?.post ?? "";
  const address = post !== "" ? `${STAGE}?post=${encodeURIComponent(post)}` : house === "" || house === CLASSROOM_HOUSE ? STAGE : `${STAGE}?open=${encodeURIComponent(house)}`;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const app = open[0];
      if (app === undefined) {
        await self.clients.openWindow(address);
        return;
      }
      await app.focus();
      if (house !== "") await app.navigate(address);
    })(),
  );
});
