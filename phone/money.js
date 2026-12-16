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

/** One lane at a glance: name and stage, its profit on the right, then the one next thing (yours first). */
function laneRow(lane) {
  const row = element("li", "money-lane");
  row.dataset.stage = lane.status;
  const head = element("p", "money-head");
  head.append(element("span", "money-name", lane.name), element("span", "money-stage", STAGE_WORDS[lane.status] ?? lane.status), element("span", "money-profit", dollarsOf(lane.profit)));
  head.lastChild.setAttribute("aria-label", `Profit ${dollarsOf(lane.profit)}, sales ${dollarsOf(lane.sales)}, costs ${dollarsOf(lane.costs)}`);
  head.lastChild.title = `Sales ${dollarsOf(lane.sales)} · Costs ${dollarsOf(lane.costs)}`;
  row.append(head);
  if (lane.yours > 0) row.append(element("p", "money-yours", lane.yours === 1 ? "1 thing on your list" : `${lane.yours} things on your list`));
  else if (lane.next !== null) row.append(element("p", "money-next", `Next: ${lane.next.who} · ${lane.next.what}`));
  return row;
}

function totalProfitOf(lanes) {
  const profits = lanes.map((lane) => lane.profit).filter((profit) => typeof profit === "number" && Number.isFinite(profit));
  return profits.length === 0 ? null : profits.reduce((sum, profit) => sum + profit, 0);
}

/** The one-line summary on the board's button: how many lanes, what they've made, and anything waiting on you. */
export function boardLineOf(money) {
  const count = money.lanes.length;
  if (count === 0) return "No lanes yet";
  const lanes = count === 1 ? money.lanes[0].name : `${count} lanes`;
  const profit = totalProfitOf(money.lanes);
  return profit === null ? lanes : `${lanes} · ${dollarsOf(profit)} profit`;
}

// Step 143: the lanes show right in the house, no button and no sheet: a glance, not a tap.
export function startMoney({ api, board }) {
  let openProject = null;

  function showBoard(money) {
    const top = element("p", "money-top");
    top.append(element("span", "money-label", "Money"), element("span", "money-line", boardLineOf(money)));
    if (money.waiting > 0) top.append(element("span", "money-waiting", money.waiting === 1 ? "1 ask waits on you" : `${money.waiting} asks wait on you`));
    const parts = [top];
    if (money.lanes.length > 0) {
      const list = element("ul", "money-lanes");
      list.append(...money.lanes.map(laneRow));
      parts.push(list);
    } else parts.push(element("p", "money-next", "No lanes yet. Pitch one in the hall."));
    const [last] = money.moves;
    if (last !== undefined) parts.push(element("p", "money-moved", `Last move · ${last.who}: ${last.moved}`));
    board.replaceChildren(...parts);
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
