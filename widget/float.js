// The floating village: the plaza on a small island of ground, with nothing
// around it, so it floats on the desktop wallpaper. The Übersicht widget that
// `npm run widget:install` writes loads this file as it is (plain JavaScript)
// and hands it the widget package from dist/widget plus each command result.
// The plaza frame is put together the way the plaza screen does it.
// An agent with an ask stands outside its door with a "!" (red when urgent);
// clicking it opens the ask dialog over the island (ask.js). So does the
// computer or the paperwork on the desk, for the first agent asking.
// A house that can be woken gets a run button under its door (run.js).
// Moving, sizing and the close look at the village live in place.js.
// In the close look, clicking a house opens a chat with its Claude (chat.js), docked beside the island; Esc closes it.
// In the close look the camera is free (camera.js): pinch, a mouse wheel or a double-click to
// zoom, two fingers or a drag to walk around, + - 0 and the arrows on the keyboard. A house's chat glides the camera to that house first, then the chat slides in.
// Any house's request for a yes also pops up big in the middle of the screen (approval-popup.js).
// The ledger is docked under the plaza (ledger.js); a step finishing anywhere rings a chime (sounds.js). Hovering a character shows its name.
// The houses are the street the news names; the "+" and "move out" live in street.js.
// News with `closeLook` (the owner's hotkey, `npm run hub:show`) opens the close look.
// Each house has a mailbox in front; in the close look clicking it opens the crew's letter (mailbox.js).
// The community hall stands mid Main Street; in the close look clicking it opens the crew's group chat (chat.js; the hall is drawn in street.js).

import { startApprovalPopup } from "./approval-popup.js";
import { startAsks } from "./ask.js";
import { HOUSE_ZOOM, startCamera } from "./camera.js";
import { startChat, startHall } from "./chat.js";
import { startLedger } from "./ledger.js";
import { startMailboxes } from "./mailbox.js";
import { ISLAND_EASE_MS, startPlacement } from "./place.js";
import { startRunButtons } from "./run.js";
import { afplayPlayer, mailArrived, startAmbient, startStepChime, startVillageSounds } from "./sounds.js";
import { mailboxesOf } from "./mailbox.js";
import { HALL_AREA, hallDrawable, hallWalkerDrawables, startStreet } from "./street.js";

export const FLOAT_PIXEL_SCALE = 2;
const LOOK_ID = "agent-hub-float-look";
const WAITING_LABEL = "The village, waiting for its first news.";

const lookOf = (palette) => `
.agent-hub-spot {
  position: absolute;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}
.agent-hub-spot:focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 1px; }
.agent-hub-float {
  display: inline-block;
  filter: drop-shadow(0 16px 12px rgba(0, 0, 0, 0.28));
  animation: agent-hub-bob 6s ease-in-out infinite;
}
@keyframes agent-hub-bob {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-4px); }
}
.agent-hub-float[data-moving="no"] { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  .agent-hub-float { animation: none; }
}
.agent-hub-island {
  padding: 14px 14px 28px;
  border-radius: 26px 26px 34px 34px;
  /* Grass round the plaza, then a lip of soil underneath: the island's underside. */
  background: linear-gradient(to bottom, #3e5a36, #2f4a2c calc(100% - 26px), #6a4b33 calc(100% - 24px), #4a3324 calc(100% - 10px), #33231a);
  -webkit-mask-image:
    linear-gradient(to right, transparent, #000 9px, #000 calc(100% - 9px), transparent),
    linear-gradient(to bottom, transparent, #000 9px, #000 calc(100% - 9px), transparent);
  -webkit-mask-composite: source-in;
  mask-image:
    linear-gradient(to right, transparent, #000 9px, #000 calc(100% - 9px), transparent),
    linear-gradient(to bottom, transparent, #000 9px, #000 calc(100% - 9px), transparent);
  mask-composite: intersect;
}
.agent-hub-stage { position: relative; }
/* The window the camera looks through: the lens grows inside it and never past it. */
.agent-hub-window { position: relative; overflow: hidden; border-radius: 6px; }
/* Focused by a press on the picture so the keys reach the camera; never by Tab, so no ring. */
.agent-hub-window:focus { outline: none; }
/* No will-change: Safari would draw the lens once and blur it as it scales. */
.agent-hub-lens { transform-origin: 0 0; }
.agent-hub-place[data-zoomed="yes"] .agent-hub-window { cursor: grab; }
.agent-hub-place[data-zoomed="yes"] .agent-hub-window[data-panning="yes"],
.agent-hub-place[data-zoomed="yes"] .agent-hub-window[data-panning="yes"] * { cursor: grabbing; }
/* The chat waits, unseen, while the camera glides, then slides in from the island's side. */
.agent-hub-chat[data-arriving] {
  transition: box-shadow var(--pulse-ms, 400ms) ease-out, opacity 280ms ease-out, transform 280ms ease-out;
}
.agent-hub-chat[data-arriving="yes"] { opacity: 0; transform: translateX(var(--arrive-from, 0px)); }
@media (prefers-reduced-motion: reduce) {
  .agent-hub-chat[data-arriving] { transition: none; transform: none; }
}
/* Styled as a corner handle (place.js), opposite the close look's ×, so it never covers the village. */
.agent-hub-restart { right: 4px; top: 4px; z-index: 3; }
.agent-hub-restart:disabled { cursor: progress; opacity: 1; }
.agent-hub-music { right: 34px; top: 4px; z-index: 3; }
.agent-hub-music[data-on="no"] { text-decoration: line-through; }
.agent-hub-island canvas {
  display: block;
  border-radius: 6px;
}
`;

