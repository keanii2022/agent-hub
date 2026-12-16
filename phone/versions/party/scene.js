// The camp, drawn on one small canvas and scaled up crisp: the sky for the
// real hour, the quest signposts on the horizon, the fire, the cart and the
// anvil, and the party wherever the hub says each member is. Layout lives
// here too, so the tap targets over the canvas sit exactly on what's drawn.

import { drawBanner, drawMember } from "/phone/versions/party/sprites.js";

export const WIDTH = 160;
export const HEIGHT = 150;
const HORIZON = 56;
const FIRE = { x: 80, y: 100 };
const SPRITE_W = 16;
const SPRITE_H = 18;
export const SIGNS_AT_MOST = 6;

/** The sky's look for an hour of the day: night, dawn, day or dusk. */
export function skyOf(hour) {
  if (hour < 6 || hour >= 20) return { name: "night", top: "#0b0a1c", low: "#211c40", ground: "#16201b", far: "#151428", near: "#1a1830", stars: true, glow: 0.34 };
  if (hour < 8) return { name: "dawn", top: "#2a2754", low: "#d98a6a", ground: "#2b3a2c", far: "#3a2f52", near: "#2c2742", stars: false, glow: 0.18 };
  if (hour < 17) return { name: "day", top: "#5d93c9", low: "#bfe0f0", ground: "#3f6a45", far: "#6f8fae", near: "#557a8e", stars: false, glow: 0.1 };
  return { name: "dusk", top: "#2b2350", low: "#e07a5f", ground: "#26332a", far: "#3d2d55", near: "#2d2642", stars: false, glow: 0.22 };
}

/**
 * Where everything stands. `members` are { agent, gear, at } where `at` is
 * "fire", "front" (needs Keani) or a quest's name; `quests` are the signs.
 * Answers positions in canvas pixels plus each thing's tap box.
 */
export function layoutOf(quests, members) {
  const shown = quests.slice(0, SIGNS_AT_MOST);
  const gap = WIDTH / (shown.length + 1);
  const signs = shown.map((quest, at) => ({ ...quest, x: Math.round(gap * (at + 1)) - 6, box: { x: Math.round(gap * (at + 1)) - 12, y: 30, w: 24, h: 30 } }));
  const atFire = members.filter((member) => member.at === "fire");
  const front = members.filter((member) => member.at === "front");
  const placed = [];
  // Around the fire, leaving its front open for whoever walks up to Keani.
  atFire.forEach((member, at) => {
    const span = atFire.length === 1 ? 0 : 280 / (atFire.length - 1);
    const angle = ((130 + at * span) * Math.PI) / 180;
    const x = Math.round(FIRE.x + 46 * Math.cos(angle));
    const y = Math.round(FIRE.y + 20 * Math.sin(angle));
    placed.push({ ...member, x: x - SPRITE_W / 2, y: y - SPRITE_H + 2 });
  });
  front.forEach((member, at) => {
    const x = Math.round(FIRE.x + (at - (front.length - 1) / 2) * 22);
    placed.push({ ...member, x: x - SPRITE_W / 2, y: HEIGHT - SPRITE_H - 2, front: true });
  });
  for (const member of members.filter((each) => each.at !== "fire" && each.at !== "front")) {
    const sign = signs.find((each) => each.project === member.at);
    const beside = placed.filter((each) => each.quest === member.at).length;
    if (sign === undefined) placed.push({ ...member, x: FIRE.x - 8, y: FIRE.y - 30 });
    else placed.push({ ...member, quest: member.at, x: sign.x + 6 + beside * 7, y: HORIZON - SPRITE_H + 4 });
  }
  placed.sort((one, other) => one.y - other.y);
  return {
    signs,
    members: placed.map((member) => ({ ...member, box: { x: member.x, y: member.y - (member.front ? 6 : 2), w: SPRITE_W, h: SPRITE_H + (member.front ? 6 : 2) } })),
    fire: { box: { x: FIRE.x - 12, y: FIRE.y - 16, w: 24, h: 22 } },
    cart: { box: { x: 0, y: 110, w: 30, h: 26 } },
    anvil: { box: { x: 132, y: 114, w: 28, h: 24 } },
    hiddenSigns: Math.max(0, quests.length - SIGNS_AT_MOST),
  };
}

const memberCanvases = new Map();
function memberImage(agent, how, frame) {
  let canvas = memberCanvases.get(agent);
  if (canvas === undefined) {
    canvas = document.createElement("canvas");
    canvas.width = SPRITE_W;
    canvas.height = SPRITE_H;
    memberCanvases.set(agent, canvas);
  }
  drawMember(canvas, agent, { ...how, frame });
  return canvas;
}

const bannerCanvas = document.createElement("canvas");
bannerCanvas.width = 14;
bannerCanvas.height = 16;

function px(context, colour, x, y, w = 1, h = 1) {
  context.fillStyle = colour;
  context.fillRect(x, y, w, h);
}

