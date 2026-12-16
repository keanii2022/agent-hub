// A frosted glass sheet that rises over the glow: a title, Done, and a body.
// Phone: up from the bottom. Wide screens: a panel on the right.

export function make(tag, className = "", words = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (words !== "") made.textContent = words;
  return made;
}

/** `closed()` runs once each time the sheet goes away, by Done, Escape or the page. */
export function makeSheet(root, { id, title: words, closed }) {
  const title = make("h2", "glass-title", words);
  title.id = `${id}-title`;
  const sub = make("p", "glass-sub");
  const close = make("button", "glass-done", "Done");
  close.type = "button";
  const heading = make("div", "glass-heading");
  heading.append(title, sub);
  const top = make("header", "glass-top");
  top.append(heading, close);
  const body = make("div", "glass-body");
  const panel = make("div", "glass-panel");
  panel.append(top, body);
  root.classList.add("glass");
  root.replaceChildren(panel);
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", title.id);

  let open = false;

  function hide() {
    if (!open) return;
    open = false;
    root.hidden = true;
    closed();
  }
  close.addEventListener("click", hide);
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });
  // A tap on the dimmed space around the glass closes it too.
  root.addEventListener("click", (event) => {
    if (event.target === root) hide();
  });

  return {
    body,
    setTitle(main, under = "") {
      title.textContent = main;
      sub.textContent = under;
      sub.hidden = under === "";
    },
    open() {
      open = true;
      root.hidden = false;
      close.focus({ preventScroll: true });
    },
    hide,
    isOpen: () => open,
  };
}
