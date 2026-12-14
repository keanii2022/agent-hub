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

function makeSheet(glyph) {
  const sheet = element("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "money-sheet-title");
  const card = element("div", "sheet-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2", "", "Lanes");
  title.id = "money-sheet-title";
  const close = element("button", "icon");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.title = "Close";
  close.append(glyph("close"));
  const body = element("div", "sheet-body money-sheet");
  bar.append(title, close);
  card.append(bar, body);
  sheet.append(card);
  document.body.append(sheet);

  let returnFocus = null;
  const hide = () => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    returnFocus?.focus();
  };
  close.addEventListener("click", hide);
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) hide();
  });
  document.addEventListener("keydown", (event) => {
    if (!sheet.hidden && event.key === "Escape") hide();
  });

  return {
    fill(money) {
      const list = element("ul", "money-lanes");
      list.append(...money.lanes.map(laneRow));
      const parts = [];
      if (money.waiting > 0) parts.push(element("p", "money-waiting", money.waiting === 1 ? "1 ask waits on you" : `${money.waiting} asks wait on you`));
      parts.push(money.lanes.length > 0 ? list : element("p", "money-next", "No lanes yet. Pitch one in the hall."));
      const [last] = money.moves;
      if (last !== undefined) parts.push(element("p", "money-moved", `Last move · ${last.who}: ${last.moved}`));
      body.replaceChildren(...parts);
    },
    show() {
      returnFocus = document.activeElement;
      sheet.hidden = false;
      body.scrollTop = 0;
      close.focus();
    },
    hide,
  };
}

export function startMoney({ api, board, glyph }) {
  let openProject = null;
  const sheet = makeSheet(glyph);

  function showBoard(money) {
    sheet.fill(money);
    const open = element("button", "money-open");
    open.type = "button";
    open.setAttribute("aria-haspopup", "dialog");
    open.append(element("span", "money-label", "Lanes"), element("span", "money-line", boardLineOf(money)));
    if (money.waiting > 0) open.append(element("span", "money-badge", String(money.waiting)));
    open.append(glyph("chevron"));
    open.addEventListener("click", () => sheet.show());
    board.replaceChildren(open);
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
      sheet.hide();
      if (project !== null) void refresh();
    },
    answered(project) {
      if (project === openProject) void refresh();
    },
  };
}
