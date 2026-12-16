// Who's on the crew and how each one shows up: a name, a role and their
// picture. Pictures are clay busts next to this file as crew-<id>.png
// (tools/blender/crew_portraits.py); anyone without one, or whose picture
// fails to load, stands in as their silhouette.

import { make } from "./api.js";
import { lookOf, portraitOf } from "./silhouette.js";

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
const BY_NAME = { c: "carmina", "big bro": "big-bro", bigbro: "big-bro" };

export const CREW = Object.keys(ROLES).sort();

/** The agent file name for whatever the hub calls them: "C" is carmina, "Big Bro" is big-bro. */
export function idOf(name) {
  const said = String(name ?? "").trim().toLowerCase();
  return BY_NAME[said] ?? said.replace(/\s+/g, "-");
}

export const nameOf = (agent) => NAMES[agent] ?? (agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : "The crew");

export const roleOf = (agent, fallback = "") => ROLES[agent] ?? fallback;

/** Their two card colours, as CSS custom properties (CSSOM, which the CSP allows). */
export function paint(node, agent) {
  const look = lookOf(agent);
  node.style.setProperty("--from", look.from);
  node.style.setProperty("--to", look.to);
  return node;
}

// One answer per member per visit: a picture that 404'd once isn't asked for again.
const pictures = new Map();

function pictureOf(agent, onMissing) {
  const image = make("img", "picture");
  image.alt = "";
  image.decoding = "async";
  image.addEventListener("load", () => pictures.set(agent, "ok"));
  image.addEventListener("error", () => {
    pictures.set(agent, "missing");
    onMissing();
  });
  image.src = new URL(`./crew-${agent}.png`, import.meta.url).href;
  return image;
}

function framed(agent, className) {
  const frame = paint(make("span", className), agent);
  frame.setAttribute("aria-hidden", "true");
  const standIn = () => frame.replaceChildren(portraitOf(agent, nameOf(agent)));
  if (!Object.hasOwn(ROLES, agent) || pictures.get(agent) === "missing") standIn();
  else frame.append(pictureOf(agent, standIn));
  return frame;
}

/**
 * The small round picture for a list row, with a presence dot when `presence`
 * is given. `pop` lets the bust's head rise out of the top of its circle.
 */
export function faceOf(agent, { size = 44, presence = null, pop = false } = {}) {
  const face = make("span", pop ? "face pop" : "face");
  face.style.setProperty("--size", `${size}px`);
  face.setAttribute("aria-hidden", "true");
  face.append(framed(agent, "face-crop"));
  if (presence !== null) {
    const dot = make("span", "dot");
    dot.dataset.presence = presence;
    // Each person breathes on their own beat, so the list reads as a room, not a blinking sign.
    const beat = [...agent].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7) % 4000;
    dot.style.setProperty("--beat", `-${beat}ms`);
    face.append(dot);
  }
  return face;
}

/** The member standing tall, character-select style: their whole picture, or their silhouette on a lit floor. */
export const standeeOf = (agent) => framed(agent, "standee");