/**
 * Where the camera glides toward for a house, as shares of the picture (0 to 1): the
 * middle of the house, so its sign and the crew at its door both stay in view.
 */
export function cameraFocusOf(bounds, screen) {
  return { x: (bounds.x + bounds.width / 2) / screen.SCREEN_WIDTH, y: (bounds.y + bounds.height * 0.45) / screen.SCREEN_HEIGHT };
}

/**
 * The other Übersicht widgets on the desktop share this page: the boxes they
 * take, so the house chat can dock where it covers the fewest of them.
 */
export function otherWidgetBoxes(host) {
  const page = host.ownerDocument;
  let ours = host;
  while (ours.parentElement !== null && ours.parentElement !== page.body && ours.parentElement.children.length === 1) ours = ours.parentElement;
  const holder = ours.parentElement;
  if (holder === null) return [];
  const boxes = [];
  for (const widget of holder.children) {
    if (widget === ours || widget.tagName === "STYLE" || widget.tagName === "SCRIPT") continue;
    // A widget's own box can be empty while what it draws sits in children placed on their own.
    for (const part of [widget, ...widget.children]) {
      const box = part.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) boxes.push({ x: box.left, y: box.top, width: box.width, height: box.height });
    }
  }
  return boxes;
}

function looksLikeVillageState(body) {
  return typeof body === "object" && body !== null && typeof body.asOf === "string" && Array.isArray(body.projects);
}

/**
 * What one command result means for the village. Before the first run there is
 * no output yet ("loading"); a failed run or anything that isn't the village's
 * JSON is "unreachable", which every house shows as "no news".
 */
export function newsFromCommand({ output, error }) {
  if (error) return "unreachable";
  if (output === undefined || output === null || output.trim() === "") return "loading";
  try {
    const body = JSON.parse(output);
    return looksLikeVillageState(body) ? body : "unreachable";
  } catch {
    return "unreachable";
  }
}

function addLookOnce(page, palette) {
  if (page.getElementById(LOOK_ID)) return;
  const look = page.createElement("style");
  look.id = LOOK_ID;
  look.textContent = lookOf(palette);
  page.head.append(look);
}

function placeSpot(spot, area, village) {
  const { SCREEN_WIDTH, SCREEN_HEIGHT } = village.engine;
  spot.className = "agent-hub-spot";
  spot.type = "button";
  spot.style.left = `${(area.x / SCREEN_WIDTH) * 100}%`;
  spot.style.top = `${(area.y / SCREEN_HEIGHT) * 100}%`;
  spot.style.width = `${(area.width / SCREEN_WIDTH) * 100}%`;
  spot.style.height = `${(area.height / SCREEN_HEIGHT) * 100}%`;
}

/** Where a click reaches the paperwork: the tallest stack, and the sheets that fall by the desk when it overflows. */
function paperworkArea(desk) {
  const top = desk.stackSpot.y - 14;
  return { x: desk.stackSpot.x - 6, y: top, width: 28, height: desk.footY + 3 - top };
}

