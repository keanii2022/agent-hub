// The mailbox in front of each house. Clicking one opens the crew's latest
// letter about that project; opening it lowers the flag. "Send the bots" runs
// `npm run hub:mail` for that house once, and the card says the bots are out
// until the next letter lands. Which letter was last opened at each house is
// kept in localStorage, so the flags stay down across a refresh.

const LOOK_ID = "agent-hub-mailbox-look";
export const MAIL_OPENED_KEY = "agent-hub-mail-opened";

// The letter is airmail from the crew: the chat panel's dark glass with a striped airmail edge, a stamp,
// and one village colour per section. It pops out of the mailbox, so the animations start at that point.
const SANS = `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif`;
const MONO = `ui-monospace, "SF Mono", Menlo, monospace`;
const LETTER_SIZE_PX = { largest: 13, smallest: 8.5, step: 0.5 };
const SECTION_LOOKS = {
  "You can": { tone: "lime", mark: "✓" },
  "Can't yet": { tone: "pink", mark: "✕" },
  "Your turn": { tone: "lamp", mark: "→" },
  Now: { tone: "cyan", mark: "●" },
};
const OPENING_MS = 1800;
// Narrow first so more of the village shows; wider only when the words would get too small to read.
const LETTER_WIDTHS = ["min(64%, 300px)", "min(82%, 380px)", "calc(100% - 12px)"];
// Judged on screen: the widget is drawn scaled up, so a small letter size can still read large.
const COMFORTABLE_ON_SCREEN_PX = 12.5;
const CLOSING_MS = 200;

function seeThrough(hex, alpha) {
  return `rgba(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")}, ${alpha})`;
}

