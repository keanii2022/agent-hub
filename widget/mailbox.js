// The mailbox in front of each house. Clicking one opens the crew's latest
// letter about that project; opening it lowers the flag. "Send the bots" runs
// `npm run hub:mail` for that house once, and the card says the bots are out
// until the next letter lands. Which letter was last opened at each house is
// kept in localStorage, so the flags stay down across a refresh.

const LOOK_ID = "agent-hub-mailbox-look";
export const MAIL_OPENED_KEY = "agent-hub-mail-opened";

// The letter wears the chat panel's dark glass, so the two read as one family: a sans for the crew's
// words, mono for the labels, the village's lamp and sign colours for accents.
const SANS = `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif`;
const MONO = `ui-monospace, "SF Mono", Menlo, monospace`;
const LETTER_SIZE_PX = { largest: 13, smallest: 8.5, step: 0.5 };

function seeThrough(hex, alpha) {
  return `rgba(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")}, ${alpha})`;
}

function lookOf(palette) {
  const hairline = seeThrough("#ffffff", 0.09);
  return `
.agent-hub-letter {
  --letter-size: ${LETTER_SIZE_PX.largest}px;
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 2;
  isolation: isolate;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: min(78%, 340px);
  max-height: 92%;
  overflow: hidden;
  padding: 0.9em 1.1em 1em;
  border-radius: 14px;
  background:
    radial-gradient(120% 50% at 50% 0%, ${seeThrough("#ffffff", 0.06)}, transparent 60%),
    linear-gradient(180deg, ${seeThrough(palette.ink, 0.86)}, ${seeThrough("#06050c", 0.94)});
  -webkit-backdrop-filter: blur(22px) saturate(150%);
  backdrop-filter: blur(22px) saturate(150%);
  box-shadow: 0 24px 60px -16px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(0, 0, 0, 0.35), 0 0 48px -20px ${seeThrough(palette.cyan, 0.35)};
  color: ${palette.cream};
  font: 400 var(--letter-size)/1.45 ${SANS};
  -webkit-font-smoothing: antialiased;
  text-align: left;
  animation: agent-hub-letter-in 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.agent-hub-letter::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  padding: 1px;
  border-radius: inherit;
  background: linear-gradient(155deg, ${seeThrough(palette.cyan, 0.55)}, ${hairline} 30%, ${seeThrough("#ffffff", 0.04)} 65%, ${seeThrough(palette.pink, 0.4)});
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
  pointer-events: none;
}
@keyframes agent-hub-letter-in { from { opacity: 0; transform: translate(-50%, calc(-50% + 6px)) scale(0.99); } }
.agent-hub-letter[hidden] { display: none; }
.agent-hub-letter-top { position: relative; display: flex; align-items: baseline; gap: 0.5em; padding-bottom: 0.5em; border-bottom: 1px solid ${hairline}; }
.agent-hub-letter h2 { flex: 1; min-width: 0; margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font: 600 1.08em/1.3 ${SANS}; letter-spacing: -0.01em; color: ${palette.cream}; }
.agent-hub-letter-when { margin: 0; color: ${palette.mist}; font: 400 0.82em/1.4 ${MONO}; white-space: nowrap; }
.agent-hub-letter-what { margin: 0.6em 0 0; color: ${palette.cloud}; }
.agent-hub-letter h3 { margin: 0.7em 0 0.15em; font: 600 0.78em/1.3 ${MONO}; letter-spacing: 0.04em; text-transform: uppercase; color: ${palette.lamp}; }
.agent-hub-letter p { margin: 0; }
.agent-hub-letter ul { margin: 0; padding: 0; list-style: none; }
.agent-hub-letter li { position: relative; padding-left: 0.9em; color: ${palette.cloud}; }
.agent-hub-letter li::before { content: ""; position: absolute; left: 0.1em; top: 0.62em; width: 0.32em; height: 0.32em; border-radius: 50%; background: ${seeThrough(palette.cyan, 0.8)}; }
.agent-hub-letter-now { color: ${palette.cream}; font: 500 0.9em/1.45 ${MONO}; }
.agent-hub-letter button { border: 0; font: 600 0.85em/1.2 ${MONO}; cursor: pointer; }
.agent-hub-letter-close { align-self: center; padding: 0.15em 0.45em; border-radius: 999px; background: ${seeThrough("#ffffff", 0.08)}; color: ${palette.mist}; }
.agent-hub-letter-close:hover { color: ${palette.cream}; }
.agent-hub-letter-send { align-self: flex-start; margin: 0.9em 0 0; padding: 0.45em 0.95em; border-radius: 999px; background: ${palette.lamp}; color: ${palette.ink}; box-shadow: 0 0 18px -6px ${palette.lamp}; }
.agent-hub-letter-send[aria-disabled="true"] { background: ${seeThrough("#ffffff", 0.1)}; color: ${palette.mist}; box-shadow: none; cursor: progress; }
.agent-hub-letter button:focus-visible { outline: 2px solid ${palette.cyan}; outline-offset: 2px; }
`;
}

