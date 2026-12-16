// Who's on the crew and how each one looks on the list: a name, a role and a
// glowing two-colour badge with their initial. No sprites: it reads at a glance.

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

export const CREW = Object.keys(ROLES).sort();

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
  badge.append(make("span", "initial", nameOf(agent).charAt(0)));
  if (presence !== null) {
    const dot = make("span", "dot");
    dot.dataset.presence = presence;
    badge.append(dot);
  }
  return badge;
}