function lookOf(palette) {
  const hairline = seeThrough("#ffffff", 0.09);
  const tones = Object.values(SECTION_LOOKS)
    .map(({ tone }) => `.agent-hub-letter [data-tone="${tone}"] { --tone: ${palette[tone]}; }`)
    .join("\n");
  return `
.agent-hub-letter {
  --letter-size: ${LETTER_SIZE_PX.largest}px;
  --tone: ${palette.cyan};
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 2;
  isolation: isolate;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: min(64%, 300px);
  max-height: calc(100% - 12px);
  overflow: hidden;
  padding: 1.25em 1em 0.95em;
  border-radius: 14px;
  background:
    radial-gradient(130% 55% at 0% 0%, ${seeThrough(palette.pink, 0.16)}, transparent 55%),
    radial-gradient(120% 55% at 100% 100%, ${seeThrough(palette.cyan, 0.13)}, transparent 60%),
    linear-gradient(180deg, ${seeThrough(palette.night, 0.9)}, ${seeThrough("#06050c", 0.95)});
  -webkit-backdrop-filter: blur(22px) saturate(150%);
  backdrop-filter: blur(22px) saturate(150%);
  box-shadow: 0 24px 60px -16px rgba(0, 0, 0, 0.8), 0 0 0 1px rgba(0, 0, 0, 0.4), 0 0 40px -14px ${seeThrough(palette.pink, 0.45)};
  color: ${palette.cream};
  font: 400 var(--letter-size)/1.42 ${SANS};
  -webkit-font-smoothing: antialiased;
  text-align: left;
}
.agent-hub-letter[hidden] { display: none; }
.agent-hub-letter::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  padding: 1px;
  border-radius: inherit;
  background: linear-gradient(135deg, ${seeThrough(palette.cyan, 0.7)}, ${hairline} 25%, ${seeThrough(palette.pink, 0.6)} 50%, ${hairline} 75%, ${seeThrough(palette.lamp, 0.6)}) 0 0 / 300% 300%;
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
  pointer-events: none;
  animation: agent-hub-letter-rim 7s ease-in-out infinite alternate;
}
.agent-hub-letter::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 5px;
  background: repeating-linear-gradient(-45deg, ${palette.pink} 0 7px, ${palette.cream} 7px 10px, ${palette.cyan} 10px 17px, ${palette.cream} 17px 20px);
  opacity: 0.9;
  animation: agent-hub-letter-airmail 3s linear infinite;
  pointer-events: none;
}
.agent-hub-letter-top { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 0.7em; padding-bottom: 0.6em; border-bottom: 1px dashed ${seeThrough("#ffffff", 0.14)}; }
.agent-hub-letter-stamp {
  display: grid;
  place-items: center;
  width: 2.1em;
  height: 2.4em;
  margin: 0.2em 0.15em;
  border: 2px solid ${palette.ink};
  border-radius: 2px;
  outline: 2px dashed ${palette.lamp};
  outline-offset: 1px;
  background: linear-gradient(160deg, ${palette.lamp}, ${palette.sunset});
  color: ${palette.ink};
  font: 800 1.1em/1 ${MONO};
  transform: rotate(-7deg);
  box-shadow: 0 0 16px -4px ${seeThrough(palette.lamp, 0.7)};
}
.agent-hub-letter-title { min-width: 0; }
.agent-hub-letter h2 { margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font: 700 1.12em/1.25 ${SANS}; letter-spacing: -0.01em; color: ${palette.cream}; }
.agent-hub-letter-when { margin: 0.1em 0 0; color: ${palette.mist}; font: 400 0.78em/1.3 ${MONO}; white-space: nowrap; }
.agent-hub-letter-what { margin: 0.65em 0 0; color: ${palette.cloud}; font-size: 1.02em; }
.agent-hub-letter p { margin: 0; }
.agent-hub-letter-section { margin-top: 0.7em; }
${tones}
.agent-hub-letter h3 {
  display: inline-flex;
  align-items: center;
  gap: 0.45em;
  margin: 0 0 0.3em;
  padding: 0.2em 0.65em 0.2em 0.5em;
  border: 1px solid color-mix(in srgb, var(--tone) 35%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--tone) 14%, transparent);
  color: var(--tone);
  font: 600 0.74em/1.2 ${MONO};
  letter-spacing: 0.06em;
  text-transform: uppercase;
  text-shadow: 0 0 10px color-mix(in srgb, var(--tone) 60%, transparent);
}
.agent-hub-letter ul { margin: 0; padding: 0; list-style: none; }
.agent-hub-letter li { position: relative; padding-left: 1em; color: ${palette.cloud}; }
.agent-hub-letter li::before { content: ""; position: absolute; left: 0.2em; top: 0.6em; width: 0.36em; height: 0.36em; border-radius: 2px; background: var(--tone); box-shadow: 0 0 8px var(--tone); transform: rotate(45deg); }
.agent-hub-letter-now-block { margin-top: 0.75em; padding: 0.55em 0.7em 0.65em; border: 1px solid color-mix(in srgb, var(--tone) 25%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--tone) 7%, transparent); }
.agent-hub-letter-now { color: ${palette.cream}; font: 500 0.9em/1.4 ${MONO}; }
.agent-hub-letter-progress { display: flex; align-items: center; gap: 0.6em; margin-top: 0.4em; }
.agent-hub-letter-bar {
  position: relative;
  flex: 1;
  height: 0.55em;
  overflow: hidden;
  border-radius: 2px;
  background: ${seeThrough("#ffffff", 0.08)};
  -webkit-mask: repeating-linear-gradient(90deg, #000 0 5px, transparent 5px 7px);
  mask: repeating-linear-gradient(90deg, #000 0 5px, transparent 5px 7px);
}
.agent-hub-letter-fill { position: absolute; inset: 0 auto 0 0; width: var(--done); background: linear-gradient(90deg, ${palette.cyan}, ${palette.lime}); box-shadow: 0 0 10px ${palette.cyan}; }
.agent-hub-letter-count { color: ${palette.mist}; font: 500 0.78em/1 ${MONO}; white-space: nowrap; }
.agent-hub-letter button { border: 0; cursor: pointer; }
.agent-hub-letter-close { width: 1.7em; height: 1.7em; padding: 0; border-radius: 50%; background: ${seeThrough("#ffffff", 0.08)}; color: ${palette.mist}; font: 600 0.95em/1 ${MONO}; transition: background 120ms, color 120ms, transform 160ms; }
.agent-hub-letter-close:hover { background: ${seeThrough("#ffffff", 0.16)}; color: ${palette.cream}; transform: rotate(90deg); }
.agent-hub-letter-send {
  align-self: flex-start;
  margin: 0.9em 0 0;
  padding: 0.5em 1em;
  border-radius: 999px;
  background: linear-gradient(180deg, ${palette.lamp}, ${palette.peach});
  color: ${palette.ink};
  font: 700 0.85em/1.2 ${MONO};
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 0 18px -6px ${palette.lamp};
  transition: transform 120ms, filter 120ms;
  animation: agent-hub-letter-glow 2.6s ease-in-out infinite;
}
.agent-hub-letter-send:hover { transform: translateY(-1px); filter: brightness(1.08); }
.agent-hub-letter-send[aria-disabled="true"] {
  background: repeating-linear-gradient(-45deg, ${seeThrough("#ffffff", 0.12)} 0 6px, ${seeThrough("#ffffff", 0.05)} 6px 12px) 0 0 / 34px 34px;
  color: ${palette.mist};
  box-shadow: none;
  cursor: progress;
  animation: agent-hub-letter-busy 0.9s linear infinite;
}
.agent-hub-letter button:focus-visible { outline: 2px solid ${palette.cyan}; outline-offset: 2px; }
.agent-hub-letter.is-opening { animation: agent-hub-letter-unfold 460ms cubic-bezier(0.34, 1.5, 0.64, 1) 240ms both; }
.agent-hub-letter.is-opening .agent-hub-letter-rise { animation: agent-hub-letter-rise 340ms cubic-bezier(0.2, 0.8, 0.2, 1) calc(480ms + var(--i) * 60ms) both; }
.agent-hub-letter.is-opening .agent-hub-letter-stamp { animation: agent-hub-letter-thunk 380ms cubic-bezier(0.34, 1.6, 0.64, 1) 640ms both; }
.agent-hub-letter.is-opening .agent-hub-letter-fill { animation: agent-hub-letter-fill 1s cubic-bezier(0.2, 0.8, 0.2, 1) 900ms both; }
.agent-hub-letter.is-closing { animation: agent-hub-letter-fold ${CLOSING_MS}ms ease-in forwards; }
@keyframes agent-hub-letter-unfold { from { opacity: 0; transform: scale(0.12) rotate(-6deg); } 50% { opacity: 1; } to { transform: none; } }
@keyframes agent-hub-letter-fold { to { opacity: 0; transform: scale(0.15) rotate(4deg); } }
@keyframes agent-hub-letter-rise { from { opacity: 0; transform: translateY(7px); } }
@keyframes agent-hub-letter-thunk { from { opacity: 0; transform: scale(2.2) rotate(-24deg); } to { transform: rotate(-7deg); } }
@keyframes agent-hub-letter-fill { from { width: 0; } }
@keyframes agent-hub-letter-rim { to { background-position: 100% 100%; } }
@keyframes agent-hub-letter-airmail { to { background-position: 40px 0; } }
@keyframes agent-hub-letter-glow { 50% { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 0 26px -4px ${palette.lamp}; } }
@keyframes agent-hub-letter-busy { to { background-position: 34px 0; } }
.agent-hub-envelope {
  position: absolute;
  z-index: 3;
  width: 18px;
  height: 12px;
  margin: -6px 0 0 -9px;
  border-radius: 2px;
  background: ${palette.cream};
  box-shadow: 0 0 12px ${seeThrough(palette.lamp, 0.8)};
  pointer-events: none;
  animation: agent-hub-envelope-pop 640ms cubic-bezier(0.3, 0.7, 0.3, 1) both;
}
.agent-hub-envelope::before { content: ""; position: absolute; inset: 0 0 35% 0; background: ${palette.sand}; clip-path: polygon(0 0, 100% 0, 50% 100%); transform-origin: top; animation: agent-hub-envelope-flap 640ms ease-in-out both; }
.agent-hub-envelope::after { content: ""; position: absolute; left: 50%; top: 45%; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%; background: ${palette.pink}; }
@keyframes agent-hub-envelope-pop {
  from { opacity: 0; transform: translateY(4px) scale(0.4); }
  20% { opacity: 1; }
  55% { transform: translateY(-20px) scale(1.25) rotate(-10deg); }
  80% { opacity: 1; }
  to { opacity: 0; transform: translateY(-16px) scale(1.8) rotate(0); }
}
@keyframes agent-hub-envelope-flap { 0%, 45% { transform: none; } to { transform: scaleY(-1); } }
@media (prefers-reduced-motion: reduce) {
  .agent-hub-letter, .agent-hub-letter::before, .agent-hub-letter::after, .agent-hub-letter * { animation: none !important; }
  .agent-hub-envelope { display: none; }
}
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
  const progress = letter.total > 0 ? { done: letter.done, total: letter.total } : null;
  const sections = [
    { heading: null, lines: letter.what ? [letter.what] : [], isList: false },
    { heading: "You can", lines: (letter.youCan ?? []).slice(0, CARD_ITEMS_AT_MOST), isList: true },
    { heading: "Can't yet", lines: (letter.cantYet ?? []).slice(0, CARD_ITEMS_AT_MOST), isList: true },
    { heading: "Your turn", lines: firstFew((letter.waitingOnYou ?? []).map(shortStep)), isList: true },
    { heading: "Now", lines: letter.now ? [shortStep(letter.now)] : [], isList: false, progress },
  ];
  return sections.filter((section) => section.lines.length > 0 || (section.progress ?? null) !== null);
}

export function mailboxesOf(news) {
  return typeof news === "object" && news !== null && Array.isArray(news.mailboxes) ? news.mailboxes : [];
}

/**
 * Builds a click spot over each mailbox inside `lens` and the letter card
 * inside `stage`. `onChange()` runs when a letter is opened, so the picture
 * redraws its flag. `opened()` is the record the picture reads its flags from.
 */
export function startMailboxes(lens, stage, village, { storage, onChange, onOpen = () => {} }) {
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
  const watcher = view?.ResizeObserver ? new view.ResizeObserver(() => fit()) : null;
  watcher?.observe(stage);

  let opened = loadMailOpened(storage);
  let shown = { news: "loading", door: null, houses: [] };
  let spots = [];
  let spotsKey = "";
  let showSpots = false;
  let reading = null;
  let opening;
  let closing;
  const areas = new Map();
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
    const stamp = make("span", "agent-hub-letter-stamp", project.slice(0, 1).toUpperCase());
    stamp.setAttribute("aria-hidden", "true");
    const title = make("div", "agent-hub-letter-title");
    const heading = make("h2", null, project);
    heading.id = "agent-hub-letter-heading";
    const closeButton = make("button", "agent-hub-letter-close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close the letter");
    closeButton.addEventListener("click", () => close());
    const when = letter !== null && typeof shown.news === "object" ? make("p", "agent-hub-letter-when", deliveredWords(letter.writtenAt, shown.news.asOf)) : null;
    title.append(...[heading, when].filter(Boolean));
    top.append(stamp, title, closeButton);
    const parts = [top];
    if (letter === null) {
      parts.push(make("p", "agent-hub-letter-what", "The bots haven't delivered a letter here yet."));
    } else {
      for (const section of letterSections(letter)) parts.push(sectionOf(section));
    }
    const out = botsAreOut(project);
    const sendButton = make("button", "agent-hub-letter-send", out ? "The bots are out…" : "Send the bots");
    sendButton.type = "button";
    sendButton.setAttribute("aria-disabled", String(out));
    sendButton.addEventListener("click", () => send(project));
    parts.push(sendButton);
    parts.forEach((part, at) => {
      part.classList.add("agent-hub-letter-rise");
      part.style.setProperty("--i", String(at));
    });
    card.replaceChildren(...parts);
    fit();
  }

  function sectionOf(section) {
    if (section.heading === null) return make("p", "agent-hub-letter-what", section.lines.join(" "));
    const look = SECTION_LOOKS[section.heading];
    const block = make("div", section.progress === undefined ? "agent-hub-letter-section" : "agent-hub-letter-section agent-hub-letter-now-block");
    block.dataset.tone = look.tone;
    const label = make("h3");
    const mark = make("span", null, look.mark);
    mark.setAttribute("aria-hidden", "true");
    label.append(mark, section.heading);
    block.append(label);
    if (section.isList) {
      const list = make("ul");
      list.append(...section.lines.map((line) => make("li", null, line)));
      block.append(list);
    } else block.append(...section.lines.map((line) => make("p", "agent-hub-letter-now", line)));
    if (section.progress) {
      const { done, total } = section.progress;
      const row = make("div", "agent-hub-letter-progress");
      const bar = make("div", "agent-hub-letter-bar");
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", `${done} of ${total} steps done`);
      const fill = make("div", "agent-hub-letter-fill");
      fill.style.setProperty("--done", `${Math.round((Math.min(done, total) / total) * 100)}%`);
      bar.append(fill);
      row.append(bar, make("span", "agent-hub-letter-count", `${done}/${total}`));
      block.append(row);
    }
    return block;
  }

  // The card grows with the letter up to the island's height, then the words shrink so it never scrolls.
  function fit() {
    if (reading === null || card.hidden) return;
    const scale = stage.offsetWidth > 0 ? stage.getBoundingClientRect().width / stage.offsetWidth : 1;
    let size = LETTER_SIZE_PX.smallest;
    for (const width of LETTER_WIDTHS) {
      card.style.width = width;
      const overflowsAt = (tried) => {
        card.style.setProperty("--letter-size", `${tried}px`);
        return card.scrollHeight > card.clientHeight + 1;
      };
      size = fittingLetterSize(overflowsAt);
      if (size * scale >= COMFORTABLE_ON_SCREEN_PX && !overflowsAt(size)) break;
    }
    card.style.setProperty("--letter-size", `${size}px`);
    place();
  }

  // The mailbox's middle in the stage's own pixels, read through the lens so the camera's zoom and pan
  // count. The widget is drawn scaled up, so on-screen sizes are divided back down to the stage's.
  function mailboxPoint() {
    const area = areas.get(reading);
    const stageBox = stage.getBoundingClientRect();
    const lensBox = lens.getBoundingClientRect();
    const middle = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 };
    if (area === undefined || lensBox.width === 0 || stage.offsetWidth === 0) return middle;
    const scale = stageBox.width / stage.offsetWidth;
    return {
      x: (lensBox.left - stageBox.left + ((area.x + area.width / 2) / SCREEN_WIDTH) * lensBox.width) / scale,
      y: (lensBox.top - stageBox.top + ((area.y + area.height / 2) / SCREEN_HEIGHT) * lensBox.height) / scale,
    };
  }

  // Beside the mailbox, on whichever side has room, kept inside the island; it unfolds from the mailbox.
  function place() {
    if (reading === null) return;
    const room = 6;
    const gap = 14;
    const { clientWidth: stageWidth, clientHeight: stageHeight } = stage;
    const { offsetWidth: width, offsetHeight: height } = card;
    const point = mailboxPoint();
    const within = (value, most) => Math.max(room, Math.min(value, most - room));
    let left = point.x + gap;
    if (left + width > stageWidth - room) left = point.x - gap - width;
    left = within(left, stageWidth - width);
    const top = within(point.y - height * 0.3, stageHeight - height);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    card.style.transformOrigin = `${point.x - left}px ${point.y - top}px`;
  }

  function popEnvelope() {
    const point = mailboxPoint();
    const envelope = make("div", "agent-hub-envelope");
    envelope.style.left = `${point.x}px`;
    envelope.style.top = `${point.y}px`;
    stage.append(envelope);
    view?.setTimeout(() => envelope.remove(), 700);
  }

  function open(project) {
    onOpen();
    view?.clearTimeout(closing);
    view?.clearTimeout(opening);
    reading = project;
    card.hidden = false;
    card.classList.remove("is-closing", "is-opening");
    void card.offsetWidth;
    card.classList.add("is-opening");
    opening = view?.setTimeout(() => card.classList.remove("is-opening"), OPENING_MS);
    markRead(project, mailboxOf(project)?.letter ?? null);
    render();
    popEnvelope();
    card.querySelector(".agent-hub-letter-send")?.focus({ preventScroll: true });
  }

  function close() {
    if (reading === null) return;
    const spot = spots.find((made) => made.dataset.project === reading);
    reading = null;
    view?.clearTimeout(opening);
    card.classList.remove("is-opening");
    card.classList.add("is-closing");
    const fold = () => {
      card.classList.remove("is-closing");
      card.hidden = true;
      card.replaceChildren();
    };
    if (view === null || view === undefined) fold();
    else closing = view.setTimeout(fold, CLOSING_MS);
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
    areas.clear();
    spots = withMail.map((house) => {
      const area = village.delivery.mailboxBoundsOf(house);
      areas.set(house.project, area);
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
      watcher?.disconnect();
      view?.clearTimeout(opening);
      view?.clearTimeout(closing);
      for (const envelope of stage.querySelectorAll(".agent-hub-envelope")) envelope.remove();
      for (const spot of spots) spot.remove();
      card.remove();
    },
  };
}
