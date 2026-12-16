// The table: the whole crew seated, drawn in pixels. Members on a job have a
// laptop open and type; a member with something for Keani has a hand up; the
// one holding up the current card leans into the light. Every state comes
// from the hub; the table never shows anyone busy who isn't.

import { make } from "./api.js";
import { faceOf, nameOf, ROLES, setTalking, shirtOf } from "./faces.js";

const REACT_MS = 2600;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const BACK_ROW = ["maya", "sora", "big-bro", "hexx", "carmina"];
const FRONT_ROW = ["jig", "mello", "neo", "mars", "benjamin"];

function drawTable(canvas) {
  const pen = canvas.getContext("2d");
  const { width, height } = canvas;
  const fill = (colour, x, y, w, h) => {
    pen.fillStyle = colour;
    pen.fillRect(x, y, w, h);
  };
  fill("#6b4428", 2, 0, width - 4, 9);
  fill("#80532f", 3, 1, width - 6, 2);
  for (let x = 8; x < width - 8; x += 17) fill("#5c3a22", x, 4, 9, 1);
  fill("#3e2615", 0, 9, width, 4);
  fill("#2a190e", 0, 13, width, 1);
  fill("#3e2615", 6, 14, 3, height - 14);
  fill("#3e2615", width - 9, 14, 3, height - 14);
}

const SKIES = {
  dawn: { top: "#e48f8c", low: "#f6cf8e", light: "#fff2c2" },
  day: { top: "#5d9fd8", low: "#a9d4ee", light: "#ffe27a" },
  dusk: { top: "#4b3670", low: "#e3804f", light: "#ffcf7a" },
  night: { top: "#0f1430", low: "#1d2650", light: "#e8ecff" },
};

/** The window on the wall: sky, sun or moon and the frame, in 16x11 pixels. */
function drawWindow(canvas, time) {
  const pen = canvas.getContext("2d");
  const sky = SKIES[time];
  const fill = (colour, x, y, w, h) => {
    pen.fillStyle = colour;
    pen.fillRect(x, y, w, h);
  };
  fill(sky.top, 0, 0, 16, 6);
  fill(sky.low, 0, 6, 16, 5);
  if (time === "night") {
    for (const [x, y] of [[2, 2], [5, 5], [12, 7], [3, 8]]) fill("#cfd8ff", x, y, 1, 1);
    fill(sky.light, 10, 2, 3, 3);
    fill(sky.top, 11, 2, 2, 2);
  } else {
    fill(sky.light, time === "dusk" ? 3 : 10, time === "day" ? 2 : 6, 3, 3);
    if (time === "day") {
      fill("#f4f8fb", 2, 4, 5, 1);
      fill("#f4f8fb", 3, 3, 2, 1);
    }
  }
  fill("#4a3c5c", 7, 0, 2, 11);
  fill("#4a3c5c", 0, 5, 16, 1);
}

function timeOfDay(hour) {
  if (hour >= 5 && hour < 9) return "dawn";
  if (hour >= 9 && hour < 17) return "day";
  if (hour >= 17 && hour < 21) return "dusk";
  return "night";
}

export function createScene(root, { onTap }) {
  root.classList.add("scene");
  const window_ = make("canvas", "window");
  window_.width = 16;
  window_.height = 11;
  let shownTime = "";
  window_.setAttribute("aria-hidden", "true");
  const back = make("div", "row back");
  const front = make("div", "row front");
  const table = make("canvas", "table");
  table.width = 128;
  table.height = 20;
  table.setAttribute("aria-hidden", "true");
  drawTable(table);
  const caption = make("p", "scene-caption");
  caption.setAttribute("aria-live", "polite");
  root.append(window_, back, table, front, caption);

  const seats = new Map();

  function seatFor(agent, row) {
    const seat = make("button", "seat");
    seat.type = "button";
    seat.dataset.agent = agent;
    const hand = make("span", "hand", "!");
    hand.setAttribute("aria-hidden", "true");
    const face = faceOf(agent, 34);
    const shoulders = make("span", "shoulders");
    shoulders.style.setProperty("--shirt", shirtOf(agent));
    const laptop = make("span", "laptop");
    laptop.setAttribute("aria-hidden", "true");
    const name = make("span", "seat-name", nameOf(agent));
    const dots = make("span", "dots");
    dots.setAttribute("aria-hidden", "true");
    dots.append(make("i"), make("i"), make("i"));
    const mark = make("span", "mark");
    mark.setAttribute("aria-hidden", "true");
    seat.append(hand, dots, mark, face, shoulders, laptop, name);
    seat.addEventListener("click", () => onTap(agent));
    row.append(seat);
    seats.set(agent, { seat, face });
  }

  function seatCrew(roster) {
    const known = new Set(roster.map((member) => member.agent));
    const extra = roster.map((member) => member.agent).filter((agent) => !BACK_ROW.includes(agent) && !FRONT_ROW.includes(agent));
    const backAgents = BACK_ROW.filter((agent) => known.has(agent));
    const frontAgents = [...FRONT_ROW.filter((agent) => known.has(agent)), ...extra];
    back.replaceChildren();
    front.replaceChildren();
    seats.clear();
    for (const agent of backAgents) seatFor(agent, back);
    for (const agent of frontAgents) seatFor(agent, front);
  }

  let seated = "";
  return {
    /**
     * roster: [{ agent }], working: Map agent -> project, hands: Set of agents,
     * speaker: who holds the card up (or null), talking: who's writing right now.
     */
    update({ roster, working, hands, speaker, talking, caption: words }) {
      const names = roster.map((member) => member.agent).join(",");
      if (names !== seated) {
        seated = names;
        seatCrew(roster);
      }
      const time = timeOfDay(new Date().getHours());
      if (time !== shownTime) {
        shownTime = time;
        root.dataset.time = time;
        drawWindow(window_, time);
      }
      root.dataset.spotlight = speaker !== null && seats.has(speaker) ? "yes" : "no";
      for (const [agent, { seat, face }] of seats) {
        const on = working.get(agent) ?? null;
        seat.dataset.working = on === null ? "no" : "yes";
        seat.dataset.hand = hands.has(agent) ? "yes" : "no";
        seat.dataset.speaker = agent === speaker ? "yes" : "no";
        setTalking(face, talking.has(agent));
        seat.dataset.talking = talking.has(agent) ? "yes" : "no";
        const doing = [on === null ? "" : `on ${on}`, hands.has(agent) ? "needs you" : ""].filter(Boolean).join(", ");
        seat.setAttribute("aria-label", `${nameOf(agent)}, ${ROLES[agent] ?? "crew"}${doing === "" ? ", resting" : `, ${doing}`}`);
      }
      caption.textContent = words;
    },
    /** A small sign over one member, right after Keani answered them: ✓, ✎ (a note on its way) or ✕. */
    react(agent, sign) {
      const seat = seats.get(agent)?.seat;
      if (seat === undefined) return;
      const mark = seat.querySelector(".mark");
      mark.textContent = sign;
      seat.dataset.react = "yes";
      setTimeout(() => (seat.dataset.react = "no"), REACT_MS);
    },
    /** The end of a huddle: everyone gives a little hop, one after another. */
    celebrate() {
      if (reduceMotion.matches) return;
      [...seats.values()].forEach(({ seat }, at) => {
        seat.style.setProperty("--hop-delay", `${at * 60}ms`);
        seat.classList.remove("hop");
        void seat.offsetWidth;
        seat.classList.add("hop");
        seat.addEventListener("animationend", () => seat.classList.remove("hop"), { once: true });
      });
    },
  };
}
