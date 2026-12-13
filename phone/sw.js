// The phone's service worker (step 72): shows the hub's alerts while the app is
// closed. A push holds only a house's name; tapping it opens that house.

self.addEventListener("push", (event) => {
  let alert = {};
  try {
    alert = event.data?.json() ?? {};
  } catch {
    // An unreadable push still shows, so a waiting approval isn't missed.
  }
  const house = typeof alert.house === "string" ? alert.house : "";
  event.waitUntil(
    self.registration.showNotification(typeof alert.title === "string" ? alert.title : "A house needs you", {
      body: typeof alert.body === "string" ? alert.body : "",
      // One per house, so a nudge replaces the last alert instead of stacking.
      tag: `house:${house}`,
      data: { house },
      icon: "/phone/icons/icon-192.png",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const house = event.notification.data?.house ?? "";
  const address = house === "" ? "/" : `/#${encodeURIComponent(house)}`;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const app = open[0];
      if (app === undefined) {
        await self.clients.openWindow(address);
        return;
      }
      await app.focus();
      if (house !== "") app.postMessage({ open: house });
    })(),
  );
});