function startIsland(host, village) {
  const page = host.ownerDocument;
  addLookOnce(page, village.engine.palette);
  const place = page.createElement("div");
  place.className = "agent-hub-place";
  const float = page.createElement("div");
  float.className = "agent-hub-float";
  const island = page.createElement("div");
  island.className = "agent-hub-island";
  const canvas = page.createElement("canvas");
  canvas.setAttribute("role", "img");
  const stage = page.createElement("div");
  stage.className = "agent-hub-stage";
  // The lens holds the picture and what is pinned to it. The ask dialog sits over the stage, outside it.
  const lens = page.createElement("div");
  lens.className = "agent-hub-lens";
  const computerSpot = page.createElement("button");
  placeSpot(computerSpot, village.plaza.plazaLayout.desk.computerBounds, village);
  computerSpot.setAttribute("aria-label", "The computer on the desk");
  const paperworkSpot = page.createElement("button");
  placeSpot(paperworkSpot, paperworkArea(village.plaza.plazaLayout.desk), village);
  paperworkSpot.setAttribute("aria-label", "The paperwork on the desk");
  paperworkSpot.hidden = true;
  const hallSpot = page.createElement("button");
  placeSpot(hallSpot, HALL_AREA, village);
  hallSpot.setAttribute("aria-label", "Open the community hall");
  hallSpot.setAttribute("aria-haspopup", "dialog");
  hallSpot.hidden = true;
  lens.append(canvas, computerSpot, paperworkSpot, hallSpot);
  const restartButton = page.createElement("button");
  restartButton.type = "button";
  restartButton.className = "agent-hub-handle agent-hub-tip-left agent-hub-restart";
  restartButton.textContent = "↻";
  restartButton.setAttribute("aria-label", "Restart the widget");
  restartButton.dataset.tip = "Restart: rebuild and reload";
  const view = page.createElement("div");
  view.className = "agent-hub-window";
  view.append(lens);
  stage.append(view);
  island.append(stage);
  const ledger = startLedger(island, village);
  float.append(island);
  const musicButton = page.createElement("button");
  musicButton.type = "button";
  musicButton.className = "agent-hub-handle agent-hub-tip-left agent-hub-music";
  musicButton.textContent = "♪";
  musicButton.setAttribute("aria-label", "Background music on or off");
  musicButton.dataset.tip = "Music: on or off";
  place.append(float, restartButton, musicButton);
  host.replaceChildren(place);

  const shown = { host, canvas, island, float, lens, computerSpot, paperworkSpot, houseSpots: [], chatting: null, chat: null, news: "loading", lastOutput: undefined, screen: null, asks: null, answered: new Set(), placement: null, runButtons: startRunButtons(lens, village), approvalPopup: startApprovalPopup(host, village), askerSpots: [], ledger, pointer: null, houses: village.houses.villageHouses, door: null, street: null, stepChime: null, camera: null, arriving: null, hall: null, hallSpot, hallWalk: null };
  const storage = host.ownerDocument.defaultView.localStorage;
  shown.stepChime = startStepChime({ storage, player: afplayPlayer(() => shown.door) });
  shown.sounds = startVillageSounds({ storage, player: afplayPlayer(() => shown.door) });
  shown.ambient = startAmbient({ storage });
  shown.mailSeen = null;
  musicButton.dataset.on = shown.ambient.on ? "yes" : "no";
  musicButton.addEventListener("click", () => {
    musicButton.dataset.on = shown.ambient.toggle() ? "yes" : "no";
  });
  restartButton.addEventListener("click", () => restartWidget(shown, restartButton));
  shown.mailboxes = startMailboxes(lens, stage, village, { storage, onChange: () => wake(shown), onOpen: () => shown.sounds.play("letter") });
  shown.street = startStreet(lens, village, {
    canvas,
    onVillage: (output) => showFloatingVillage(host, village, { output }, shown.door),
  });
  // The chat panels live beside the island, outside its scale and masks, so place.js can dock them.
  const dockNear = (panel, bounds) => {
    shown.sounds.play("open");
    panel.dataset.arriving = "yes";
    shown.arriving = panel;
    // The island eases aside on the camera's clock, so the house doesn't drift on the way in.
    const glideMs = shown.camera.glideTo({ zoom: HOUSE_ZOOM, ...cameraFocusOf(bounds, village.engine) });
    shown.placement.dock(panel, (bounds.x + bounds.width / 2) / village.engine.SCREEN_WIDTH, glideMs > 0 ? glideMs : undefined);
    const islandBox = shown.float.getBoundingClientRect();
    panel.style.setProperty("--arrive-from", `${panel.getBoundingClientRect().left < islandBox.left ? 24 : -24}px`);
  };
  const undock = () => {
    shown.arriving = null;
    shown.placement.undock();
  };
  shown.chat = startChat(host, village, {
    dock: (panel, house) => dockNear(panel, house.clickBounds),
    undock,
    onWorking: (project, agent) => {
      shown.chatting = project === null ? null : { project, agent };
      wake(shown);
    },
    onClose: (house) => {
      shown.sounds.play("close");
      const door = shown.houseSpots.find((spot) => spot.house.project === house.project);
      if (door !== undefined) shown.camera.focusInPlace(door.spot);
      wake(shown);
    },
  });
  shown.hall = startHall(host, village, {
    dock: (panel) => dockNear(panel, HALL_AREA),
    undock,
    onClose: () => {
      shown.sounds.play("close");
      shown.camera.focusInPlace(hallSpot);
      wake(shown);
    },
  });
  hallSpot.addEventListener("click", () => {
    if (shown.hall.isOpen) return;
    shown.chat.close({ giveFocusBack: false });
    shown.hall.open(shown.door);
    // The crew walk over on the picture's own clock, from its next frame; reduced motion skips the walk.
    shown.hallWalk = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? null : { startsAtMs: null };
    wake(shown);
  });
  let delivery = null;
  let deliveryHouses = shown.houses;
  shown.asks = startAsks(stage, village, {
    onAnswered: (key) => {
      // The ask has its one decision (H6): its "!" goes now, not at the next refresh.
      shown.answered = new Set(shown.answered).add(key);
      showAskerSpots(shown, village);
      wake(shown);
    },
    onClose: (asker) => {
      const spot = shown.askerSpots.find((made) => made.dataset.asker === asker.key) ?? shown.askerSpots[0] ?? shown.computerSpot;
      spot.focus({ preventScroll: true });
      wake(shown);
    },
  });
  const openFromTheDesk = () => {
    // As on the web plaza: a press on the desk is news to whoever is on the way to it.
    if (delivery !== null) delivery = village.delivery.deliveryAfter(delivery, { type: "desk opened", atMs: delivery.atMs });
    const [first] = askersOf(shown, village);
    if (first !== undefined) openAsk(shown, first);
    wake(shown);
  };
  computerSpot.addEventListener("click", openFromTheDesk);
  paperworkSpot.addEventListener("click", openFromTheDesk);
  shown.screen = village.engine.startScreen(canvas, {
    pixelScale: FLOAT_PIXEL_SCALE,
    draw: (surface, timeMs) => {
      // A street that changed has other doorsteps, so the round starts again from the desk.
      if (deliveryHouses !== shown.houses) {
        delivery = null;
        deliveryHouses = shown.houses;
      }
      delivery = village.delivery.deliveryFollowing(
        delivery ?? village.delivery.deliveryStartingAt(timeMs),
        timeMs,
        shown.news,
        shown.houses,
      );
      const scene = village.delivery.deliverySceneOf(delivery, shown.houses, shown.mailboxes.opened());
      // While a chat answers, the crew member answering is at work in the house, as any working agent is.
      const news = shown.chatting === null ? shown.news : village.chat.newsWithChatWorking(shown.news, shown.chatting.project, shown.chatting.agent);
      if (shown.hallWalk !== null && shown.hallWalk.startsAtMs === null) shown.hallWalk.startsAtMs = timeMs;
      const hallWalkers = shown.hallWalk === null ? [] : hallWalkerDrawables(village, timeMs - shown.hallWalk.startsAtMs);
      if (shown.hallWalk !== null && hallWalkers.length === 0 && timeMs > shown.hallWalk.startsAtMs) shown.hallWalk = null;
      village.houses.drawVillage(
        surface,
        village.plaza.plazaStateAt(timeMs, { computerHasFocus: false, ownerIsBeingTapped: scene.ownerIsBeingTapped }),
        shown.houses,
        village.villageState.statusOfVillage(news, (project) => village.delivery.agentsAwayFrom(delivery, project), shown.chat?.house?.project ?? null),
        [...village.delivery.deliveryDrawables(scene), village.clipboardOnTheDesk, hallDrawable(village), ...hallWalkers, ...askerDrawablesOf(shown, village, delivery, timeMs)],
      );
      village.delivery.drawDeliveryAir(surface, scene);
      village.delivery.drawNameOver(surface, scene, shown.pointer);
      // A still village costs nothing: stop drawing until news or the owner wakes it.
      // The close look keeps it going, so the plaza stays alive while the owner watches.
      // A busy house's smoke is only decoration, so under reduced motion it doesn't keep the village drawing.
      const busyHousesMove = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (shown.screen !== null && !shown.placement?.isZoomed() && shown.hallWalk === null && !village.delivery.anythingIsMoving(delivery, { busyHousesMove })) {
        shown.screen.pause();
        shown.float.dataset.moving = "no";
      }
    },
  });
  canvas.addEventListener("pointermove", (event) => {
    const box = canvas.getBoundingClientRect();
    shown.pointer = {
      x: Math.floor(((event.clientX - box.left) / box.width) * village.engine.SCREEN_WIDTH),
      y: Math.floor(((event.clientY - box.top) / box.height) * village.engine.SCREEN_HEIGHT),
    };
    wake(shown);
  });
  canvas.addEventListener("pointerleave", () => {
    shown.pointer = null;
    wake(shown);
  });
  shown.camera = startCamera({
    lens,
    window: view,
    keys: place,
    isFree: () => shown.placement?.isZoomed() ?? false,
    onSettled: () => {
      if (shown.arriving !== null) shown.arriving.dataset.arriving = "no";
      shown.arriving = null;
    },
  });
  shown.placement = startPlacement({
    place,
    othersOnScreen: () => otherWidgetBoxes(host),
    onZoom: (zoomed) => {
      if (!zoomed) {
        shown.chat.close({ giveFocusBack: false });
        shown.hall.close({ giveFocusBack: false });
        // The camera eases out on the island's clock as it shrinks back.
        shown.camera.reset({ ms: ISLAND_EASE_MS });
      }
      showHouseSpots(shown, zoomed);
      shown.mailboxes.showSpots(zoomed);
      wake(shown);
    },
  });
  return shown;
}

