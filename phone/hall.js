// Step 77b: the community hall on the phone. One group chat with the whole
// crew, not tied to a house: a crew strip to @name someone, bubbles that show
// each member's robot, name and role, the "Landed on" card, and the hall's
// actions (keep, idea, topics, Terminal). The street's hall house opens it.

import { crew, engine, plaza } from "/village/index.js";
import { colourNameFor, ideaStartOf, isHallRead, mentionPartsOf, turnLookOf, withMention } from "/phone/hall-look.js";

const ANSWERING_EVERY_MS = 1000;
const QUIET_EVERY_MS = 5000;
const HOLD_MS = 600;
const HOLD_SLACK_PX = 10;
const TOAST_MS = 1600;
const NEWEST_SLACK_PX = 24;
const FIELD_MOST_PX = 6 * 20;
const FACE_SIZE = { width: 32, height: 40, feetX: 16, feetY: 36 };
const CANT_REACH_WORDS = "The phone couldn't reach the hub.";
const NO_HALL_WORDS = "The hall isn't open on this hub yet.";
const NO_TERMINAL_WORDS = "This hub can't open the hall in Terminal yet.";

const palette = engine.palette;
const $ = (id) => document.getElementById(id);
const faces = new Map();

/** A crew member's robot head and shoulders in their colour, drawn once per colour by the village's own crew drawing. */
function faceUrlOf(colourName) {
  if (faces.has(colourName)) return faces.get(colourName);
  const { width, height, feetX, feetY } = FACE_SIZE;
  const surface = engine.createSurface(width, height);
  crew.drawCrewFigure(surface, {
    name: "hall",
    facing: "down",
    stride: null,
    look: { stripe: colourName, bulb: colourName, isWornOut: false, tiredness: "fresh" },
    task: null,
    msIntoTask: 0,
    at: { x: feetX, y: feetY },
    depthY: 0,
    ladder: null,
  });
  let top = height;
  let bottom = -1;
  let left = width;
  let right = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (surface.pixels[(y * width + x) * 4 + 3] === 0) continue;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  const canvas = document.createElement("canvas");
  const across = Math.max(1, right - left + 1);
  const down = Math.max(1, Math.min(bottom - top + 1, Math.ceil((bottom - top + 1) * 0.55)));
  canvas.width = across;
  canvas.height = down;
  canvas.getContext("2d").putImageData(new ImageData(surface.pixels, width, height), -left, -top, left, top, across, down);
  const url = canvas.toDataURL();
  faces.set(colourName, url);
  return url;
}

function face(agent) {
  const picture = document.createElement("img");
  picture.className = "hall-face";
  picture.alt = "";
  picture.src = faceUrlOf(colourNameFor(agent, plaza.plazaLayout.cottages));
  return picture;
}

const colourOf = (agent) => palette[colourNameFor(agent, plaza.plazaLayout.cottages)];

/**
 * Starts the hall screen. `api(path, body, { raw })` talks to the phone
 * server; `lost(problem, said)` handles an unpaired or locked phone (true when
 * it did); `back()` leaves for the street.
 */
