// The small tick you feel. Phones with a vibrate call use that; an iPhone has none, but gives a tick of its own when a
// switch flips, so a hidden one is flipped instead. It's out of sight, out of the tab order and unread by screen readers.

let label = null;

function hiddenSwitch() {
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  label = document.createElement("label");
  label.setAttribute("aria-hidden", "true");
  label.style.display = "none";
  label.append(input);
  // Its click stays its own: nothing else on the page may hear it as a tap.
  label.addEventListener("click", (event) => event.stopPropagation());
  document.body.append(label);
}

/** An iPhone only ticks for a call made inside a touch, so a tick from a dial still coasting is felt on other phones only. */
export function tick(strengthMs = 6) {
  if (typeof navigator === "undefined" || typeof document === "undefined") return;
  if (typeof navigator.vibrate === "function") {
    if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate(strengthMs);
    return;
  }
  if (!(navigator.maxTouchPoints > 0)) return;
  if (label === null) hiddenSwitch();
  label.click();
}