function drawSky(context, sky, frame, still) {
  const gradient = context.createLinearGradient(0, 0, 0, HORIZON);
  gradient.addColorStop(0, sky.top);
  gradient.addColorStop(1, sky.low);
  context.fillStyle = gradient;
  context.fillRect(0, 0, WIDTH, HORIZON);
  if (sky.stars) {
    // Fixed stars, scattered the same way every night; a few take turns twinkling.
    for (let at = 0; at < 34; at += 1) {
      const scatter = Math.imul(at + 1, 2654435761) >>> 0;
      const x = scatter % WIDTH;
      const y = (scatter >>> 9) % (HORIZON - 16);
      const twinkle = !still && (at + Math.floor(frame / 3)) % 11 === 0;
      px(context, twinkle ? "#ffffff" : at % 3 === 0 ? "#9a9cc8" : "#5d5f8c", x, y);
    }
    px(context, "#f3efd2", 129, 7, 4, 1);
    px(context, "#f3efd2", 128, 8, 6, 4);
    px(context, "#f3efd2", 129, 12, 4, 1);
    px(context, "#d9d3b0", 130, 9, 1, 1);
    px(context, "#d9d3b0", 132, 11, 1, 1);
  } else if (sky.name === "day") {
    px(context, "#fff3b0", 126, 8, 8, 8);
    px(context, "#ffe27a", 127, 9, 6, 6);
  }
  // Far and near hills, stepped so they read as pixels.
  for (let x = 0; x < WIDTH; x += 1) {
    const far = HORIZON - 10 - Math.round(5 * Math.sin(x / 17) + 3 * Math.sin(x / 7.3));
    px(context, sky.far, x, far, 1, HORIZON - far);
    const near = HORIZON - 4 - Math.round(3 * Math.sin(x / 11 + 2));
    px(context, sky.near, x, near, 1, HORIZON - near);
  }
  px(context, sky.ground, 0, HORIZON, WIDTH, HEIGHT - HORIZON);
  // Grass tufts, fixed.
  for (let at = 0; at < 40; at += 1) px(context, "rgba(255,255,255,0.06)", (at * 37) % WIDTH, HORIZON + 4 + ((at * 23) % (HEIGHT - HORIZON - 6)), 1, 1);
}

function drawSign(context, sign) {
  drawBanner(bannerCanvas, sign.project, sign.done, sign.total);
  context.drawImage(bannerCanvas, sign.x - 1, 36);
  px(context, "rgba(0,0,0,0.25)", sign.x - 2, HORIZON + 2, 6, 1);
  if (sign.light === "needs-you") {
    px(context, "#f4c542", sign.x + 5, 30, 2, 4);
    px(context, "#f4c542", sign.x + 5, 35, 2, 1);
  }
}

/**
 * The fire. `heat` (0 to 3) is how much the crew learned this week, so a
 * week of study burns brighter and a quiet week is embers.
 */
function drawFire(context, sky, heat, frame, still) {
  const reach = 34 + heat * 12;
  const glow = context.createRadialGradient(FIRE.x, FIRE.y - 4, 2, FIRE.x, FIRE.y - 4, reach);
  const flicker = still ? 1 : 0.9 + 0.1 * Math.sin(frame * 1.7);
  glow.addColorStop(0, `rgba(255,170,80,${(sky.glow + heat * 0.05) * flicker})`);
  glow.addColorStop(1, "rgba(255,170,80,0)");
  context.fillStyle = glow;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  for (const [x, y] of [[-9, 2], [-5, 4], [0, 5], [5, 4], [9, 2]]) px(context, "#5b5a66", FIRE.x + x - 1, FIRE.y + y - 1, 3, 2);
  px(context, "#6b4426", FIRE.x - 7, FIRE.y, 14, 2);
  px(context, "#4e301a", FIRE.x - 5, FIRE.y + 1, 10, 1);
  const tall = 4 + heat * 2;
  for (let row = -tall; row <= -1; row += 1) {
    const width = Math.max(1, Math.round((7 + heat) * (1 - (Math.abs(row + tall * 0.4) / tall))));
    const sway = still || row > -3 ? 0 : Math.round(Math.sin(frame * 1.3 + row) * 0.6);
    const share = -row / tall;
    px(context, share > 0.66 ? "#ffde6b" : share > 0.33 ? "#ff9f43" : "#e8553f", FIRE.x - Math.floor(width / 2) + sway, FIRE.y + row, width, 1);
  }
  if (heat === 0) px(context, "#ff9f43", FIRE.x - 2, FIRE.y - 1, 4, 1);
  if (!still && heat > 0) {
    for (let spark = 0; spark < heat; spark += 1) {
      const rise = (frame + spark * 5) % 14;
      px(context, rise < 7 ? "#ffde6b" : "#ff9f43", FIRE.x - 3 + ((spark * 5 + frame) % 7), FIRE.y - tall - 2 - rise, 1, 1);
    }
  }
}

