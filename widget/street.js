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
export function housesCommandFor(housesCommand, what, which) {
  return `${housesCommand} ${what} ${shellQuoted(which)}`;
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

  function move(what, which, button) {
    if (moving || shown.door === null) return;
    moving = true;
    for (const other of box.querySelectorAll("button")) other.setAttribute("aria-disabled", "true");
    button.textContent = what === "move-in" ? "Moving in..." : "Moving out...";
    shown.door
      .run(housesCommandFor(shown.door.housesCommand, what, which))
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
    list.append(choice("Move out", `Move ${house.project} out`, (button) => move("move-out", house.project, button)), keep);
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
