// The phone's read-only sheets (step 73): the ledger (every house's plan
// progress and today's commits) from the street's header, and a house's whole
// plan from the chat's plan card. The server answers /api/ledger and
// /api/houses/:project/plan (scripts/hub/phone-reads.ts).

const COMMITS_SHOWN = 5;
const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";
const STATUS_WORDS = { done: "done", now: "now", "to try": "to try", next: "next", "not started": "not started" };

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

function makeSheet(glyph) {
  const sheet = element("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "sheet-title");
  const card = element("div", "sheet-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2");
  title.id = "sheet-title";
  const close = element("button", "icon");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.title = "Close";
  close.append(glyph("close"));
  const body = element("div", "sheet-body");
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
    /** Opens the sheet saying `waitWords`, then fills it with what `read` gives, or says the hub couldn't be reached. */
    async show(heading, waitWords, read) {
      returnFocus = document.activeElement;
      title.textContent = heading;
      body.replaceChildren(element("p", "sheet-said", waitWords));
      sheet.hidden = false;
      close.focus();
      const filled = await read().catch(() => null);
      if (sheet.hidden || title.textContent !== heading) return;
      body.replaceChildren(...(filled ?? [element("p", "sheet-said", CANT_REACH_WORDS)]));
      body.scrollTop = 0;
      body.querySelector("[data-here]")?.scrollIntoView({ block: "center" });
    },
  };
}

function progressBar(done, total) {
  const bar = element("span", "ledger-bar");
  bar.setAttribute("aria-hidden", "true");
  const fill = element("i");
  fill.style.width = `${Math.round((done / total) * 100)}%`;
  bar.append(fill);
  if (done === total) bar.dataset.full = "yes";
  return bar;
}

