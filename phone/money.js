// The money crew on the phone (step 79): in the money crew's house, a board of
// its lanes with their real numbers, what's next and what waits on you. It reads /api/money
// (scripts/hub/phone-money.ts). The asks themselves are the house's own, on
// its desk like any house's.

const STAGE_WORDS = { idea: "idea", planning: "planning", ready: "ready", live: "live", paused: "paused" };

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

/** "$12" or "$12.50"; a dash where the lane has no number yet. */
export function dollarsOf(amount) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "–";
  const sign = amount < 0 ? "-" : "";
  const whole = Math.abs(amount);
  return `${sign}$${Number.isInteger(whole) ? whole : whole.toFixed(2)}`;
}

function laneRow(lane) {
  const row = element("li", "money-lane");
  row.dataset.stage = lane.status;
  const head = element("p", "money-head");
  head.append(element("span", "money-name", lane.name), element("span", "money-stage", STAGE_WORDS[lane.status] ?? lane.status));
  const numbers = element("p", "money-numbers");
  numbers.append(
    element("span", "", `Sales ${dollarsOf(lane.sales)}`),
    element("span", "", `Costs ${dollarsOf(lane.costs)}`),
    element("span", "money-profit", `Profit ${dollarsOf(lane.profit)}`),
  );
  row.append(head, numbers);
  if (lane.next !== null) row.append(element("p", "money-next", `Next: ${lane.next.who} · ${lane.next.what}`));
  if (lane.yours > 0) row.append(element("p", "money-yours", lane.yours === 1 ? "1 thing on your list" : `${lane.yours} things on your list`));
  return row;
}

export function startMoney({ api, board }) {
  let openProject = null;

  function showBoard(money) {
    board.replaceChildren();
    const title = element("p", "money-title", "Lanes");
    if (money.waiting > 0) title.append(element("span", "money-waiting", money.waiting === 1 ? "1 ask waits on you" : `${money.waiting} asks wait on you`));
    const list = element("ul", "money-lanes");
    list.append(...money.lanes.map(laneRow));
    board.append(title);
    if (money.lanes.length > 0) board.append(list);
    else board.append(element("p", "money-next", "No lanes yet. Pitch one in the hall."));
    const [last] = money.moves;
    if (last !== undefined) board.append(element("p", "money-moved", `Last move · ${last.who}: ${last.moved}`));
    board.hidden = false;
  }

  async function refresh() {
    if (openProject === null) return;
    let money;
    try {
      money = await api("money");
    } catch {
      return;
    }
    if (money === null || typeof money !== "object" || !Array.isArray(money.lanes)) return;
    if (openProject !== null && money.house === openProject && money.set) showBoard(money);
  }

  return {
    openedHouse(project) {
      openProject = project;
      board.hidden = true;
      if (project !== null) void refresh();
    },
    answered(project) {
      if (project === openProject) void refresh();
    },
  };
}