export function startHall({ api, lost, back, replyNodes, iconButton, showTitle, moreGlyph }) {
  const screen = $("hall");
  const log = $("hall-log");
  const field = $("hall-field");
  const said = $("hall-said");
  const menu = $("hall-menu");
  const more = $("hall-more");
  const panel = $("hall-panel");
  const mentions = $("hall-mentions");
  const at = $("hall-at");
  const terminalButton = menu.querySelector('[data-do="terminal"]');

  let opened = false;
  let timer = 0;
  let read = null;
  let shownTurns = "";
  let shownRoster = "";
  let panelYes = null;
  let busy = false;

  iconButton($("hall-back"), "send", "Back to the street");
  $("hall-back").addEventListener("click", back);
  iconButton($("hall-send"), "send", "Send to the hall");
  iconButton($("hall-stop"), "stop", "Stop the crew");
  iconButton(more, moreGlyph(), "Hall actions");
  showTitle($("hall-name"), "Community hall");

  const pops = document.createElement("div");
  pops.className = "game-pops";
  pops.setAttribute("aria-live", "polite");
  document.body.append(pops);
  function toast(words) {
    const each = document.createElement("p");
    each.className = "game-pop";
    each.dataset.tone = "save";
    each.textContent = words;
    pops.append(each);
    // Timed, not animationend: with reduced motion there is no animation to end.
    setTimeout(() => each.remove(), TOAST_MS);
  }

  function say(words) {
    if (said.textContent !== words) said.textContent = words;
  }

  // ---- reading the hall: every second while the crew talks, now and then otherwise

  function pollAgain() {
    clearTimeout(timer);
    if (!opened) return;
    const every = read?.answering ? ANSWERING_EVERY_MS : QUIET_EVERY_MS;
    timer = setTimeout(step, document.hidden ? every * 3 : every);
  }

  async function step() {
    clearTimeout(timer);
    try {
      const answer = await api("hall");
      if (!opened) return;
      if (isHallRead(answer)) {
        showRead(answer);
        if (said.textContent === CANT_REACH_WORDS || said.textContent === NO_HALL_WORDS) say("");
      } else say(NO_HALL_WORDS);
    } catch (problem) {
      if (lost(problem, said)) return;
    }
    pollAgain();
  }

  function showRead(answer) {
    read = answer;
    $("hall-topic").textContent = answer.topic.title;
    showRoster(answer.roster);
    showTurns(answer);
    const talking = answer.answering === true;
    $("hall-talking").hidden = !talking;
    $("hall-stop").hidden = !talking;
    screen.dataset.answering = talking ? "yes" : "no";
  }

  // ---- the crew strip and the @ list

  function holdToShowRole(button, member) {
    let hold = null;
    let held = false;
    const cancel = () => {
      if (hold !== null) clearTimeout(hold.timer);
      hold = null;
    };
    button.addEventListener("pointerdown", (event) => {
      cancel();
      held = false;
      hold = {
        x: event.clientX,
        y: event.clientY,
        timer: setTimeout(() => {
          hold = null;
          held = true;
          say(`${member.name}: ${member.role}`);
        }, HOLD_MS),
      };
    });
    button.addEventListener("pointermove", (event) => {
      if (hold !== null && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_SLACK_PX) cancel();
    });
    for (const name of ["pointerup", "pointercancel", "pointerleave"]) button.addEventListener(name, cancel);
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      if (!held) return;
      held = false;
      event.stopImmediatePropagation();
    });
  }

  function mention(name) {
    field.value = withMention(field.value, name);
    fitField();
    showMentions(false);
    field.focus();
  }

  function memberButton(member, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.title = member.role;
    button.style.setProperty("--agent-colour", colourOf(member.agent));
    const name = document.createElement("span");
    name.className = "hall-member-name";
    name.textContent = member.name;
    button.append(face(member.agent), name);
    if (className === "hall-pick") {
      const role = document.createElement("span");
      role.className = "hall-role";
      role.textContent = member.role;
      button.append(role);
    }
    button.addEventListener("click", () => mention(member.name));
    return button;
  }

  function showRoster(roster) {
    const written = JSON.stringify(roster);
    if (written === shownRoster) return;
    shownRoster = written;
    $("hall-crew").replaceChildren(
      ...roster.map((member) => {
        const item = document.createElement("li");
        const button = memberButton(member, "hall-member");
        holdToShowRole(button, member);
        item.append(button);
        return item;
      }),
    );
    mentions.replaceChildren(...roster.map((member) => memberButton(member, "hall-pick")));
  }

  function showMentions(open) {
    mentions.hidden = !open || (read?.roster.length ?? 0) === 0;
    at.setAttribute("aria-expanded", String(!mentions.hidden));
  }
  at.addEventListener("click", () => showMentions(mentions.hidden));

  // ---- the talk

  function youNodes(text, roster) {
    return text.split("\n").map((line) => {
      const row = document.createElement("p");
      for (const part of mentionPartsOf(line, roster)) {
        if (part.agent === undefined) row.append(part.text);
        else {
          const tag = document.createElement("span");
          tag.className = "mention";
          tag.textContent = part.text;
          row.append(tag);
        }
      }
      return row;
    });
  }

  function turnItem(turn, roster) {
    const look = turnLookOf(turn, roster);
    const item = document.createElement("li");
    if (look.kind === "landed") {
      item.className = "hall-landed";
      const label = document.createElement("strong");
      label.textContent = "Landed on:";
      const words = document.createElement("p");
      words.append(label, look.text.slice(label.textContent.length));
      item.append(words);
      return item;
    }
    if (look.kind === "you") {
      item.className = "turn you";
      item.append(...youNodes(look.text, roster));
      return item;
    }
    item.className = "turn agent hall-turn";
    item.style.setProperty("--agent-colour", colourOf(turn.agent));
    const who = document.createElement("div");
    who.className = "hall-who";
    const name = document.createElement("strong");
    name.className = "hall-name";
    name.textContent = look.name;
    who.append(face(turn.agent), name);
    if (look.role !== null) {
      const role = document.createElement("span");
      role.className = "hall-role";
      role.textContent = look.role;
      who.append(role);
    }
    const body = document.createElement("div");
    body.className = "reply";
    body.append(...replyNodes(look.text));
    item.append(who, body);
    return item;
  }

  function showTurns(answer) {
    const written = JSON.stringify([answer.topic.id, answer.turns, answer.roster]);
    if (written === shownTurns) return;
    const firstShow = shownTurns === "";
    shownTurns = written;
    const atNewest = log.scrollHeight - log.scrollTop - log.clientHeight <= NEWEST_SLACK_PX;
    const items = answer.turns.map((turn) => turnItem(turn, answer.roster));
    if (items.length === 0) {
      const empty = document.createElement("li");
      empty.className = "note";
      empty.textContent = "Nobody's said anything yet. Ask the crew something.";
      items.push(empty);
    }
    log.replaceChildren(...items);
    if (firstShow || atNewest) log.scrollTop = log.scrollHeight;
  }

  // ---- sending

  function fitField() {
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, FIELD_MOST_PX)}px`;
  }

  async function send() {
    const text = field.value;
    if (text.trim() === "" || busy) return;
    busy = true;
    const outcome = await api("hall/send", { text }).catch(() => null);
    busy = false;
    if (outcome?.sent === true) {
      field.value = "";
      fitField();
      say("");
      log.scrollTop = log.scrollHeight;
    } else say(outcome?.reason ?? CANT_REACH_WORDS);
    step();
  }

  $("hall-composer").addEventListener("submit", (event) => {
    event.preventDefault();
    send();
  });
  // The keyboard's key says "send", so Enter sends; Shift+Enter still starts a new line.
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    send();
  });
  field.addEventListener("input", fitField);
  $("hall-stop").addEventListener("click", async () => {
    await api("hall/stop", {}).catch(() => null);
    step();
  });

  // ---- the actions menu and its panel

  const setMenu = (open) => {
    menu.hidden = !open;
    more.setAttribute("aria-expanded", String(open));
  };
  more.addEventListener("click", () => setMenu(menu.hidden));
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !event.target.closest("#hall .more")) setMenu(false);
    if (!mentions.hidden && !event.target.closest("#hall-mentions, #hall-at")) showMentions(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !opened) return;
    if (!menu.hidden) {
      setMenu(false);
      more.focus();
    } else if (!panel.hidden) closePanel();
    else if (!mentions.hidden) showMentions(false);
  });

  function openPanel(title, { idea = null, topics = null, yes = null, yesWords = "" }) {
    panel.querySelector(".hall-panel-title").textContent = title;
    panel.setAttribute("aria-label", title);
    const ideaField = $("hall-idea");
    ideaField.hidden = idea === null;
    if (idea !== null) ideaField.value = idea;
    const list = panel.querySelector(".hall-topics");
    list.hidden = topics === null;
    list.replaceChildren(...(topics ?? []));
    const yesButton = panel.querySelector(".yes");
    yesButton.hidden = yes === null;
    yesButton.textContent = yesWords;
    panelYes = yes;
    panel.hidden = false;
    (idea !== null ? ideaField : (list.querySelector("button") ?? panel.querySelector(".no"))).focus();
  }

  function closePanel() {
    panel.hidden = true;
    panelYes = null;
  }
  panel.querySelector(".no").addEventListener("click", closePanel);
  panel.querySelector(".yes").addEventListener("click", () => panelYes?.());

  async function keep() {
    const outcome = await api("hall/keep", {}).catch(() => null);
    if (outcome?.kept !== true) return say(outcome?.reason ?? CANT_REACH_WORDS);
    toast("KEPT");
    say("Kept. It stays in Past topics.");
  }

  function offerIdea() {
    openPanel("That's a project", {
      idea: ideaStartOf(read?.turns ?? []),
      yesWords: "Add idea",
      yes: async () => {
        const text = $("hall-idea").value.trim();
        if (text === "") return;
        const outcome = await api("hall/idea", { text }).catch(() => null);
        if (outcome?.added !== true) return say(outcome?.reason ?? CANT_REACH_WORDS);
        closePanel();
        toast("IDEA ADDED");
      },
    });
  }

  async function switchTo(path, body, words) {
    const answer = await api(path, body).catch(() => null);
    if (!isHallRead(answer)) return say(answer?.reason ?? CANT_REACH_WORDS);
    closePanel();
    shownTurns = "";
    showRead(answer);
    toast(words);
    pollAgain();
  }

  function offerTopics() {
    const topics = [...(read?.topics ?? [])].sort((one, other) => String(other.startedAt).localeCompare(String(one.startedAt)));
    if (topics.length === 0) {
      openPanel("No past topics yet.", {});
      return;
    }
    openPanel("Past topics", {
      topics: topics.map((topic) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        const title = document.createElement("span");
        title.className = "hall-topic-title";
        title.textContent = topic.title;
        const when = document.createElement("span");
        when.className = "hall-topic-when";
        const started = new Date(topic.startedAt);
        when.textContent = [Number.isNaN(started.getTime()) ? "" : started.toLocaleDateString([], { month: "short", day: "numeric" }), topic.kept ? "kept" : "", topic.id === read?.topic.id ? "now" : ""].filter(Boolean).join(" · ");
        button.append(title, when);
        if (topic.id === read?.topic.id) button.setAttribute("aria-current", "true");
        button.addEventListener("click", () => switchTo("hall/open", { id: topic.id }, "TOPIC OPENED"));
        item.append(button);
        return item;
      }),
    });
  }

  async function openTerminal() {
    const outcome = await api("hall/full-view", {}, { raw: true }).catch(() => null);
    if (outcome?.status === 404) {
      terminalButton.hidden = true;
      return say(NO_TERMINAL_WORDS);
    }
    if (outcome === null || outcome.status >= 400) return say(outcome?.data?.reason ?? CANT_REACH_WORDS);
    toast("ON THE MAC");
  }

  const actions = { keep, idea: offerIdea, new: () => switchTo("hall/new", {}, "NEW TOPIC"), past: offerTopics, terminal: openTerminal };
  menu.addEventListener("click", (event) => {
    const chosen = event.target.closest("button[data-do]");
    if (chosen === null) return;
    setMenu(false);
    actions[chosen.dataset.do]();
  });

  return {
    get isOpen() {
      return opened;
    },
    open() {
      opened = true;
      read = null;
      shownTurns = "";
      say("");
      setMenu(false);
      closePanel();
      showMentions(false);
      fitField();
      step();
    },
    refresh() {
      if (opened) step();
    },
    close() {
      opened = false;
      clearTimeout(timer);
    },
  };
}
