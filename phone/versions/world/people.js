// The crew as people: a warm round light with an initial, one colour each, so
// a glance tells who it is without any picture to zoom into.

const HUES = {
  benjamin: 150,
  "big-bro": 28,
  carmina: 2,
  hexx: 44,
  jig: 330,
  mars: 265,
  maya: 300,
  mello: 190,
  neo: 210,
  sora: 170,
};

export const THE_HUB = "the-hub";

/** The hub's names for a crew member ("C", "Big Bro") as the roster key. */
export function agentKeyOf(name) {
  if (typeof name !== "string") return "";
  const key = name.trim().toLowerCase().replace(/\s+/g, "-");
  return key === "c" ? "carmina" : key;
}

function hueOf(agent) {
  const key = agentKeyOf(agent);
  if (HUES[key] !== undefined) return HUES[key];
  // Someone new on the crew still gets a steady colour of their own.
  let sum = 0;
  for (const letter of key) sum = (sum * 31 + letter.charCodeAt(0)) % 360;
  return sum;
}

/** A round light with the first letter of the name; `online` adds the green dot. */
export function avatar(agent, name, { size = 36, online = false } = {}) {
  const made = document.createElement("span");
  made.className = "avatar";
  made.setAttribute("aria-hidden", "true");
  made.style.setProperty("--hue", String(agent === THE_HUB ? 32 : hueOf(agent)));
  made.style.setProperty("--size", `${size}px`);
  made.textContent = agent === THE_HUB ? "✦" : (String(name || agent).trim()[0] ?? "?").toUpperCase();
  if (online) made.dataset.online = "yes";
  return made;
}
