// The owner picks the houses (step 49). The empty lot wears a "+": pressing it
// lists the project folders the street can take, and picking one moves that
// project in. Right-clicking a house asks first ("Move boxcutter out?"); "Move
// out" takes it off the street and the houses after it each move up a lot,
// "Keep" (picked when Enter is pressed straight away) leaves it. Each pick runs
// `npm run hub:houses` once, which only changes the hub's own state file: a
// project's folder and repo are never touched.

const LOOK_ID = "agent-hub-street-look";
const MOVE_FAILED_WORDS = "The street couldn't be changed, so nothing moved.";
const NOTHING_TO_MOVE_IN_WORDS = "No project folder is free to move in.";

function lookOf(palette) {
  return `
.agent-hub-plus {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 22px;
  height: 22px;
  padding: 0;
  border: 2px solid ${palette.ink};
  border-radius: 0;
  background: ${palette.lamp};
  color: ${palette.ink};
  box-shadow: 2px 2px 0 ${palette.ink};
  font: 700 16px/16px ui-monospace, Menlo, monospace;
  cursor: pointer;
}
.agent-hub-plus:hover { background: ${palette.cream}; }
.agent-hub-plus:focus-visible, .agent-hub-street-box button:focus-visible { outline: 2px solid ${palette.cream}; outline-offset: 1px; }
.agent-hub-street-box {
  position: absolute;
  z-index: 2;
  min-width: 128px;
  max-width: 46%;
  max-height: 72%;
  overflow-y: auto;
  padding: 4px;
  border: 2px solid ${palette.stone};
  background: ${palette.ink};
  color: ${palette.cream};
  box-shadow: 2px 2px 0 ${palette.night};
  font: 600 10px/1.3 ui-monospace, Menlo, monospace;
  text-align: left;
}
.agent-hub-street-box[hidden] { display: none; }
.agent-hub-street-box p { margin: 2px 4px 4px; color: ${palette.peach}; letter-spacing: 0.04em; }
.agent-hub-street-box p.agent-hub-street-said { color: ${palette.cloud}; font-weight: 400; }
.agent-hub-street-box ul { list-style: none; margin: 0; padding: 0; }
.agent-hub-street-box button {
  display: block;
  width: 100%;
  padding: 2px 6px;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.agent-hub-street-box button:hover { background: ${palette.dusk}; color: ${palette.lamp}; }
.agent-hub-street-box button[aria-disabled="true"] { opacity: 0.55; cursor: progress; }
`;
}

