// The home-screen app has no back button, so every version gets a small way home.
const home = document.createElement("a");
home.href = "/phone/versions/index.html";
home.setAttribute("aria-label", "Back to all hubs");
home.textContent = "‹";
Object.assign(home.style, {
  position: "fixed", left: "12px", bottom: "calc(env(safe-area-inset-bottom) + 14px)", zIndex: "2147483000",
  width: "44px", height: "44px", borderRadius: "50%", display: "grid", placeItems: "center",
  font: "600 26px/1 -apple-system, system-ui, sans-serif", color: "#fff", textDecoration: "none",
  background: "rgba(20,14,22,.55)", border: "1px solid rgba(255,255,255,.18)",
  backdropFilter: "blur(14px)", webkitBackdropFilter: "blur(14px)",
});
document.body.append(home);
