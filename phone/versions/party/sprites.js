// Pixel sprites drawn on tiny canvases and scaled up crisp by CSS: the crew's
// portraits and the quest banners. One slow shared tick makes the
// party breathe and blink; with reduced motion asked for, nothing moves.

const SIZE = 16;
// One row of headroom above the head for the bob and the mood marks.
const HEIGHT = SIZE + 2;

const BODY = [
  "................",
  "....OOOOOOOO....",
  "...OHHHHHHHHO...",
  "...OHHHHHHHHO...",
  "...OHSSSSSSHO...",
  "...OSSESSESSO...",
  "...OSSSSSSSSO...",
  "...OSSSMMSSSO...",
  "....OSSSSSSO....",
  "....OBBBBBBO....",
  "...OBBBBBBBBO...",
  "..OSBBBDDBBBSO..",
  "..OSBBBDDBBBSO..",
  "...OBBBBBBBBO...",
  "....OLLOOLLO....",
  "....OOO..OOO....",
];

/** The crew's looks. Unknown members get one from their name, so a new agent still has a face. */
const LOOKS = {
  hexx: { hair: "#2b2b35", skin: "#d9a47a", body: "#c9732f", style: "short", prop: "hammer" },
  sora: { hair: "#8a6fd1", skin: "#f1c7a0", body: "#3fa7a3", style: "long", prop: "brush" },
  maya: { hair: "#4a2f22", skin: "#a86f4c", body: "#6b8f3a", style: "bun", prop: "book" },
  carmina: { hair: "#b8433a", skin: "#f1c7a0", body: "#3e6fb0", style: "spiky", prop: "lens" },
  c: { hair: "#b8433a", skin: "#f1c7a0", body: "#3e6fb0", style: "spiky", prop: "lens" },
  mello: { hair: "#e1c16e", skin: "#ffd9b8", body: "#8e5ea2", style: "long", prop: "quill" },
  jig: { hair: "#3a3f4b", skin: "#d9a47a", body: "#5b5f6b", style: "hood", prop: "question" },
  mars: { hair: "#d9534f", skin: "#7a4a2e", body: "#e0a43a", style: "spiky", prop: "horn" },
  neo: { hair: "#e8e8e8", skin: "#d9a47a", body: "#2f3e66", style: "bun", prop: "staff" },
  "big-bro": { hair: "#1f1f1f", skin: "#7a4a2e", body: "#1f6f5c", style: "cap", prop: "clipboard" },
  benjamin: { hair: "#6b4a2b", skin: "#f1c7a0", body: "#3d7a3d", style: "short", prop: "coin" },
};

const HAIRS = ["#2b2b35", "#4a2f22", "#8a6fd1", "#e1c16e", "#b8433a", "#3a3f4b"];
const SKINS = ["#f1c7a0", "#d9a47a", "#a86f4c", "#7a4a2e", "#ffd9b8"];
const BODIES = ["#c9732f", "#3fa7a3", "#6b8f3a", "#3e6fb0", "#8e5ea2", "#e0a43a"];
const STYLES = ["short", "long", "bun", "spiky"];