function drawCart(context, busy) {
  const y = 32;
  px(context, "#7a5534", 4, 86 + y, 22, 8);
  px(context, "#9b6c43", 4, 86 + y, 22, 2);
  px(context, "#5a3d24", 1, 90 + y, 4, 1);
  px(context, "#d9c9a3", 6, 76 + y, 18, 10);
  px(context, "#c4b38a", 6, 76 + y, 18, 2);
  px(context, "#2b2018", 7, 94 + y, 5, 5);
  px(context, "#2b2018", 18, 94 + y, 5, 5);
  px(context, "#8a7a5c", 9, 96 + y, 1, 1);
  px(context, "#8a7a5c", 20, 96 + y, 1, 1);
  // A coin sign, lit when the money crew has something for Keani.
  px(context, busy ? "#f4c542" : "#8c7a3c", 13, 79 + y, 4, 4);
  px(context, busy ? "#fff3b0" : "#a8955a", 14, 80 + y, 1, 1);
}

function drawAnvil(context, broken, frame, still) {
  const y = 28;
  px(context, "#5f5f6c", 136, 90 + y, 20, 3);
  px(context, "#4a4a55", 138, 93 + y, 16, 3);
  px(context, "#3a3a44", 142, 96 + y, 8, 5);
  px(context, "#2e2e36", 139, 100 + y, 14, 2);
  px(context, "#7a5534", 156, 84 + y, 1, 18);
  px(context, "#9aa3b5", 154, 84 + y, 4, 2);
  if (!broken) return;
  px(context, "#e8553f", 145, 89 + y, 2, 1);
  for (let puff = 0; puff < 3; puff += 1) {
    const rise = still ? puff * 5 : (frame + puff * 4) % 14;
    px(context, `rgba(190,190,205,${0.55 - rise / 30})`, 143 + ((puff * 3 + Math.floor(rise / 3)) % 5), 86 + y - rise, 2, 2);
  }
}

function drawBang(context, x, y, frame, still) {
  const lift = still ? 0 : frame % 4 < 2 ? 1 : 0;
  px(context, "#14121c", x + 5, y - 10 - lift, 6, 10);
  px(context, "#f4c542", x + 6, y - 9 - lift, 4, 5);
  px(context, "#f4c542", x + 6, y - 3 - lift, 4, 2);
}

function drawScroll(context, x, y) {
  px(context, "#f2ecd9", x + 12, y - 2, 4, 3);
  px(context, "#b89a5a", x + 12, y - 2, 1, 3);
  px(context, "#b89a5a", x + 15, y - 2, 1, 3);
}

/** A gold arrow over a member who grew since the last visit. */
function drawGrowth(context, x, y, frame, still) {
  const lift = still ? 0 : frame % 6 < 3 ? 1 : 0;
  for (const [dx, dy, w] of [[7, -8, 2], [6, -7, 4], [5, -6, 6], [7, -5, 2], [7, -4, 2]]) px(context, "#f4c542", x + dx, y + dy - lift, w, 1);
  if (!still) for (const [dx, dy] of [[-1, 3], [16, 5], [1, -2], [14, -1]]) if ((dx + dy + frame) % 3 === 0) px(context, "#fff3b0", x + dx, y + dy);
}

/** The small pointer over whoever the dialogue box is talking with. */
function drawPointer(context, x, y, frame, still) {
  const lift = still ? 0 : frame % 6 < 3 ? 1 : 0;
  for (const [dx, dy, w] of [[5, -6, 6], [6, -5, 4], [7, -4, 2]]) px(context, "#ffffff", x + dx, y + dy - lift, w, 1);
}

/** Draws the whole camp for this tick. */
export function drawScene(context, { sky, layout, frame, still }) {
  context.imageSmoothingEnabled = false;
  drawSky(context, sky, frame, still);
  for (const sign of layout.signs) drawSign(context, sign);
  drawCart(context, layout.cartBusy);
  drawAnvil(context, layout.anvilBroken, frame, still);
  const behind = layout.members.filter((member) => member.y + SPRITE_H < FIRE.y + 2);
  const before = layout.members.filter((member) => member.y + SPRITE_H >= FIRE.y + 2);
  const drawOne = (member) => {
    const hop = member.growing && !still && frame % 4 < 2 ? 2 : 0;
    px(context, "rgba(0,0,0,0.28)", member.x + 3, member.y + SPRITE_H - 1, 10, 1);
    context.drawImage(memberImage(member.agent, { gear: member.gear, mood: member.mood }, still ? 0 : frame), member.x, member.y - hop);
    if (member.front) drawBang(context, member.x, member.y, frame, still);
    else if (member.growing) drawGrowth(context, member.x, member.y - hop, frame, still);
    else if (member.agent === layout.selected) drawPointer(context, member.x, member.y, frame, still);
    if (member.scroll) drawScroll(context, member.x, member.y);
  };
  behind.forEach(drawOne);
  drawFire(context, sky, layout.heat ?? 0, frame, still);
  before.forEach(drawOne);
}
