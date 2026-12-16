// The crew's pixel portraits: one 10x10 face per member, drawn on a canvas
// and scaled up crisp. Faces blink now and then, and the member on air moves
// their mouth while their crew is really working. Reduced motion keeps them still.

const GRIDS = {
  hexx: ["...aaaa...", "..aaaaaa..", ".aaaaaaaa.", "aaaaaaaaaa", ".kssssssk.", ".ksessesk.", ".kssssssk.", ".kssmmssk.", "..kssssk..", ".bbbbbbbb."],
  sora: ["....aaaa..", "..aaaaaaa.", ".hhhhhhhh.", ".hssssssh.", ".hsessesh.", ".hssssssh.", ".hssmmssh.", "..hssssh..", "....ss....", ".bbbbbbbb."],
  maya: ["....hh....", "...hhhh...", ".hhhhhhhh.", ".hssssssh.", ".hwgwwgwh.", ".hssssssh.", ".hssmmssh.", "..ssssss..", "....ss....", ".bbbbbbbb."],
  carmina: ["..aaaaaa..", ".aaaaaaaa.", ".aaaaaaaaa", ".hssssssh.", ".hsessesh.", ".kssssssk.", ".kssmmssk.", "..kssssk..", "....ss....", ".bbbbbbbb."],
  mello: ["..aaaaaa..", ".ahhhhhha.", ".ahhhhhha.", "aassssssaa", "aasessesaa", "aassssssaa", ".kssmmssk.", "..kssssk..", "....ss....", ".bbbbbbbb."],
  jig: ["...bbbb...", "..bbbbbb..", ".bbhhhhbb.", ".bssssksb.", ".bsessesb.", ".bssssssb.", ".bsssmmsb.", ".bbssssbb.", "..bbbbbb..", ".bbbbbbbb."],
  mars: [".h.h.h.h..", ".hhhhhhhh.", "hhhhhhhhhh", ".hssssssh.", ".hsessesh.", ".kssssssk.", ".ksmmmmsk.", "..kssssk..", "....ss....", ".bbbbbbbb."],
  neo: ["..hhhhhh..", ".hhhhhhhh.", ".wwwwwwwww", ".hssssssh.", ".keesseek.", ".kssssssk.", ".ksssmssk.", "..kssssk..", "....ss....", ".bbbbbbbb."],
  "big-bro": ["..hhhhhh..", ".hhhhhhhh.", ".hssssssh.", ".kggkkggk.", ".kssssssk.", ".kssssssk.", ".kssmmssk.", "..kssssk..", "...bwab...", ".bbbbabbb."],
  benjamin: [".........." , "..hhhhhh..", ".aaaaaaaaa", ".hssssssh.", ".hsessesh.", ".kssssssk.", ".kssmmssk.", "..kssssk..", "....ss....", ".bbbwwbbb."],
};

const OUTLINE = "#1b1420";
const PALETTES = {
  hexx: { a: "#f2b134", s: "#e8b48a", b: "#3d6f8f" },
  sora: { a: "#e86a92", h: "#2b2233", s: "#f1c9a5", b: "#6c4d9c" },
  maya: { h: "#7a4a2a", s: "#c98e62", w: "#d9d2c0", g: "#2a3b4c", b: "#2f7d6b" },
  carmina: { a: "#4caf6a", h: "#3a2a20", s: "#d8a47c", b: "#2f5d3a" },
  mello: { a: "#8f6bd8", h: "#3b2e4a", s: "#efc7a0", b: "#4a3a6b" },
  jig: { b: "#6b6f78", h: "#2a2a2e", s: "#d3a17a" },
  mars: { h: "#e0553b", s: "#f0c29b", b: "#b53a2b" },
  neo: { h: "#1f1b24", w: "#f4ecd8", s: "#c08a5e", b: "#3f4b5c" },
  "big-bro": { h: "#26201c", s: "#a8714b", g: "#101018", w: "#f4ecd8", a: "#c23b3b", b: "#23262e" },
  benjamin: { a: "#3f9a5a", h: "#8a8a8a", s: "#e4b996", w: "#f4ecd8", b: "#2e3a52" },
};

