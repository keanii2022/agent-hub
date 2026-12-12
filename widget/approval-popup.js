// The big yes/no: when any house's crew wants a yes, one card in the middle of the screen, over the
// village and the chat, until the owner clicks Allow or Deny. Nothing answers it for them: no timer,
// no Esc, no click outside. The house's own chat card stays too; whichever is clicked first wins.

import { agentColourOf, answerCommandFor, approvalPartsOf, chatCommandFor } from "./chat.js";

const LOOK_ID = "agent-hub-popup-look";
const SANS = `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif`;
const MONO = `ui-monospace, "SF Mono", Menlo, monospace`;
// A notch softer than the village's grass and ember, so a big block of it doesn't glare.
const ALLOW_GREEN = "#8fb876";
const DENY_RED = "#cf5b52";

/**
 * The one request to show: the oldest still waiting across every house, skipping ones already answered here.
 * `pendingByHouse` maps a house's project to the requests its chat read returned.
 * @returns {{ project: string, request: object } | null}
 */
export function popupRequestOf(pendingByHouse, answered = new Set()) {
  let oldest = null;
  for (const [project, requests] of pendingByHouse) {
    for (const request of requests) {
      if (typeof request?.id !== "string" || answered.has(request.id)) continue;
      const at = Date.parse(request.askedAt ?? "");
      const when = Number.isNaN(at) ? Number.POSITIVE_INFINITY : at;
      if (oldest === null || when < oldest.when) oldest = { project, request, when };
    }
  }
  return oldest === null ? null : { project: oldest.project, request: oldest.request };
}

/** The one plain line: "Jig wants to read your plan"; the exact request stays behind See details. */
export function popupLineOf(request) {
  if (typeof request.plain === "string" && request.plain !== "") return request.plain;
  const parts = approvalPartsOf(request);
  return `${parts.who ?? ""}${parts.wants}${parts.chip ?? ""}`.trim();
}

/** What "See details" opens: the whole request when it was cut, else its words. */
export function popupDetailsOf(request) {
  return request.truncated === true && typeof request.fullWords === "string" ? request.fullWords : request.words;
}

function lookOf(palette) {
  return `
.agent-hub-popup { position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(4, 6, 14, 0.55); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.agent-hub-popup[hidden] { display: none; }
.agent-hub-popup-card { box-sizing: border-box; width: min(520px, 100%); max-height: calc(100vh - 48px); overflow: auto; display: flex; flex-direction: column; gap: 18px; padding: 26px 26px 22px; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 22px; background: linear-gradient(180deg, rgba(26, 30, 48, 0.96), rgba(12, 14, 24, 0.97)); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5), 0 0 60px -12px ${palette.lamp}, 0 30px 60px -20px rgba(0, 0, 0, 0.9); color: ${palette.cream}; font: 15px/1.45 ${SANS}; animation: agent-hub-popup-in 260ms cubic-bezier(0.2, 0.8, 0.2, 1); }
@keyframes agent-hub-popup-in { from { opacity: 0; transform: translateY(10px) scale(0.97); } }
@media (prefers-reduced-motion: reduce) { .agent-hub-popup-card { animation: none; } }
.agent-hub-popup-house { margin: 0; color: ${palette.lamp}; font: 600 12px/1 ${MONO}; letter-spacing: 0.12em; text-transform: uppercase; }
.agent-hub-popup-agent { margin: 0 0 -10px; color: var(--agent-colour); font: 700 15px/1 ${MONO}; letter-spacing: 0.04em; }
.agent-hub-popup-agent[hidden] { display: none; }
.agent-hub-popup-line { margin: 0; font-size: 21px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
.agent-hub-popup-details { align-self: flex-start; padding: 0; border: 0; background: none; color: ${palette.cyan}; font: 500 14px/1.2 ${SANS}; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.agent-hub-popup-whole { max-height: 40vh; margin: 0; padding: 10px 12px; overflow: auto; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 10px; background: rgba(0, 0, 0, 0.4); font: 12.5px/1.5 ${MONO}; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-hub-popup-whole[hidden] { display: none; }
.agent-hub-popup-row { display: flex; gap: 12px; }
/* Chunky pixel buttons: a hard dark outline, a lighter top row and darker bottom row, standing on a 2px ledge. */
.agent-hub-popup-row button { flex: 1; min-height: 56px; border: 3px solid ${palette.ink}; border-radius: 0; font: 700 18px/1 ${MONO}; letter-spacing: 0.08em; text-transform: uppercase; cursor: pointer; box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.35), inset 0 -3px 0 rgba(0, 0, 0, 0.28), 0 2px 0 ${palette.ink}; transition: filter 80ms; }
.agent-hub-popup-row button:hover { filter: brightness(1.08); }
.agent-hub-popup-row button:active:not([aria-disabled="true"]) { transform: translateY(2px); box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.35); }
.agent-hub-popup-row button:focus-visible { outline: 3px solid ${palette.cream}; outline-offset: 2px; }
.agent-hub-popup-row button[aria-disabled="true"] { filter: grayscale(0.7) brightness(0.6); cursor: not-allowed; }
.agent-hub-popup-yes { background: ${ALLOW_GREEN}; color: ${palette.ink}; }
.agent-hub-popup-no { background: ${DENY_RED}; color: ${palette.cream}; }
.agent-hub-popup-said { margin: 0; color: ${palette.ember}; font-size: 13px; }
.agent-hub-popup-said:empty { display: none; }
`;
}

