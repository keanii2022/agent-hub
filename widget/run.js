// The run buttons on the floating island (step 24). A house whose entry in
// config/houses.ts names a way to wake its agent gets one, under its door.
// One press runs `npm run hub:run` once; nothing else here ever runs it, and
// nothing runs it on a timer. While a run is going the button does nothing.

const LOOK_ID = "agent-hub-run-look";

function lookOf(palette) {
  return `
.agent-hub-run {
  position: absolute;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 1px 6px 2px;
  border: 1px solid ${palette.stone};
  border-radius: 4px;
  background: ${palette.ink};
  color: ${palette.cream};
  font: 600 10px/1.2 ui-monospace, Menlo, monospace;
  white-space: nowrap;
  cursor: pointer;
}
.agent-hub-run small { font-weight: 400; font-size: 8px; opacity: 0.8; }
.agent-hub-run[aria-disabled="true"] { cursor: default; opacity: 0.75; }
.agent-hub-run:focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 1px; }
`;
}

function shellQuoted(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The whole shell command for one press: the widget's run command, then the house's name as its one argument. */
export function runCommandFor(runCommand, project) {
  return `${runCommand} ${shellQuoted(project)}`;
}

/** "5 minutes ago", counted from the village's own moment so a frozen hub reads the same every time. */
export function lastRanWords(lastRanAt, asOf) {
  if (lastRanAt === null) return "never run";
  const minutes = Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(lastRanAt)) / 60_000));
  if (minutes < 1) return "ran just now";
  if (minutes < 60) return `ran ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `ran ${hours} h ago`;
  return `ran ${Math.floor(hours / 24)} d ago`;
}

function runsOf(news) {
  return typeof news === "object" && news !== null && Array.isArray(news.runs) ? news.runs : [];
}

/**
 * Builds the run buttons inside `stage` and returns `show(news, door, houses)`, which
 * puts one button on each house of `houses` the news lists in `runs`. `door.run(command)`
 * runs a shell command (Übersicht's own `run`); `door.runCommand` is the
 * widget's run command from install.ts.
 */
export function startRunButtons(stage, village) {
  const page = stage.ownerDocument;
  if (!page.getElementById(LOOK_ID)) {
    const look = page.createElement("style");
    look.id = LOOK_ID;
    look.textContent = lookOf(village.engine.palette);
    page.head.append(look);
  }
  const { SCREEN_WIDTH, SCREEN_HEIGHT } = village.engine;
  const buttons = new Map();
  // A press counts as running until its command is done; the news says so after that.
  const pressed = new Set();
  let door = null;

  function press(project) {
    const button = buttons.get(project);
    if (button === undefined || button.getAttribute("aria-disabled") === "true" || door === null) return;
    pressed.add(project);
    paint(button, { project, running: true, lastRanAt: button.dataset.lastRanAt || null }, null);
    door
      .run(runCommandFor(door.runCommand, project))
      .catch(() => {
        // The command didn't finish; the next refresh shows whether a run is going.
      })
      .finally(() => pressed.delete(project));
  }

  function buttonFor(run, houses) {
    const house = houses.find((placed) => placed.project === run.project);
    if (house === undefined) return null;
    let button = buttons.get(run.project);
    if (button === undefined) {
      button = page.createElement("button");
      button.type = "button";
      button.className = "agent-hub-run";
      button.dataset.project = run.project;
      button.addEventListener("click", () => press(run.project));
      buttons.set(run.project, button);
      stage.append(button);
    }
    // Placed on every show: moving a house out moves the houses after it up a lot.
    button.style.left = `${((house.door.x + house.door.width / 2) / SCREEN_WIDTH) * 100}%`;
    button.style.top = `${((house.door.y + house.door.height + 1) / SCREEN_HEIGHT) * 100}%`;
    return button;
  }

  function paint(button, run, asOf) {
    const running = run.running || pressed.has(run.project);
    const when = asOf === null ? button.dataset.when ?? "" : lastRanWords(run.lastRanAt, asOf);
    button.dataset.when = when;
    button.dataset.lastRanAt = run.lastRanAt ?? "";
    button.setAttribute("aria-disabled", String(running));
    button.setAttribute("aria-label", running ? `${run.project}'s agent is running (${when}).` : `Run ${run.project}'s agent (${when}).`);
    const label = page.createElement("span");
    label.textContent = running ? "Running" : "Run";
    const small = page.createElement("small");
    small.textContent = when;
    button.replaceChildren(label, small);
  }

  return {
    show(news, nextDoor, houses = village.houses.villageHouses) {
      door = nextDoor ?? null;
      const runs = runsOf(news).filter((run) => houses.some((placed) => placed.project === run.project));
      for (const [project, button] of buttons) {
        if (!runs.some((run) => run.project === project)) {
          button.remove();
          buttons.delete(project);
        }
      }
      for (const run of runs) {
        const button = buttonFor(run, houses);
        if (button !== null) paint(button, run, news.asOf);
      }
    },
  };
}