/** Who's who on the crew: the role says what they do, in plain words. */
export const ROLES = {
  hexx: "builder",
  sora: "designer",
  maya: "researcher",
  carmina: "tester",
  mello: "reviewer",
  jig: "skeptic",
  mars: "publicist",
  neo: "sensei",
  "big-bro": "chief of staff",
  benjamin: "accountant",
};

const NAMES = { carmina: "C", "big-bro": "Big Bro" };

export const nameOf = (agent) => NAMES[agent] ?? (agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : "The crew");

/** A crew member nobody drew yet still gets a face, coloured from their name. */
function paletteFor(agent) {
  if (PALETTES[agent] !== undefined) return PALETTES[agent];
  let hash = 0;
  for (const letter of agent ?? "") hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return { h: `hsl(${hash % 360} 35% 30%)`, s: "#d9a77f", b: `hsl(${(hash >> 8) % 360} 40% 38%)` };
}

const GENERIC = ["..hhhhhh..", ".hhhhhhhh.", ".hssssssh.", ".hssssssh.", ".ksessesk.", ".kssssssk.", ".kssmmssk.", "..kssssk..", "....ss....", ".bbbbbbbb."];

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const live = new Set();
const faceOfCanvas = new WeakMap();

/** The shirt colour, for the shoulders drawn under a face. */
export const shirtOf = (agent) => paletteFor(agent).b ?? "#3f4b5c";

/** Starts or stops a face's mouth moving. */
export function setTalking(canvas, talking) {
  const face = faceOfCanvas.get(canvas);
  if (face === undefined || face.talking === talking) return;
  face.talking = talking;
  if (!talking && face.talk) {
    face.talk = false;
    paint(face);
  }
}

function paint(face) {
  const { canvas, agent, blink, talk } = face;
  const grid = GRIDS[agent] ?? GENERIC;
  const colours = { k: OUTLINE, e: OUTLINE, m: "#7a2f3a", w: "#f4ecd8", g: "#22303d", ...paletteFor(agent) };
  const pen = canvas.getContext("2d");
  pen.clearRect(0, 0, 10, 10);
  grid.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === ".") return;
      let key = cell;
      if (blink && key === "e") key = "s";
      if (talk && key === "m") key = (x + y) % 2 === 0 ? "k" : "s";
      pen.fillStyle = colours[key] ?? OUTLINE;
      pen.fillRect(x, y, 1, 1);
    });
  });
}

/** A face canvas for `agent`, `size` CSS pixels square. Talking faces move their mouth. */
export function faceOf(agent, size = 28, { talking = false } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = 10;
  canvas.height = 10;
  canvas.className = "face";
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  canvas.setAttribute("aria-hidden", "true");
  const face = { canvas, agent, blink: false, talk: false, talking, nextBlink: performance.now() + 1500 + Math.random() * 5000 };
  paint(face);
  live.add(face);
  faceOfCanvas.set(canvas, face);
  return canvas;
}

let lastTick = 0;
function tick(now) {
  requestAnimationFrame(tick);
  if (reduceMotion.matches || document.hidden || now - lastTick < 140) return;
  lastTick = now;
  for (const face of live) {
    if (!face.canvas.isConnected) {
      live.delete(face);
      continue;
    }
    const blink = now >= face.nextBlink && now < face.nextBlink + 140;
    if (now >= face.nextBlink + 140) face.nextBlink = now + 2500 + Math.random() * 6000;
    const talk = face.talking && Math.floor(now / 140) % 2 === 0;
    if (blink !== face.blink || talk !== face.talk) {
      face.blink = blink;
      face.talk = talk;
      paint(face);
    }
  }
}
requestAnimationFrame(tick);