/** The crew's share of this 5-hour window (step 68): a bar with the share marked, and when it picks back up once it's resting. */
function clockOf(resetsAt) {
  return new Date(resetsAt * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function crewWindowWordsOf({ used, share, resetsAt, paused, pushed }) {
  const percent = (part) => `${Math.round(part * 100)}%`;
  if (pushed) return `Pushed past ${percent(share)} · until ${resetsAt === null ? "the window resets" : clockOf(resetsAt)}`;
  if (!paused) return `Crew used ${percent(used)} of this 5-hour window. Its share is ${percent(share)}.`;
  const back = resetsAt === null ? "when the window resets" : `at ${clockOf(resetsAt)}`;
  return `Crew is resting: it used its ${percent(share)} share. Picks back up ${back}.`;
}

/** Paused: a button to let the crew run past its share for this window. Pushed: a small way to stop that. */
function crewWindowPushOf(crewWindow, api, redraw) {
  const until = crewWindow.resetsAt === null ? "the window resets" : clockOf(crewWindow.resetsAt);
  const send = async (button, path) => {
    button.disabled = true;
    try {
      await api(path, {});
      await redraw();
    } catch {
      button.disabled = false;
    }
  };
  if (crewWindow.pushed) {
    const stop = element("button", "crew-window-stop", "Stop");
    stop.type = "button";
    stop.addEventListener("click", () => send(stop, "crew-window/unpush"));
    return [stop];
  }
  if (!crewWindow.paused) return [];
  const push = element("button", "crew-window-push", "Let them keep going");
  push.type = "button";
  push.addEventListener("click", () => send(push, "crew-window/push"));
  return [push, element("p", "crew-window-note", `Uses more of your Claude limit until ${until}.`)];
}

function crewWindowMeterOf(crewWindow, api) {
  const meter = element("div", "crew-window");
  if (crewWindow.pushed) meter.dataset.pushed = "yes";
  else if (crewWindow.paused) meter.dataset.resting = "yes";
  const bar = element("span", "crew-window-bar");
  bar.setAttribute("aria-hidden", "true");
  const fill = element("i");
  fill.style.width = `${Math.round(Math.min(crewWindow.used, 1) * 100)}%`;
  const mark = element("b");
  mark.style.left = `${Math.round(crewWindow.share * 100)}%`;
  bar.append(fill, mark);
  const words = element("p", "crew-window-words", crewWindowWordsOf(crewWindow));
  const redraw = async () => {
    const { crewWindow: fresh } = await api("ledger");
    if (fresh) meter.replaceWith(crewWindowMeterOf(fresh, api));
    else meter.remove();
  };
  const push = crewWindowPushOf(crewWindow, api, redraw);
  if (crewWindow.pushed) {
    const line = element("div", "crew-window-line");
    line.append(words, ...push);
    meter.append(bar, line);
  } else meter.append(bar, words, ...push);
  return meter;
}

/** Busiest house today first; houses with no saves today sink and dim. */
export function ledgerOrderOf(rows) {
  return rows.map((row, at) => ({ row, at })).sort((a, b) => (b.row.commitsToday ?? 0) - (a.row.commitsToday ?? 0) || a.at - b.at).map(({ row }) => row);
}

export function savesWordsOf(count) {
  if (count === null) return "no repo";
  if (count === 0) return "no saves today";
  return count === 1 ? "1 save today" : `${count} saves today`;
}

function ledgerRowOf(row) {
  const item = element("li", "ledger-row");
  const saves = row.commitsToday ?? 0;
  if (saves === 0) item.dataset.quiet = "yes";
  const top = element("p", "ledger-top");
  top.append(element("span", "ledger-name", row.project));
  if (row.steps === null) top.append(element("span", "ledger-none", "no plan"));
  else top.append(progressBar(row.steps.done, row.steps.total), element("span", "ledger-count", `${row.steps.done} of ${row.steps.total} steps`));
  item.append(top);
  const said = element("p", "ledger-second");
  said.append(element("span", "ledger-commits", savesWordsOf(row.commitsToday)));
  if ((row.waiting ?? 0) > 0) said.append(element("span", "ledger-needs", "needs you"));
  item.append(said);
  if (row.commits.length === 0) return item;
  // The row folds open to its saves, so the sheet reads as a scoreboard first.
  const list = element("ul", "ledger-messages");
  list.hidden = true;
  for (const message of row.commits.slice(0, COMMITS_SHOWN)) list.append(element("li", "", message));
  if (saves > COMMITS_SHOWN) list.append(element("li", "ledger-more", `+${saves - COMMITS_SHOWN} more`));
  const toggle = element("button", "ledger-toggle");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");
  toggle.append(...item.childNodes);
  toggle.addEventListener("click", () => {
    list.hidden = !list.hidden;
    toggle.setAttribute("aria-expanded", String(!list.hidden));
  });
  item.append(toggle, list);
  return item;
}

/** Where the sheet opens: the step being worked on, else the first one not done, else the last. */
function hereOf(steps) {
  const now = steps.findIndex((step) => step.status === "now");
  if (now >= 0) return now;
  const notDone = steps.findIndex((step) => step.status !== "done");
  return notDone >= 0 ? notDone : steps.length - 1;
}

function planRowsOf(plan) {
  if (!Array.isArray(plan.steps)) return [element("p", "sheet-said", plan.reason ?? CANT_REACH_WORDS)];
  if (plan.steps.length === 0) return [element("p", "sheet-said", "This house has no plan with steps yet.")];
  const list = element("ol", "whole-plan-steps");
  const here = hereOf(plan.steps);
  plan.steps.forEach((step, at) => {
    const item = element("li");
    item.dataset.status = step.status;
    if (at === here) item.dataset.here = "yes";
    item.append(element("span", "step-number", step.number), element("span", "step-title", step.title), element("span", "step-status", STATUS_WORDS[step.status] ?? step.status));
    list.append(item);
  });
  const done = plan.steps.filter((step) => step.status === "done").length;
  const rows = [element("p", "whole-plan-progress", `${done} of ${plan.steps.length + plan.more} done`), list];
  if (plan.more > 0) rows.push(element("p", "sheet-said", `${plan.more} more steps not shown.`));
  return rows;
}

/**
 * Adds the ledger button to the street's header and the whole-plan link under the chat's plan card.
 * @param {{ api: (path: string, body?: object) => Promise<any>, glyph: (name: string) => HTMLElement, openHouseNow: () => string | null }} hub
 */
export function startLedger({ api, glyph, openHouseNow }) {
  const sheet = makeSheet(glyph);

  const ledgerButton = element("button", "icon");
  ledgerButton.id = "ledger";
  ledgerButton.type = "button";
  ledgerButton.setAttribute("aria-label", "Ledger");
  ledgerButton.title = "Ledger";
  ledgerButton.append(glyph("ledger"));
  document.getElementById("more-menu").prepend(ledgerButton);
  ledgerButton.addEventListener("click", () =>
    sheet.show("Ledger", "Reading the ledger...", async () => {
      const { projects, crewWindow } = await api("ledger");
      const meter = crewWindow ? [crewWindowMeterOf(crewWindow, api)] : [];
      if (projects.length === 0) return [...meter, element("p", "sheet-said", "No houses on the street yet.")];
      const list = element("ul", "ledger-list");
      list.append(...ledgerOrderOf(projects).map(ledgerRowOf));
      return [...meter, list];
    }),
  );

  const showWholePlan = () => {
    const project = openHouseNow();
    if (project === null) return;
    sheet.show(`${project} plan`, "Reading the plan...", async () => planRowsOf(await api(`houses/${encodeURIComponent(project)}/plan`)));
  };
  const planCard = document.getElementById("plan");
  const wholePlan = element("button", "whole-plan", "Whole plan");
  wholePlan.type = "button";
  planCard.after(wholePlan);
  wholePlan.addEventListener("click", showWholePlan);
  planCard.addEventListener("click", showWholePlan);
}
