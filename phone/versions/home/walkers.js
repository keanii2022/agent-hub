// The crew on the lobby floor above the hero line. Whoever's working idles at their spot on the back
// row; whoever needs Keani, or just finished, walks to the front mark and plays "arrive", then holds it.
// Every figure is one element playing a sprite sheet with CSS steps(), so the phone runs no frame loop.

import { make } from "./api.js";
import { BODIES, FRAME, SHEETS, sheetOf } from "./sprites.js";

// 96 x 120: whole pixels per frame, so a neighbouring frame never bleeds in at the edge.
const SCALE = 0.375;
const W = FRAME.w * SCALE;
// The walk plays faster than it was rendered and glides faster to match, so the feet still don't skate
// but a cross of the floor takes seconds, not ten.
const PACE = 1.5;
const SPEED = SHEETS.walk.glide.x * SCALE * PACE;
const GAP = 58;
const BACK_ROW = -14;
const SHOWN = 6;
const FINISHED_MS = 6000;
const LEAVE_MS = 500;

const still = matchMedia("(prefers-reduced-motion: reduce)");
const ANIM_OF = { front: "arrive", done: "arrive", work: "idle" };

function play(body, anim) {
  const sheet = SHEETS[anim];
  body.dataset.anim = anim;
  body.style.setProperty("--sheet", `url("${sheetOf(anim, body.dataset.agent)}")`);
  body.style.setProperty("--frames", String(sheet.frames));
  body.style.setProperty("--last", String(sheet.frames - 1));
  body.style.setProperty("--dur", `${((anim === "walk" ? sheet.frames / PACE : sheet.frames) / sheet.fps).toFixed(3)}s`);
}

function place(body, x, y) {
  body.dataset.x = String(x);
  body.dataset.y = String(y);
  body.style.setProperty("--x", `${x}px`);
  body.style.setProperty("--y", `${y}px`);
}

/** Front of the floor is the left, over the caller key, so everyone faces left: the sheets face right, so they're mirrored. */
function settle(body) {
  const anim = ANIM_OF[body.dataset.role];
  body.dataset.face = anim === "idle" ? "left" : "front";
  play(body, anim);
}

/** Where the body is drawn right now: mid-walk that's partway along, not the target in its dataset. */
function liveSpotOf(body) {
  const [x, y] = getComputedStyle(body).translate.split(" ").map(Number.parseFloat);
  return Number.isFinite(x) ? [x, Number.isFinite(y) ? y : 0] : [Number(body.dataset.x), Number(body.dataset.y)];
}

function walkTo(body, x, y) {
  const [fromX, fromY] = liveSpotOf(body);
  place(body, x, y);
  if (still.matches) return settle(body);
  // Warm the arrive sheet while they walk, so the turn doesn't blink.
  new Image().src = sheetOf("arrive", body.dataset.agent);
  body.style.setProperty("--from-x", `${fromX}px`);
  body.style.setProperty("--from-y", `${fromY}px`);
  body.style.setProperty("--walk", `${(Math.hypot(x - fromX, y - fromY) / SPEED).toFixed(2)}s`);
  body.dataset.face = x < fromX ? "left" : "right";
  if (body.dataset.anim === "walk") {
    // Same animation name wouldn't restart, so it'd keep the old clock: drop it and reflow for a fresh start.
    delete body.dataset.anim;
    void body.offsetWidth;
  }
  play(body, "walk");
}

export function walkersOf() {
  const root = make("div", "floor");
  root.setAttribute("aria-hidden", "true");
  const bodies = new Map();
  const finishedUntil = new Map();
  let before = null;
  let lastPeople = new Map();
  let lastCallers = [];

  root.addEventListener("animationend", (event) => {
    const body = event.target;
    if (event.animationName === "walker-go") settle(body);
    if (event.animationName === "walker-leave") body.remove();
  });
  const pauseWhenHidden = () => {
    if (document.hidden) root.dataset.paused = "yes";
    else delete root.dataset.paused;
  };
  document.addEventListener("visibilitychange", pauseWhenHidden);
  pauseWhenHidden();

  function rolesOf(people, callers, now) {
    const front = [];
    const done = [];
    const work = [];
    for (const person of people.values()) {
      if (!BODIES.includes(person.agent)) continue;
      const was = before?.get(person.agent);
      if (was === "online" && (person.presence === "away" || person.presence === "idle")) {
        finishedUntil.set(person.agent, now + FINISHED_MS);
        setTimeout(() => update(lastPeople, lastCallers), FINISHED_MS + 50);
      }
      if (person.presence === "needs") front.push(person.agent);
      else if ((finishedUntil.get(person.agent) ?? 0) > now) done.push(person.agent);
      else if (person.presence === "online") work.push(person.agent);
    }
    // Whoever asked first stands on the front mark, the same one whose face is the hero's button.
    const askedAt = (agent) => callers.findIndex((caller) => caller.from === agent);
    front.sort((one, two) => askedAt(one) - askedAt(two));
    before = new Map([...people.values()].map((person) => [person.agent, person.presence]));
    return [...front.map((agent) => [agent, "front"]), ...done.map((agent) => [agent, "done"]), ...work.map((agent) => [agent, "work"])].slice(0, SHOWN);
  }

  function update(people, callers = []) {
    lastPeople = people;
    lastCallers = callers;
    const now = Date.now();
    const roles = rolesOf(people, callers, now);
    const width = root.clientWidth || 342;
    const backCount = roles.filter(([, role]) => role === "work").length;
    // Squeeze the gap when a row would run past the floor's edge.
    const gapFor = (count) => (count > 1 ? Math.min(GAP, (width - W) / (count - 1)) : GAP);
    const frontGap = gapFor(roles.length - backCount);
    const backGap = gapFor(backCount);
    let atFront = 0;
    let atBack = 0;
    const spots = roles.map(([agent, role]) => (role === "work" ? [agent, role, Math.round(width - W - backGap * atBack++), BACK_ROW] : [agent, role, Math.round(frontGap * atFront++), 0]));

    const wanted = new Set(roles.map(([agent]) => agent));
    for (const [agent, body] of bodies) {
      if (wanted.has(agent)) continue;
      bodies.delete(agent);
      if (still.matches || document.hidden) body.remove();
      else {
        body.dataset.leaving = "yes";
        setTimeout(() => body.remove(), LEAVE_MS + 100);
      }
    }
    root.toggleAttribute("data-front", atFront > 0);

    for (const [index, [agent, role, x, y]] of spots.entries()) {
      let body = bodies.get(agent);
      if (body === undefined) {
        // First sight: they're already where they belong, so they just arrive (or idle) there.
        body = make("span", "walker");
        body.dataset.agent = agent;
        body.dataset.role = role;
        place(body, x, y);
        settle(body);
        bodies.set(agent, body);
        root.append(body);
      } else if (body.dataset.role !== role || Number(body.dataset.x) !== x || Number(body.dataset.y) !== y) {
        body.dataset.role = role;
        walkTo(body, x, y);
      }
      // The front row stands in front of the back row.
      body.style.zIndex = String(y === 0 ? SHOWN * 2 - index : SHOWN - index);
    }
  }

  return { root, update };
}
