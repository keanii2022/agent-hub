// The phone's service worker (step 72): shows the hub's alerts while the app is
// closed. A push holds only a house's name; tapping it opens that house.

// iOS shows an alert that replaces one with the same tag silently, so every alert
// gets its own tag (and its sound), and the house's older alerts are closed first.
async function showAlone(house, title, body) {
  const older = await self.registration.getNotifications();
  for (const notification of older) if (notification.data?.house === house) notification.close();
  await self.registration.showNotification(title, { body, tag: `house:${house}:${Date.now()}`, data: { house }, icon: "/phone/icons/icon-192.png" });
}

self.addEventListener("push", (event) => {
  let alert = {};
  try {
    alert = event.data?.json() ?? {};
  } catch {
    // An unreadable push still shows, so a waiting approval isn't missed.
  }
  const house = typeof alert.house === "string" ? alert.house : "";
  event.waitUntil(showAlone(house, typeof alert.title === "string" ? alert.title : "A house needs you", typeof alert.body === "string" ? alert.body : ""));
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