function askersOf(island, village) {
  return typeof island.news === "string" ? [] : village.asks.askersInVillage(island.news, island.answered, island.houses);
}

function askerDrawablesOf(island, village, delivery, timeMs) {
  const atHome = askersOf(island, village).filter(
    (asker) => !village.delivery.agentsAwayFrom(delivery, asker.project).includes(asker.agent),
  );
  // The one being talked to has walked up to the owner, and its "!" has done its job.
  const talkingTo = island.asks.talkingTo;
  return village.asks.askerDrawables(atHome, timeMs, talkingTo === null ? null : { key: talkingTo, walkedMs: village.asks.WALK_UP_MS });
}

function openAsk(island, asker) {
  island.asks.open(asker);
  wake(island);
}

/** One spot over each agent with an ask, made again whenever the news changes who is asking. */
function showAskerSpots(island, village) {
  const page = island.lens.ownerDocument;
  for (const spot of island.askerSpots) spot.remove();
  island.askerSpots = askersOf(island, village).map((asker) => {
    const spot = page.createElement("button");
    placeSpot(spot, village.asks.askerReach(asker), village);
    spot.dataset.asker = asker.key;
    spot.setAttribute("aria-label", village.asks.askerButtonWords(asker.asks[0].from, asker.project, asker.asks.length));
    spot.addEventListener("click", () => openAsk(island, asker));
    return spot;
  });
  island.lens.append(...island.askerSpots);
}

