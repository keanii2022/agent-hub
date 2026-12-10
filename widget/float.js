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
// In the close look, clicking a house opens its inside; its back plate or Esc returns.
// The ledger is docked under the plaza (ledger.js). Hovering a character shows its name.
// The houses are the street the news names; the "+" and "move out" live in street.js.

import { startAsks } from "./ask.js";
import { startLedger } from "./ledger.js";
import { startPlacement } from "./place.js";
import { startRunButtons } from "./run.js";
import { startStreet } from "./street.js";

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
.agent-hub-island canvas {
  display: block;
  border-radius: 6px;
}
.agent-hub-lens[data-inside="yes"] > :not(canvas):not(.agent-hub-back) { visibility: hidden; }
`;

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
  const houseSpots = village.interiors.openablePlaces.map((house) => {
    const spot = page.createElement("button");
    placeSpot(spot, house.clickBounds, village);
    spot.setAttribute("aria-label", village.interiors.openHouseWords(house));
    spot.hidden = true;
    return { house, spot };
  });
  const backSpot = page.createElement("button");
  placeSpot(backSpot, village.interiors.backButtonBounds, village);
  backSpot.classList.add("agent-hub-back");
  backSpot.setAttribute("aria-label", village.interiors.BACK_TO_PLAZA_WORDS);
  backSpot.hidden = true;
  lens.append(canvas, computerSpot, paperworkSpot, ...houseSpots.map(({ spot }) => spot), backSpot);
  stage.append(lens);
  island.append(stage);
  const ledger = startLedger(island, village);
  float.append(island);
  place.append(float);
  host.replaceChildren(place);

  const shown = { host, canvas, island, float, lens, computerSpot, paperworkSpot, houseSpots, backSpot, openHouse: null, news: "loading", lastOutput: undefined, screen: null, asks: null, answered: new Set(), placement: null, runButtons: startRunButtons(lens, village), askerSpots: [], ledger, pointer: null, houses: village.houses.villageHouses, door: null, street: null };
  shown.street = startStreet(lens, village, {
    canvas,
    onVillage: (output) => showFloatingVillage(host, village, { output }, shown.door),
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
      const scene = village.delivery.deliverySceneOf(delivery, shown.houses);
      village.houses.drawVillage(
        surface,
        village.plaza.plazaStateAt(timeMs, { computerHasFocus: false, ownerIsBeingTapped: scene.ownerIsBeingTapped }),
        shown.houses,
        village.villageState.statusOfVillage(shown.news, (project) => village.delivery.agentsAwayFrom(delivery, project)),
        [...village.delivery.deliveryDrawables(scene), village.clipboardOnTheDesk, ...askerDrawablesOf(shown, village, delivery, timeMs)],
      );
      village.delivery.drawDeliveryAir(surface, scene);
      village.delivery.drawNameOver(surface, scene, shown.openHouse === null ? shown.pointer : null);
      if (shown.openHouse !== null) {
        const { project } = shown.openHouse;
        const awayAgents = project === null ? [] : village.delivery.agentsAwayFrom(delivery, project);
        village.interiors.drawInside(surface, village.interiors.insideOf(shown.openHouse, shown.news, { awayAgents }), timeMs);
      }
      // A still village costs nothing: stop drawing until news or the owner wakes it.
      // The close look keeps it going, so the plaza stays alive while the owner watches.
      if (shown.screen !== null && !shown.placement?.isZoomed() && !village.delivery.anythingIsMoving(delivery)) {
        shown.screen.pause();
        shown.float.dataset.moving = "no";
      }
    },
  });
  for (const { house, spot } of houseSpots) spot.addEventListener("click", () => openInside(shown, village, house));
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
  backSpot.addEventListener("click", () => closeInside(shown, village));
  // Heard before the close look's own Esc, so Esc leaves the house first and the close look second.
  const leaveOnEscape = (event) => {
    if (event.key !== "Escape" || shown.openHouse === null) return;
    event.stopImmediatePropagation();
    closeInside(shown, village);
  };
  page.addEventListener("keydown", leaveOnEscape);
  shown.stopInsides = () => page.removeEventListener("keydown", leaveOnEscape);
  shown.placement = startPlacement({
    place,
    onZoom: (zoomed) => {
      if (!zoomed) closeInside(shown, village);
      showHouseSpots(shown, zoomed);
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
    spot.hidden = island.openHouse !== null;
    spot.addEventListener("click", () => openAsk(island, asker));
    return spot;
  });
  island.lens.append(...island.askerSpots);
}

function showHouseSpots(island, show) {
  for (const { spot } of island.houseSpots) spot.hidden = !show;
}

function labelCanvas(island, village) {
  const words =
    island.openHouse === null
      ? village.villageState.describeVillageNews(island.news) || WAITING_LABEL
      : village.interiors.describeInside(village.interiors.insideOf(island.openHouse, island.news));
  island.canvas.setAttribute("aria-label", words);
}

function openInside(island, village, house) {
  island.openHouse = house;
  island.lens.dataset.inside = "yes";
  island.backSpot.hidden = false;
  showHouseSpots(island, false);
  for (const spot of island.askerSpots) spot.hidden = true;
  labelCanvas(island, village);
  island.backSpot.focus({ preventScroll: true });
  wake(island);
}

function closeInside(island, village) {
  if (island.openHouse === null) return;
  const house = island.openHouse;
  island.openHouse = null;
  delete island.lens.dataset.inside;
  island.backSpot.hidden = true;
  for (const spot of island.askerSpots) spot.hidden = false;
  const zoomed = island.placement.isZoomed();
  showHouseSpots(island, zoomed);
  labelCanvas(island, village);
  if (zoomed) island.houseSpots.find((door) => door.house === house)?.spot.focus({ preventScroll: true });
  wake(island);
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
export function showFloatingVillage(host, village, commandResult, door) {
  if (shown === null || shown.host !== host || !host.contains(shown.canvas)) {
    shown?.screen.stop();
    shown?.placement?.stop();
    shown?.stopInsides?.();
    shown?.street?.stop();
    shown = startIsland(host, village);
  }
  const news = newsFromCommand(commandResult);
  if (commandResult.output !== shown.lastOutput || commandResult.error) {
    shown.lastOutput = commandResult.output;
    wake(shown);
  }
  const askersChanged = news !== shown.news;
  shown.news = news;
  shown.door = door ?? null;
  shown.houses = village.houses.streetHousesOf(news);
  if (askersChanged) showAskerSpots(shown, village);
  labelCanvas(shown, village);
  shown.island.dataset.news = typeof news === "string" ? news : "fresh";
  shown.paperworkSpot.hidden = typeof news === "string" || village.desk.deskItemsFrom(news).length === 0;
  shown.asks.show(news, door);
  shown.runButtons.show(news, door, shown.houses);
  shown.street.show(news, shown.houses, door);
  shown.ledger.show(news, FLOAT_PIXEL_SCALE);
}