/**
 * The letter's size that fits its card without scrolling: the largest step that does, or the smallest one.
 * `overflowsAt(size)` lays the card out at that size and says whether it still spills.
 */
export function fittingLetterSize(overflowsAt, sizes = LETTER_SIZE_PX) {
  for (let size = sizes.largest; size > sizes.smallest; size -= sizes.step) {
    if (!overflowsAt(size)) return size;
  }
  return sizes.smallest;
}

function shellQuoted(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The whole shell command for one press: the widget's mail command, then the house's name as its one argument. */
export function mailCommandFor(mailCommand, project) {
  return `${mailCommand} ${shellQuoted(project)}`;
}

/** The `writtenAt` of the letter last opened at each house. A broken or missing record counts as none opened. */
export function loadMailOpened(storage) {
  try {
    const saved = JSON.parse(storage.getItem(MAIL_OPENED_KEY) ?? "{}");
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([, writtenAt]) => typeof writtenAt === "string"));
  } catch {
    return {};
  }
}

/** Remembers that the letter written at `writtenAt` has been opened at `project`'s house, and returns the whole record. */
export function markMailOpened(storage, project, writtenAt) {
  const opened = { ...loadMailOpened(storage), [project]: writtenAt };
  try {
    storage.setItem(MAIL_OPENED_KEY, JSON.stringify(opened));
  } catch {
    // Storage full or off: the flag still goes down until the widget reloads.
  }
  return opened;
}