function showHouseSpots(island, show) {
  for (const { spot } of island.houseSpots) spot.hidden = !show;
  island.hallSpot.hidden = !show;
}

/** One spot over each house on the street, made again whenever the street changes. */
function placeHouseSpots(island, village) {
  const page = island.lens.ownerDocument;
  for (const { spot } of island.houseSpots) spot.remove();
  const zoomed = island.placement?.isZoomed() ?? false;
  island.houseSpots = island.houses
    .filter((house) => house.project !== null)
    .map((house) => {
      const spot = page.createElement("button");
      placeSpot(spot, house.clickBounds, village);
      spot.setAttribute("aria-label", village.chat.talkToHouseWords(house.project));
      spot.setAttribute("aria-haspopup", "dialog");
      spot.hidden = !zoomed;
      spot.addEventListener("click", () => {
        island.hall.close({ giveFocusBack: false });
        island.chat.open(house, island.door);
      });
      return { house, spot };
    });
  // Before the askers' spots, so the keyboard reaches the houses in street order first.
  island.paperworkSpot.after(...island.houseSpots.map(({ spot }) => spot));
  // A house that moved out takes its chat with it.
  const chatting = island.chat.house;
  if (chatting !== null && !island.houses.some((house) => house.project === chatting.project)) island.chat.close({ giveFocusBack: false });
}

