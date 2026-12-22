// iOS keeps a fixed panel under the keyboard. While a box in the panel is being typed in, lift the panel by
// what the keyboard covers and cap its height to what is left, so the box and the newest lines stay in view.
// Only while typing: a pinch zoom also moves the visual viewport, and that must not lift anything.

function typingIn(panel) {
  const field = document.activeElement;
  return field !== null && panel.contains(field) && field.matches("input, textarea, [contenteditable='true']");
}

/** Keeps `panel`'s --keyboard and --visible in step with the on-screen keyboard, for the panel's lifetime. */
export function liftOverKeyboard(panel) {
  const view = window.visualViewport;
  if (view === undefined || view === null) return;
  let fullHeight = view.height;
  const fit = () => {
    const typing = typingIn(panel);
    // iOS also slides the whole page up to reach a box near the bottom; the stage never scrolls, so slide it back
    // and lift the panel instead. Measured after that, the keyboard is whatever the visible part lost.
    if (typing && (window.scrollY !== 0 || view.offsetTop !== 0)) window.scrollTo(0, 0);
    // Newer iOS shrinks innerHeight along with the visible part, so compare against the height seen with no keyboard.
    if (!typing) fullHeight = view.height;
    const covered = typing ? Math.max(0, Math.max(fullHeight, document.documentElement.clientHeight) - view.height) : 0;
    // With the keyboard up the panel tucks its headings away (hall.css), so the chat keeps the room.
    panel.classList.toggle("typing", covered > 0);
    if (covered === 0) {
      panel.style.removeProperty("--keyboard");
      panel.style.removeProperty("--visible");
      return;
    }
    panel.style.setProperty("--keyboard", `${Math.round(covered)}px`);
    panel.style.setProperty("--visible", `${Math.round(view.height)}px`);
  };
  view.addEventListener("resize", fit);
  view.addEventListener("scroll", fit);
  panel.addEventListener("focusin", fit);
  // Focus moving between two boxes blurs one before it focuses the other: check after both have landed.
  panel.addEventListener("focusout", () => setTimeout(fit));
}