function answerFrom(output) {
  const last = String(output ?? "").trim().split("\n").pop() ?? "";
  try {
    const answer = JSON.parse(last);
    return typeof answer === "object" && answer !== null ? answer : null;
  } catch {
    return null;
  }
}

/**
 * Builds the pop-up in `host`'s page and returns `show(news, door)`: on each news it reads the waiting
 * houses' requests and shows the oldest one, or hides when none is waiting.
 */
export function startApprovalPopup(host, village) {
  const page = host.ownerDocument;
  if (!page.getElementById(LOOK_ID)) {
    const look = page.createElement("style");
    look.id = LOOK_ID;
    look.textContent = lookOf(village.engine.palette);
    page.head.append(look);
  }
  const layer = page.createElement("div");
  layer.className = "agent-hub-popup";
  layer.hidden = true;
  const card = page.createElement("div");
  card.className = "agent-hub-popup-card";
  card.setAttribute("role", "alertdialog");
  card.setAttribute("aria-modal", "true");
  const house = page.createElement("p");
  house.className = "agent-hub-popup-house";
  const agent = page.createElement("p");
  agent.className = "agent-hub-popup-agent";
  agent.hidden = true;
  const line = page.createElement("p");
  line.className = "agent-hub-popup-line";
  line.id = "agent-hub-popup-line";
  card.setAttribute("aria-labelledby", line.id);
  const details = page.createElement("button");
  details.type = "button";
  details.className = "agent-hub-popup-details";
  details.textContent = "See details";
  details.setAttribute("aria-expanded", "false");
  const whole = page.createElement("pre");
  whole.className = "agent-hub-popup-whole";
  whole.tabIndex = 0;
  whole.hidden = true;
  const row = page.createElement("div");
  row.className = "agent-hub-popup-row";
  const allow = page.createElement("button");
  allow.type = "button";
  allow.className = "agent-hub-popup-yes";
  allow.textContent = "Allow";
  const deny = page.createElement("button");
  deny.type = "button";
  deny.className = "agent-hub-popup-no";
  deny.textContent = "Deny";
  row.append(allow, deny);
  const said = page.createElement("p");
  said.className = "agent-hub-popup-said";
  said.setAttribute("role", "status");
  card.append(house, agent, line, details, whole, row, said);
  layer.append(card);
  // On the page itself, not inside the village: the village is moved and scaled, and fixed would follow it.
  page.body.append(layer);

  const answered = new Set();
  const readWhole = new Set();
  let pending = new Map();
  let shownId = null;
  let current = null;
  let door = null;
  let reading = false;

  function paint() {
    const next = popupRequestOf(pending, answered);
    current = next;
    if (next === null) {
      layer.hidden = true;
      shownId = null;
      return;
    }
    const wasHidden = layer.hidden;
    layer.hidden = false;
    if (next.request.id === shownId) return;
    shownId = next.request.id;
    house.textContent = next.project;
    const { who } = approvalPartsOf(next.request);
    agent.hidden = who === null;
    agent.textContent = who ?? "";
    if (who !== null) agent.style.setProperty("--agent-colour", agentColourOf(who, village.plaza.plazaLayout.cottages, village.engine.palette));
    line.textContent = popupLineOf(next.request);
    whole.textContent = popupDetailsOf(next.request);
    whole.hidden = true;
    details.setAttribute("aria-expanded", "false");
    said.textContent = "";
    for (const button of [allow, deny]) button.removeAttribute("aria-disabled");
    // Allow approves the whole request, so a cut one can't be allowed until it has been opened.
    if (next.request.truncated === true && !readWhole.has(next.request.id)) {
      allow.setAttribute("aria-disabled", "true");
      allow.title = "See details first";
    } else allow.removeAttribute("title");
    if (wasHidden) deny.focus({ preventScroll: true });
  }

  details.addEventListener("click", () => {
    whole.hidden = !whole.hidden;
    details.setAttribute("aria-expanded", String(!whole.hidden));
    details.textContent = whole.hidden ? "See details" : "Hide details";
    if (whole.hidden || current === null) return;
    readWhole.add(current.request.id);
    if (deny.getAttribute("aria-disabled") !== "true") {
      allow.removeAttribute("aria-disabled");
      allow.removeAttribute("title");
    }
  });

  function answer(choice) {
    if (current === null || door === null) return;
    const clicked = choice === "allow" ? allow : deny;
    if (clicked.getAttribute("aria-disabled") === "true") return;
    for (const button of [allow, deny]) button.setAttribute("aria-disabled", "true");
    const { project, request } = current;
    door.run(answerCommandFor(door.chatCommand, project, request.id, choice)).then(answerFrom, () => null).then((outcome) => {
      if (outcome?.answered === true) {
        answered.add(request.id);
        paint();
        return;
      }
      said.textContent = outcome?.reason ?? "Couldn't reach the hub. Try again.";
      deny.removeAttribute("aria-disabled");
      if (request.truncated !== true || readWhole.has(request.id)) allow.removeAttribute("aria-disabled");
    });
  }
  // While it is up, Esc does nothing at all: it must not close the chat or the close look behind it either.
  page.defaultView.addEventListener("keydown", (event) => {
    if (layer.hidden || event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  allow.addEventListener("click", () => answer("allow"));
  deny.addEventListener("click", () => answer("deny"));

  return {
    show(news, nextDoor) {
      door = nextDoor ?? null;
      const waiting = typeof news === "object" && news !== null && Array.isArray(news.approvalsWaiting) ? news.approvalsWaiting.filter((project) => typeof project === "string") : [];
      if (waiting.length === 0 || door === null) {
        pending = new Map();
        paint();
        return;
      }
      if (reading) return;
      reading = true;
      const asked = door;
      Promise.all(
        waiting.map((project) =>
          asked.run(chatCommandFor(asked.chatCommand, "read", project)).then(answerFrom, () => null).then((read) => [project, read?.running === true && Array.isArray(read.approvals) ? read.approvals : []]),
        ),
      ).then((entries) => {
        reading = false;
        pending = new Map(entries);
        paint();
      });
    },
  };
}