function labelCanvas(island, village) {
  island.canvas.setAttribute("aria-label", village.villageState.describeVillageNews(island.news) || WAITING_LABEL);
}

function wake(island) {
  island.float.dataset.moving = "yes";
  island.screen?.resume();
}

let shown = null;

/**
 * Shows the latest command result. `door` is how the ask dialog carries a
 * decision: `run(command)` runs a shell command and resolves with what it
 * printed (Übersicht's own `run`), `decideCommand` is the widget's decide
 * command and `runCommand` its run command, both from install.ts. The first call builds the island in `host`
 * and starts its clock; later calls only swap the news, so the animation never
 * restarts. A new host (the widget was drawn again from scratch) gets a new island.
 */
/**
 * Übersicht keeps the modules it loaded for as long as its page lives, so new
 * code only shows after a reload. The rebuild runs first so the reload finds it.
 */
function restartWidget(shown, button) {
  const reload = () => shown.host.ownerDocument.defaultView.location.reload();
  const door = shown.door;
  if (!door?.restartCommand) return reload();
  button.disabled = true;
  button.textContent = "…";
  Promise.resolve(door.run(door.restartCommand)).then(reload, reload);
}

export function showFloatingVillage(host, village, commandResult, door) {
  if (shown === null || shown.host !== host || !host.contains(shown.canvas)) {
    shown?.screen.stop();
    shown?.chat?.stop();
    shown?.hall?.stop();
    shown?.placement?.stop();
    shown?.camera?.stop();
    shown?.street?.stop();
    shown?.mailboxes?.stop();
    shown = startIsland(host, village);
  }
  const news = newsFromCommand(commandResult);
  const freshOutput = commandResult.output !== shown.lastOutput;
  if (freshOutput || commandResult.error) {
    shown.lastOutput = commandResult.output;
    wake(shown);
  }
  // Only on new output: Übersicht can hand the same result over again, and that must not undo the owner's Esc.
  if (freshOutput && typeof news !== "string" && news.closeLook === true) shown.placement.zoomIn();
  const askersChanged = news !== shown.news;
  shown.news = news;
  shown.door = door ?? null;
  const houses = village.houses.streetHousesOf(news);
  const streetChanged = houses.map((house) => house.project).join("\n") !== shown.houses.map((house) => house.project).join("\n");
  shown.houses = houses;
  if (streetChanged || shown.houseSpots.length === 0) placeHouseSpots(shown, village);
  if (askersChanged) showAskerSpots(shown, village);
  labelCanvas(shown, village);
  shown.island.dataset.news = typeof news === "string" ? news : "fresh";
  shown.paperworkSpot.hidden = typeof news === "string" || village.desk.deskItemsFrom(news).length === 0;
  shown.asks.show(news, door);
  shown.runButtons.show(news, door, shown.houses);
  shown.approvalPopup.show(news, door);
  shown.street.show(news, shown.houses, door);
  shown.mailboxes.show(news, door, shown.houses);
  shown.ledger.show(news, FLOAT_PIXEL_SCALE);
  if (typeof news !== "string") shown.stepChime.hear(village.ledger.ledgerRowsFrom(news));
  if (typeof news !== "string") {
    const mail = mailArrived(shown.mailSeen, mailboxesOf(news));
    shown.mailSeen = mail.seen;
    if (mail.arrived) shown.sounds.play("mail");
  }
  shown.ambient.start(shown.door);
}