/** "delivered 2 h ago", counted from the village's own moment so a frozen hub reads the same every time. */
export function deliveredWords(writtenAt, asOf) {
  const minutes = Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(writtenAt)) / 60_000));
  if (minutes < 1) return "delivered just now";
  if (minutes < 60) return `delivered ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `delivered ${hours} h ago`;
  return `delivered ${Math.floor(hours / 24)} d ago`;
}

const CARD_ITEMS_AT_MOST = 2;

function shortStep(step) {
  return step.split(/\s+(?:—|–|-|:)\s+|:\s+/)[0];
}

function firstFew(lines) {
  const shown = lines.slice(0, CARD_ITEMS_AT_MOST);
  return lines.length > shown.length ? [...shown, `and ${lines.length - shown.length} more`] : shown;
}

/** What the card shows of a letter, in order: a quick glance, so each list is cut short. A part with nothing in it is left out. */
export function letterSections(letter) {
  const progress = letter.total > 0 ? `${letter.done} of ${letter.total} done` : null;
  const now = [letter.now ? shortStep(letter.now) : null, progress].filter(Boolean).join(" · ");
  const sections = [
    { heading: null, lines: letter.what ? [letter.what] : [], isList: false },
    { heading: "You can", lines: (letter.youCan ?? []).slice(0, CARD_ITEMS_AT_MOST), isList: true },
    { heading: "Can't yet", lines: (letter.cantYet ?? []).slice(0, CARD_ITEMS_AT_MOST), isList: true },
    { heading: "Try", lines: firstFew((letter.waitingOnYou ?? []).map(shortStep)), isList: true },
    { heading: "Now", lines: now ? [now] : [], isList: false },
  ];
  return sections.filter((section) => Array.isArray(section.lines) && section.lines.length > 0);
}

export function mailboxesOf(news) {
  return typeof news === "object" && news !== null && Array.isArray(news.mailboxes) ? news.mailboxes : [];
}

/**
 * Builds a click spot over each mailbox inside `lens` and the letter card
 * inside `stage`. `onChange()` runs when a letter is opened, so the picture
 * redraws its flag. `opened()` is the record the picture reads its flags from.
 */
export function startMailboxes(lens, stage, village, { storage, onChange }) {
  const page = stage.ownerDocument;
  if (!page.getElementById(LOOK_ID)) {
    const look = page.createElement("style");
    look.id = LOOK_ID;
    look.textContent = lookOf(village.engine.palette);
    page.head.append(look);
  }
  const { SCREEN_WIDTH, SCREEN_HEIGHT } = village.engine;
  const card = page.createElement("div");
  card.className = "agent-hub-letter";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-labelledby", "agent-hub-letter-heading");
  card.hidden = true;
  stage.append(card);
  const view = page.defaultView;
  if (view?.ResizeObserver) new view.ResizeObserver(() => fit()).observe(stage);

  let opened = loadMailOpened(storage);
  let shown = { news: "loading", door: null, houses: [] };
  let spots = [];
  let spotsKey = "";
  let showSpots = false;
  let reading = null;
  // Each press, by house: the letter there when it was pressed, and whether its command has finished.
  const sending = new Map();

  function make(tag, className, text) {
    const made = page.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  }

  function mailboxOf(project) {
    return mailboxesOf(shown.news).find((box) => box.project === project) ?? null;
  }

  function botsAreOut(project) {
    return mailboxOf(project)?.fetching === true || sending.has(project);
  }

  function markRead(project, letter) {
    if (letter === null || opened[project] === letter.writtenAt) return;
    opened = markMailOpened(storage, project, letter.writtenAt);
    onChange();
  }

  function send(project) {
    if (shown.door?.mailCommand === undefined || botsAreOut(project)) return;
    sending.set(project, { writtenAt: mailboxOf(project)?.letter?.writtenAt ?? null, finished: false });
    render();
    Promise.resolve(shown.door.run(mailCommandFor(shown.door.mailCommand, project))).then(
      () => {
        const press = sending.get(project);
        if (press !== undefined) press.finished = true;
      },
      () => {
        sending.delete(project);
        render();
      },
    );
  }

  function render() {
    if (reading === null) return;
    const project = reading;
    const letter = mailboxOf(project)?.letter ?? null;
    const top = make("div", "agent-hub-letter-top");
    const heading = make("h2", null, project);
    heading.id = "agent-hub-letter-heading";
    const closeButton = make("button", "agent-hub-letter-close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close the letter");
    closeButton.addEventListener("click", () => close());
    const when = letter !== null && typeof shown.news === "object" ? make("p", "agent-hub-letter-when", deliveredWords(letter.writtenAt, shown.news.asOf)) : null;
    top.append(...[heading, when, closeButton].filter(Boolean));
    const parts = [top];
    if (letter === null) {
      parts.push(make("p", null, "The bots haven't delivered a letter here yet."));
    } else {
      for (const section of letterSections(letter)) {
        if (section.heading !== null) parts.push(make("h3", null, section.heading));
        if (section.isList) {
          const list = make("ul");
          list.append(...section.lines.map((line) => make("li", null, line)));
          parts.push(list);
        } else parts.push(...section.lines.map((line) => make("p", section.heading === "Now" ? "agent-hub-letter-now" : "agent-hub-letter-what", line)));
      }
    }
    const out = botsAreOut(project);
    const sendButton = make("button", "agent-hub-letter-send", out ? "The bots are out…" : "Send the bots");
    sendButton.type = "button";
    sendButton.setAttribute("aria-disabled", String(out));
    sendButton.addEventListener("click", () => send(project));
    parts.push(sendButton);
    card.replaceChildren(...parts);
    fit();
  }

  // The card grows with the letter up to the island's height, then the words shrink so it never scrolls.
  function fit() {
    if (reading === null || card.hidden) return;
    const size = fittingLetterSize((tried) => {
      card.style.setProperty("--letter-size", `${tried}px`);
      return card.scrollHeight > card.clientHeight + 1;
    });
    card.style.setProperty("--letter-size", `${size}px`);
  }

  function open(project) {
    reading = project;
    card.hidden = false;
    markRead(project, mailboxOf(project)?.letter ?? null);
    render();
    card.querySelector(".agent-hub-letter-send")?.focus({ preventScroll: true });
  }

  function close() {
    if (reading === null) return;
    const spot = spots.find((made) => made.dataset.project === reading);
    reading = null;
    card.hidden = true;
    card.replaceChildren();
    spot?.focus({ preventScroll: true });
  }

  function placeSpots() {
    const projects = new Set(mailboxesOf(shown.news).map((box) => box.project));
    const withMail = shown.houses.filter((house) => house.project !== null && projects.has(house.project));
    // Made again only when the street or its mail changed, so a focused spot keeps its focus across a refresh.
    const key = withMail.map((house) => `${house.project}@${house.doorstep.x},${house.doorstep.y}`).join("\n");
    if (key === spotsKey) return;
    spotsKey = key;
    for (const spot of spots) spot.remove();
    spots = withMail.map((house) => {
      const area = village.delivery.mailboxBoundsOf(house);
      const spot = make("button", "agent-hub-spot");
      spot.type = "button";
      spot.dataset.project = house.project;
      spot.style.left = `${(area.x / SCREEN_WIDTH) * 100}%`;
      spot.style.top = `${(area.y / SCREEN_HEIGHT) * 100}%`;
      spot.style.width = `${(area.width / SCREEN_WIDTH) * 100}%`;
      spot.style.height = `${(area.height / SCREEN_HEIGHT) * 100}%`;
      spot.setAttribute("aria-label", `${house.project}'s mailbox`);
      spot.setAttribute("aria-haspopup", "dialog");
      spot.hidden = !showSpots;
      spot.addEventListener("click", () => open(house.project));
      return spot;
    });
    // Last in the lens, so a mailbox is on top of the house spot behind it.
    lens.append(...spots);
  }

  function closeOnEscape(event) {
    if (event.key !== "Escape" || reading === null) return;
    // Heard before the close look's own Esc, so Esc shuts the letter first.
    event.stopImmediatePropagation();
    close();
  }

  function closeOnClickAway(event) {
    if (reading !== null && !card.contains(event.target) && !spots.includes(event.target)) close();
  }

  page.addEventListener("keydown", closeOnEscape, true);
  page.addEventListener("pointerdown", closeOnClickAway);

  return {
    show(news, door, houses) {
      shown = { news, door: door ?? null, houses };
      for (const [project, press] of sending) {
        const letter = mailboxOf(project)?.letter ?? null;
        if ((letter?.writtenAt ?? null) !== press.writtenAt || press.finished) sending.delete(project);
      }
      placeSpots();
      if (reading !== null && !spots.some((spot) => spot.dataset.project === reading)) close();
      if (reading !== null) {
        // A letter landing while the card is open is read right there.
        markRead(reading, mailboxOf(reading)?.letter ?? null);
        render();
      }
    },
    showSpots(show) {
      showSpots = show;
      for (const spot of spots) spot.hidden = !show;
    },
    opened: () => opened,
    stop() {
      page.removeEventListener("keydown", closeOnEscape, true);
      page.removeEventListener("pointerdown", closeOnClickAway);
    },
  };
}