export function hashOf(text) {
  let hash = 2166136261;
  for (const letter of String(text)) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function lookOf(agent) {
  const known = LOOKS[agent];
  if (known !== undefined) return known;
  const hash = hashOf(agent);
  return { hair: HAIRS[hash % 6], skin: SKINS[(hash >> 3) % 5], body: BODIES[(hash >> 6) % 6], style: STYLES[(hash >> 9) % 4], prop: null };
}

function shade(hex, by) {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift) => Math.max(0, Math.min(255, Math.round(((value >> shift) & 255) * by)));
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`;
}

const GOLD = "#f4c542";
const OUTLINE = "#14121c";

/** Little props held at the right hand: [x, y, colour key] cells, relative to the hand. */
const PROPS = {
  hammer: [[0, -3, "w"], [1, -3, "m"], [2, -3, "m"], [0, -2, "w"], [1, -2, "m"], [2, -2, "m"], [0, -1, "w"], [0, 0, "w"], [0, 1, "w"]],
  brush: [[0, -3, "a"], [0, -2, "a"], [0, -1, "w"], [0, 0, "w"], [0, 1, "w"]],
  book: [[0, -1, "a"], [1, -1, "a"], [2, -1, "a"], [0, 0, "a"], [1, 0, "p"], [2, 0, "a"], [0, 1, "a"], [1, 1, "a"], [2, 1, "a"]],
  lens: [[1, -3, "m"], [0, -2, "m"], [2, -2, "m"], [1, -1, "m"], [1, -2, "g"], [0, 0, "w"], [0, 1, "w"]],
  quill: [[2, -3, "p"], [1, -2, "p"], [2, -2, "p"], [1, -1, "p"], [0, 0, "w"], [0, 1, "w"]],
  question: [[0, -4, "a"], [1, -4, "a"], [2, -3, "a"], [1, -2, "a"], [1, 0, "a"]],
  horn: [[0, -1, "a"], [1, -2, "a"], [1, -1, "a"], [1, 0, "a"], [2, -3, "a"], [2, -2, "a"], [2, -1, "a"], [2, 0, "a"], [2, 1, "a"]],
  staff: [[0, -5, "g"], [0, -4, "w"], [0, -3, "w"], [0, -2, "w"], [0, -1, "w"], [0, 0, "w"], [0, 1, "w"], [0, 2, "w"]],
  clipboard: [[0, -2, "w"], [1, -2, "p"], [2, -2, "w"], [0, -1, "p"], [1, -1, "p"], [2, -1, "p"], [0, 0, "p"], [1, 0, "m"], [2, 0, "p"], [0, 1, "p"], [1, 1, "p"], [2, 1, "p"]],
  coin: [[1, -2, "a"], [0, -1, "a"], [1, -1, "g"], [2, -1, "a"], [1, 0, "a"]],
};

function grid() {
  return BODY.map((row) => row.split(""));
}

function set(cells, x, y, key) {
  if (y >= 0 && y < cells.length && x >= 0 && x < SIZE) cells[y][x] = key;
}

function styleHair(cells, style) {
  if (style === "long") {
    for (let y = 4; y <= 9; y += 1) {
      set(cells, 3, y, "H");
      set(cells, 12, y, "H");
      set(cells, 2, y, "O");
      set(cells, 13, y, "O");
    }
  } else if (style === "bun") {
    for (const x of [7, 8]) set(cells, x, 0, "H");
    for (const x of [6, 9]) set(cells, x, 0, "O");
  } else if (style === "spiky") {
    for (const x of [4, 7, 10]) set(cells, x, 0, "H");
    for (const x of [5, 8, 11]) set(cells, x, 1, "H");
  } else if (style === "cap") {
    for (let x = 4; x <= 11; x += 1) {
      set(cells, x, 2, "C");
      set(cells, x, 3, "C");
    }
    for (const x of [12, 13]) set(cells, x, 4, "C");
  } else if (style === "hood") {
    for (let y = 2; y <= 8; y += 1) {
      set(cells, 3, y, "D");
      set(cells, 12, y, "D");
    }
    for (let x = 4; x <= 11; x += 1) set(cells, x, 2, "D");
    for (let x = 4; x <= 11; x += 1) set(cells, x, 3, "D");
  }
}

function wearGear(cells, gear) {
  if (gear.includes("cape")) {
    for (let y = 10; y <= 14; y += 1) {
      if (cells[y][1] === ".") cells[y][1] = "K";
      if (cells[y][14] === ".") cells[y][14] = "K";
    }
  }
  if (gear.includes("belt")) for (let x = 4; x <= 11; x += 1) set(cells, x, 13, "A");
  if (gear.includes("badge")) set(cells, 5, 11, "A");
  if (gear.includes("crown")) {
    for (const x of [5, 7, 8, 10]) set(cells, x, 0, "A");
    for (let x = 5; x <= 10; x += 1) set(cells, x, 1, "A");
  }
}

/**
 * Draws one crew member. `level` picks their gear, `mood` is "working",
 * "resting" or "" and `frame` counts the shared tick (0 when nothing moves).
 */
export function drawMember(canvas, agent, { gear = [], mood = "", frame = 0 } = {}) {
  const look = lookOf(agent);
  const cells = grid();
  styleHair(cells, look.style);
  wearGear(cells, gear);
  const blinking = frame % 9 === 4;
  if (blinking) for (const x of [6, 9]) set(cells, x, 5, "S2");
  const colours = {
    O: OUTLINE,
    H: look.hair,
    S: look.skin,
    S2: shade(look.skin, 0.7),
    E: "#14121c",
    M: shade(look.skin, 0.62),
    B: look.body,
    D: shade(look.body, 0.72),
    L: "#2c2a3a",
    C: look.body,
    K: shade(look.body, 0.55),
    A: GOLD,
  };
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, SIZE, HEIGHT);
  const bob = frame % 2 === 1 ? 1 : 0;
  const top = 2 - bob;
  cells.forEach((row, y) =>
    row.forEach((key, x) => {
      if (key === ".") return;
      context.fillStyle = colours[key] ?? OUTLINE;
      context.fillRect(x, y + top, 1, 1);
    }),
  );
  const prop = PROPS[look.prop];
  if (prop !== undefined) {
    const propColours = { w: "#7a5534", m: "#9aa3b5", a: look.hair === "#e8e8e8" ? GOLD : shade(look.body, 1.25), p: "#f2ecd9", g: "#9fe3ff" };
    for (const [dx, dy, key] of prop) {
      context.fillStyle = propColours[key];
      context.fillRect(13 + dx, 12 + dy + top, 1, 1);
    }
  }
  if (mood === "working") {
    context.fillStyle = frame % 2 === 0 ? GOLD : "#fff3c4";
    context.fillRect(1, top + (frame % 2), 1, 1);
    context.fillRect(14, top + 1 - (frame % 2), 1, 1);
  } else if (mood === "resting" && frame % 4 < 2) {
    context.fillStyle = "#8f93b8";
    for (const [x, y] of [[13, 0], [14, 0], [14, 1], [13, 2], [14, 2]]) context.fillRect(x, y, 1, 1);
  }
}

/** A quest's banner: a pennant in the project's own colour, filling up as its stages get done. */
export function drawBanner(canvas, project, done, total) {
  const context = canvas.getContext("2d");
  const hue = hashOf(project) % 360;
  context.clearRect(0, 0, 14, 16);
  context.fillStyle = "#7a5534";
  context.fillRect(1, 0, 1, 16);
  context.fillStyle = GOLD;
  context.fillRect(1, 0, 1, 1);
  const rows = 11;
  const filled = total > 0 ? Math.round((done / total) * rows) : 0;
  for (let y = 0; y < rows; y += 1) {
    const width = y < 8 ? 11 : 11 - (y - 7) * 3;
    const lit = rows - y <= filled;
    context.fillStyle = lit ? `hsl(${hue} 55% 52%)` : `hsl(${hue} 22% 26%)`;
    context.fillRect(2, 1 + y, Math.max(width, 1), 1);
  }
  if (total > 0 && done === total) {
    context.fillStyle = GOLD;
    for (const [x, y] of [[7, 3], [6, 4], [7, 4], [8, 4], [7, 5]]) context.fillRect(x, y, 1, 1);
  }
}

export function canvasOf(width, height, className, label) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.className = className;
  if (label === undefined) canvas.setAttribute("aria-hidden", "true");
  else {
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", label);
  }
  return canvas;
}

// ---- the shared tick: every portrait on screen breathes together, unless motion is turned down

const living = new Set();
const still = matchMedia("(prefers-reduced-motion: reduce)");
let frame = 0;
let timer = null;

function tick() {
  frame += 1;
  for (const entry of living) {
    if (!entry.canvas.isConnected) living.delete(entry);
    else drawMember(entry.canvas, entry.agent, { ...entry.how, frame });
  }
  if (living.size === 0) stopTicking();
}

function stopTicking() {
  clearInterval(timer);
  timer = null;
}

function startTicking() {
  if (timer === null && !still.matches && !document.hidden) timer = setInterval(tick, 650);
}

still.addEventListener("change", () => {
  if (still.matches) {
    stopTicking();
    frame = 0;
    for (const entry of living) drawMember(entry.canvas, entry.agent, { ...entry.how, frame });
  } else startTicking();
});
document.addEventListener("visibilitychange", () => (document.hidden ? stopTicking() : startTicking()));

/** A portrait that lives on the shared tick. */
export function memberSprite(agent, how = {}, className = "sprite", label) {
  const canvas = canvasOf(SIZE, HEIGHT, className, label);
  drawMember(canvas, agent, { ...how, frame: 0 });
  living.add({ canvas, agent, how });
  startTicking();
  return canvas;
}