function shellQuoted(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The whole shell command for one pick: the widget's houses command, what to do, and to which house. */
export function housesCommandFor(housesCommand, what, which, folder) {
  return `${housesCommand} ${what} ${shellQuoted(which)}${folder === undefined ? "" : ` ${shellQuoted(folder)}`}`;
}

/** The outcome a houses command printed: its last line, or a refusal when it printed nothing understandable. */
export function movingFrom(output) {
  const last = String(output ?? "").trim().split("\n").pop() ?? "";
  try {
    const moving = JSON.parse(last);
    if (typeof moving === "object" && moving !== null && typeof moving.moved === "boolean") return moving;
  } catch {
    // Falls through to the refusal below.
  }
  return { moved: false, reason: MOVE_FAILED_WORDS };
}

/** The folders that could take `project`'s lot, from the refresh's news. */
function canSwapInOf(news, project) {
  const offered = typeof news === "object" && news !== null && typeof news.canSwapIn === "object" && news.canSwapIn !== null ? news.canSwapIn[project] : undefined;
  if (!Array.isArray(offered)) return [];
  return offered.filter((folder) => typeof folder?.project === "string" && typeof folder?.folder === "string");
}

function canMoveInOf(news, houses) {
  if (typeof news !== "object" || news === null || !Array.isArray(news.canMoveIn)) return [];
  return news.canMoveIn.filter(
    (offered) =>
      typeof offered?.project === "string" && typeof offered?.folder === "string" && !houses.some((house) => house.project === offered.project),
  );
}

/**
 * Builds the "+" and the move-out menu inside `lens` and returns
 * `show(news, houses, door)`. `door.run(command)` runs a shell command
 * (Übersicht's own `run`) and `door.housesCommand` is the widget's houses
 * command from install.ts. `onVillage(output)` gets the fresh village a move
 * prints, as a refresh would hand it over.
 */
export function startStreet(lens, village, { canvas, onVillage }) {
  const page = lens.ownerDocument;
  if (!page.getElementById(LOOK_ID)) {
    const look = page.createElement("style");
    look.id = LOOK_ID;
    look.textContent = lookOf(village.engine.palette);
    page.head.append(look);
  }
  const { SCREEN_WIDTH, SCREEN_HEIGHT } = village.engine;
  const percentX = (x) => `${(x / SCREEN_WIDTH) * 100}%`;
  const percentY = (y) => `${(y / SCREEN_HEIGHT) * 100}%`;

  const plus = page.createElement("button");
  plus.type = "button";
  plus.className = "agent-hub-plus";
  plus.textContent = "+";
  plus.setAttribute("aria-label", "Move a project into the empty lot");
  plus.hidden = true;
  const box = page.createElement("div");
  box.className = "agent-hub-street-box";
  box.hidden = true;
  lens.append(plus, box);

  let shown = { news: null, houses: [], door: null };
  let moving = false;
  let opener = null;

  function close() {
    if (box.hidden) return;
    box.hidden = true;
    box.replaceChildren();
    opener?.focus({ preventScroll: true });
    opener = null;
  }

  /** Opens the box next to `area` (village pixels), on whichever side has room. */
  function openNear(area, children, from) {
    box.style.left = box.style.right = box.style.top = box.style.bottom = "";
    if (area.x + area.width / 2 < SCREEN_WIDTH / 2) box.style.left = percentX(area.x);
    else box.style.right = percentX(SCREEN_WIDTH - area.x - area.width);
    if (area.y < SCREEN_HEIGHT / 2) box.style.top = percentY(area.y + area.height);
    else box.style.bottom = percentY(SCREEN_HEIGHT - area.y);
    box.replaceChildren(...children);
    box.hidden = false;
    opener = from;
    box.querySelector("button")?.focus({ preventScroll: true });
  }

  function words(text, className) {
    const line = page.createElement("p");
    line.textContent = text;
    if (className) line.className = className;
    return line;
  }

  function choice(label, ariaLabel, onPick) {
    const item = page.createElement("li");
    const button = page.createElement("button");
    button.type = "button";
    button.textContent = label;
    if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
    button.addEventListener("click", () => onPick(button));
    item.append(button);
    return item;
  }

  function move(what, which, button, folder) {
    if (moving || shown.door === null) return;
    moving = true;
    for (const other of box.querySelectorAll("button")) other.setAttribute("aria-disabled", "true");
    button.textContent = what === "move-in" ? "Moving in..." : what === "swap" ? "Swapping..." : "Moving out...";
    shown.door
      .run(housesCommandFor(shown.door.housesCommand, what, which, folder))
      .then(movingFrom, () => ({ moved: false, reason: MOVE_FAILED_WORDS }))
      .then((outcome) => {
        moving = false;
        if (!outcome.moved) {
          box.replaceChildren(words(outcome.reason, "agent-hub-street-said"), choice("Close", null, close));
          box.querySelector("button")?.focus({ preventScroll: true });
          return;
        }
        close();
        if (outcome.village) onVillage(JSON.stringify(outcome.village));
      });
  }

  function openMoveIn() {
    const offered = canMoveInOf(shown.news, shown.houses);
    const lot = shown.houses.find((house) => house.isForSale && house.forSaleBoard !== null);
    if (lot === undefined) return;
    const list = page.createElement("ul");
    list.append(
      ...offered.map((folder) =>
        choice(folder.project, `Move ${folder.project} in`, (button) => move("move-in", folder.folder, button)),
      ),
    );
    openNear(lot.forSaleBoard, offered.length === 0 ? [words(NOTHING_TO_MOVE_IN_WORDS, "agent-hub-street-said"), choice("Close", null, close)] : [words("MOVE IN"), list], plus);
  }

  function houseAt(event) {
    const picture = canvas.getBoundingClientRect();
    const x = ((event.clientX - picture.left) / picture.width) * SCREEN_WIDTH;
    const y = ((event.clientY - picture.top) / picture.height) * SCREEN_HEIGHT;
    return shown.houses.find(
      ({ project, clickBounds: area }) =>
        project !== null && x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height,
    );
  }

  function openMoveOut(event) {
    if (lens.dataset.inside === "yes") return;
    const house = houseAt(event);
    if (house === undefined) return;
    event.preventDefault();
    const list = page.createElement("ul");
    const keep = choice("Keep", `Keep ${house.project}`, close);
    const swaps = canSwapInOf(shown.news, house.project);
    const swapFor = choice("Swap for...", `Swap ${house.project} for another project`, () => {
      const others = page.createElement("ul");
      others.append(
        ...swaps.map((folder) => choice(folder.project, `Put ${folder.project} in ${house.project}'s place`, (button) => move("swap", house.project, button, folder.folder))),
        choice("Keep", `Keep ${house.project}`, close),
      );
      openNear(house.clickBounds, [words(`SWAP ${house.project} FOR`), others], null);
    });
    list.append(choice("Move out", `Move ${house.project} out`, (button) => move("move-out", house.project, button)), ...(swaps.length > 0 ? [swapFor] : []), keep);
    openNear(house.clickBounds, [words(`Move ${house.project} out?`), list], null);
    keep.querySelector("button").focus({ preventScroll: true });
  }

  function closeOnEscape(event) {
    if (event.key !== "Escape" || box.hidden) return;
    // Heard before the close look's own Esc, so Esc shuts the list first.
    event.stopImmediatePropagation();
    close();
  }

  function closeOnClickAway(event) {
    if (!box.hidden && !box.contains(event.target) && event.target !== plus) close();
  }

  plus.addEventListener("click", () => (box.hidden ? openMoveIn() : close()));
  lens.addEventListener("contextmenu", openMoveOut);
  page.addEventListener("keydown", closeOnEscape, true);
  page.addEventListener("pointerdown", closeOnClickAway);

  return {
    show(news, houses, door) {
      shown = { news, houses, door: door ?? null };
      const lot = houses.find((house) => house.isForSale && house.forSaleBoard !== null);
      plus.hidden = lot === undefined || typeof news === "string";
      if (lot !== undefined) {
        plus.style.left = percentX(lot.forSaleBoard.x + lot.forSaleBoard.width / 2);
        plus.style.top = percentY(lot.forSaleBoard.y + lot.forSaleBoard.height / 2);
      }
      if (plus.hidden) close();
    },
    stop() {
      page.removeEventListener("keydown", closeOnEscape, true);
      page.removeEventListener("pointerdown", closeOnClickAway);
    },
  };
}

// Step 77c: the community hall stands in the middle of Main Street, at the foot of the walk
// down from the crew lane, always there. Opening it, the crew walk out of their cottages and into it.
// Main Street's places stand on one row; the hall takes the middle, over the walk down from the crew lane.
const MIDDLE_X = 192;
const FOOT_Y = 293;
const WIDTH = 45;
const BODY_ROWS = 22;
const ROOF_ROWS = 8;
const BOARD = { width: 19, height: 9 };
const POST_ROWS = 2;
const LEFT = MIDDLE_X - (WIDTH - 1) / 2;
const BODY_TOP = FOOT_Y - BODY_ROWS + 1;
const BOARD_TOP = BODY_TOP - POST_ROWS - BOARD.height;

/** Where the hall covers in the village's pixels, its board included: what a click reaches. */
export const HALL_AREA = { x: LEFT, y: BOARD_TOP, width: WIDTH, height: FOOT_Y - BOARD_TOP + 1 };
/** The middle of its doorway, where the crew walk in. */
export const HALL_DOOR = { x: MIDDLE_X, y: FOOT_Y };

// The crew lane's middle row, which the walkers keep to on their way to the walk down.
const CREW_LANE_Y = 254;
const WALK_PACE = 33;
const SET_OFF_GAP_MS = 180;

// "HALL" in the cottages' small capitals: three columns, five rows each.
const LETTERS = {
  H: ["#.#", "#.#", "###", "#.#", "#.#"],
  A: ["###", "#.#", "###", "#.#", "#.#"],
  L: ["#..", "#..", "#..", "#..", "###"],
};

/**
 * The crew walking from their cottage doors along the crew lane, then down the walk into the hall,
 * `ms` after the hall was opened: each one's foot, facing and how far it has walked. Those not yet
 * out or already in are left out, so an empty list means the walk is over.
 */
export function hallWalkersAt(cottages, ms) {
  return cottages.flatMap((cottage, place) => {
    // They end a row inside the doorway, so the hall's front is always drawn over them as they go in.
    const points = [cottage.doorstep, { x: cottage.doorstep.x, y: CREW_LANE_Y }, { x: HALL_DOOR.x, y: CREW_LANE_Y }, { x: HALL_DOOR.x, y: HALL_DOOR.y - 1 }];
    const walked = ((ms - place * SET_OFF_GAP_MS) * WALK_PACE) / 1000;
    if (walked <= 0) return [];
    let left = walked;
    for (let leg = 1; leg < points.length; leg += 1) {
      const [from, to] = [points[leg - 1], points[leg]];
      const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
      if (left <= length) {
        const share = length === 0 ? 1 : left / length;
        const at = { x: Math.round(from.x + (to.x - from.x) * share), y: Math.round(from.y + (to.y - from.y) * share) };
        const facing = to.y !== from.y ? "down" : to.x < from.x ? "left" : "right";
        return [{ name: cottage.name, colour: cottage.colour, at, facing, walked }];
      }
      left -= length;
    }
    return [];
  });
}

/** The walkers as things standing on the ground, drawn with the plaza's own crew figures. */
export function hallWalkerDrawables(village, ms) {
  return hallWalkersAt(village.plaza.plazaLayout.cottages, ms).map(({ name, colour, at, facing, walked }) => {
    const figure = {
      name,
      at,
      facing,
      stride: village.stridePartAt(walked, village.agent.AGENT_STRIDE_PART_PIXELS),
      look: { stripe: colour, bulb: colour, isWornOut: false },
      task: null,
      msIntoTask: 0,
      depthY: at.y,
      ladder: null,
    };
    return { footY: at.y, draw: (surface) => village.crew.drawCrewFigure(surface, figure) };
  });
}

/** The hall: a gabled wooden hall with lit windows, its doors open, and a board over it like Main Street's. */
export function hallDrawable(village) {
  const { fillRect, setPixel } = village.engine;
  return {
    footY: FOOT_Y,
    draw(surface) {
      const right = LEFT + WIDTH - 1;
      // The roof narrows as it rises, a darker row every other one for the shingles.
      for (let row = 0; row < ROOF_ROWS; row += 1) {
        const inset = (ROOF_ROWS - 1 - row) * 2;
        const y = BODY_TOP + row;
        fillRect(surface, LEFT + inset, y, WIDTH - 2 * inset, 1, "ink");
        fillRect(surface, LEFT + inset + 1, y, WIDTH - 2 * inset - 2, 1, row % 2 === 0 ? "plum" : "mauve");
      }
      fillRect(surface, MIDDLE_X - 1, BODY_TOP + 2, 3, 3, "ink");
      setPixel(surface, MIDDLE_X, BODY_TOP + 3, "lamp");
      const wallTop = BODY_TOP + ROOF_ROWS;
      const wallRows = FOOT_Y - wallTop;
      fillRect(surface, LEFT - 1, wallTop, WIDTH + 2, 1, "ink");
      fillRect(surface, LEFT + 1, wallTop + 1, WIDTH - 2, wallRows - 1, "wood");
      fillRect(surface, LEFT + 1, wallTop + 1, WIDTH - 2, 1, "bark");
      fillRect(surface, LEFT, wallTop + 1, 1, wallRows - 1, "ink");
      fillRect(surface, right, wallTop + 1, 1, wallRows - 1, "ink");
      for (let y = wallTop + 4; y < FOOT_Y; y += 3) fillRect(surface, LEFT + 1, y, WIDTH - 2, 1, "clay");
      for (const offset of [4, 12, 28, 36]) {
        fillRect(surface, LEFT + offset, wallTop + 3, 5, 5, "ink");
        fillRect(surface, LEFT + offset + 1, wallTop + 4, 3, 3, "lamp");
        setPixel(surface, LEFT + offset + 2, wallTop + 5, "peach");
      }
      // Both doors stand open on a lit room.
      fillRect(surface, MIDDLE_X - 5, wallTop + 3, 11, wallRows - 3, "ink");
      fillRect(surface, MIDDLE_X - 4, wallTop + 4, 9, wallRows - 4, "lamp");
      fillRect(surface, MIDDLE_X - 4, wallTop + 4, 2, wallRows - 4, "clay");
      fillRect(surface, MIDDLE_X + 3, wallTop + 4, 2, wallRows - 4, "clay");
      fillRect(surface, MIDDLE_X - 6, FOOT_Y, 13, 1, "stone");
      // The board, as the other places on Main Street wear theirs.
      const boardLeft = MIDDLE_X - (BOARD.width - 1) / 2;
      const boardBottom = BOARD_TOP + BOARD.height;
      fillRect(surface, MIDDLE_X - 6, boardBottom, 1, POST_ROWS, "bark");
      fillRect(surface, MIDDLE_X + 5, boardBottom, 1, POST_ROWS, "bark");
      fillRect(surface, boardLeft, BOARD_TOP, BOARD.width, BOARD.height, "ink");
      fillRect(surface, boardLeft + 1, BOARD_TOP + 1, BOARD.width - 2, BOARD.height - 2, "wood");
      fillRect(surface, boardLeft + 1, boardBottom - 2, BOARD.width - 2, 1, "bark");
      [..."HALL"].forEach((letter, at) => {
        LETTERS[letter].forEach((row, y) => {
          [...row].forEach((mark, x) => {
            if (mark === "#") setPixel(surface, boardLeft + 2 + at * 4 + x, BOARD_TOP + 2 + y, "cream");
          });
        });
      });
    },
  };
}
