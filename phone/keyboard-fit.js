// iOS keeps position:fixed and dvh sized to the full screen when the keyboard opens,
// so popups read the visible area from visualViewport and fit inside it.
const view = window.visualViewport;
if (view) {
  const root = document.documentElement.style;
  const fit = () => {
    root.setProperty("--seen-height", `${view.height}px`);
    root.setProperty("--seen-top", `${view.offsetTop}px`);
  };
  view.addEventListener("resize", fit);
  view.addEventListener("scroll", fit);
  fit();
}
