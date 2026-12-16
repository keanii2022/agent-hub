// Who's on the crew and how each one looks on the list: a name, a role and a
// glowing two-colour badge with their own emblem. No sprites: it reads at a glance.

import { make } from "./api.js";

const ROLES = {
  hexx: "Builder",
  sora: "Designer",
  maya: "Researcher",
  carmina: "Tester",
  mello: "Reviewer",
  jig: "Skeptic",
  mars: "Publicist",
  neo: "Sensei",
  "big-bro": "Chief of staff",
  benjamin: "Accountant",
};

const NAMES = { carmina: "C", "big-bro": "Big Bro" };

const COLOURS = {
  hexx: ["#ffb347", "#ff6a3d"],
  sora: ["#ff8ad8", "#a46bff"],
  maya: ["#5ee7c8", "#2a9d8f"],
  carmina: ["#ffd166", "#f4845f"],
  mello: ["#9ad0ff", "#5a6cff"],
  jig: ["#c3c7d4", "#6b6f88"],
  mars: ["#ff7a59", "#e0245e"],
  neo: ["#b8f28c", "#3fa66b"],
  "big-bro": ["#ffcf70", "#c0392b"],
  benjamin: ["#8ef0a8", "#2e8b57"],
};

/** One mark per member, drawn on a 24-unit square: what their job is, in a shape. */
const EMBLEMS = {
  hexx: "M12 2.5 20.5 7.25v9.5L12 21.5 3.5 16.75v-9.5Z",
  sora: "M12 2.5C8 8 5.5 11.5 5.5 15a6.5 6.5 0 0 0 13 0c0-3.5-2.5-7-6.5-12.5Z",
  maya: "M3 5.5c3.2-1 6-.6 8.25 1v13c-2.25-1.6-5.05-2-8.25-1Zm18 0c-3.2-1-6-.6-8.25 1v13c2.25-1.6 5.05-2 8.25-1Z",
  carmina: "M10.5 3a7.5 7.5 0 0 1 6 12l4.75 4.75-2 2L14.5 17A7.5 7.5 0 1 1 10.5 3Zm0 3a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z",
  mello: "M20 3c-7 .5-12.5 5-13.5 12.5L4 21h2l2-4.25C15.5 16 19.5 10 20 3Z",
  jig: "M12 2.5a6 6 0 0 1 6 6c0 2.6-1.6 3.9-3 5-1 .8-1.5 1.4-1.5 2.5V17h-3v-1c0-2.3 1.2-3.5 2.6-4.6 1.1-.9 1.9-1.5 1.9-2.9a3 3 0 0 0-6 0H6a6 6 0 0 1 6-6ZM10.5 19h3v3h-3Z",
  mars: "M13.5 2 5 13.5h6L9.5 22 19 9.5h-6.25Z",
  neo: "M12 2.5l2.8 6.1 6.7.7-5 4.5 1.4 6.6L12 17l-5.9 3.4 1.4-6.6-5-4.5 6.7-.7Z",
  "big-bro": "M12 2.5 20 5.5v6c0 5-3.4 9-8 10.5C7.4 20.5 4 16.5 4 11.5v-6Z",
  benjamin: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm-1 4v1.1c-1.7.3-2.8 1.4-2.8 2.8 0 1.7 1.4 2.3 3 2.7 1.3.3 1.6.6 1.6 1.1 0 .5-.6.9-1.6.9-1.1 0-1.8-.5-2-1.3l-1.6.6c.3 1.2 1.3 2 2.6 2.2V17h1.6v-1.1c1.7-.3 2.8-1.4 2.8-2.9 0-1.7-1.3-2.3-3-2.7-1.3-.3-1.6-.6-1.6-1 0-.5.5-.8 1.4-.8.9 0 1.5.4 1.7 1.1l1.6-.6c-.3-1-1.1-1.8-2.3-2V7Z",
};

export const CREW = Object.keys(ROLES).sort();

export const coloursOfMember = (agent) => coloursOf(agent);

export const nameOf = (agent) => NAMES[agent] ?? (agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : "The crew");

export const roleOf = (agent, fallback = "") => ROLES[agent] ?? fallback;

/** A member nobody coloured yet still gets their own pair, picked from their name. */
function coloursOf(agent) {
  if (COLOURS[agent] !== undefined) return COLOURS[agent];
  let hash = 0;
  for (const letter of agent ?? "") hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return [`hsl(${hash % 360} 85% 72%)`, `hsl(${(hash >> 8) % 360} 70% 48%)`];
}

/** A round badge: gradient, initial, and a presence dot when `presence` is given. */
export function avatarOf(agent, { size = 48, presence = null } = {}) {
  const badge = make("span", "avatar");
  badge.setAttribute("aria-hidden", "true");
  const [light, deep] = coloursOf(agent);
  badge.style.setProperty("--size", `${size}px`);
  badge.style.setProperty("--light", light);
  badge.style.setProperty("--deep", deep);
  const path = EMBLEMS[agent];
  if (path === undefined) badge.append(make("span", "initial", nameOf(agent).charAt(0)));
  else {
    const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    mark.setAttribute("viewBox", "0 0 24 24");
    mark.classList.add("emblem");
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
    shape.setAttribute("d", path);
    shape.setAttribute("fill-rule", "evenodd");
    mark.append(shape);
    badge.append(mark);
  }
  if (presence !== null) {
    const dot = make("span", "dot");
    dot.dataset.presence = presence;
    badge.append(dot);
  }
  return badge;
}
