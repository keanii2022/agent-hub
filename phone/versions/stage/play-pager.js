// The pager: tap it and it buzzes, hops and lights up. Its little screen shows this phone's real time of day in
// chunky pixels and nothing else, so it can never look like a message that isn't there.

import * as THREE from "./three.js";
import { atRest, clockWords, snapToRest, springOf, stepSpring } from "./play-springs.js";
import { tick } from "./play-tick.js";
import { ownOutline } from "./play-view.js";

const DIGITS = {
  0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  6: ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  ":": ["0", "0", "1", "0", "1", "0", "0"],
};
const TALL_DOTS = 7;
const PAPER = "#a9bd8c";
const UNLIT = "rgba(38, 52, 28, 0.07)";
const LIT = "#0b1307";
const GAP_PX = 1;
const GLOW = { rest: 0.42, bright: 1.15 };
const BUZZES = [0, 0.32];

/** The screen's picture: a grid of dots across the whole face, with the time lit in the middle. */
function drawTime(canvas, words) {
  const pen = canvas.getContext("2d");
  if (pen === null) return;
  const letters = [...words].map((letter) => DIGITS[letter]);
  const wide = letters.reduce((sum, rows) => sum + rows[0].length + 1, -1);
  // Room for the widest time there is, so the digits stay one size all day.
  const dot = Math.floor(Math.min(canvas.width / 27, canvas.height / (TALL_DOTS + 1.6)));
  const across = Math.floor(canvas.width / dot);
  const down = Math.floor(canvas.height / dot);
  const left = (canvas.width - across * dot) / 2;
  const top = (canvas.height - down * dot) / 2;
  pen.fillStyle = PAPER;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = UNLIT;
  for (let row = 0; row < down; row += 1) for (let column = 0; column < across; column += 1) pen.fillRect(left + column * dot, top + row * dot, dot - GAP_PX, dot - GAP_PX);
  pen.fillStyle = LIT;
  let column = Math.round((across - wide) / 2);
  const row = Math.round((down - TALL_DOTS) / 2);
  for (const rows of letters) {
    rows.forEach((line, y) => [...line].forEach((lit, x) => {
      if (lit === "1") pen.fillRect(left + (column + x) * dot, top + (row + y) * dot, dot - GAP_PX, dot - GAP_PX);
    }));
    column += rows[0].length + 1;
  }
}

/** The face's own flat directions, read off its corners, so the picture sits upright however the part was made. */
function faceOf(mesh) {
  const place = mesh.geometry.getAttribute("position");
  const normal = new THREE.Vector3();
  const each = new THREE.Vector3();
  const normals = mesh.geometry.getAttribute("normal");
  for (let index = 0; index < normals.count; index += 1) normal.add(each.fromBufferAttribute(normals, index));
  normal.normalize();
  const up = new THREE.Vector3(0, 1, 0);
  if (Math.abs(normal.y) > 0.9) up.set(0, 0, -Math.sign(normal.y));
  const right = new THREE.Vector3().crossVectors(up, normal).normalize();
  up.crossVectors(normal, right).normalize();
  const span = { left: Infinity, right: -Infinity, low: Infinity, high: -Infinity };
  for (let index = 0; index < place.count; index += 1) {
    each.fromBufferAttribute(place, index);
    span.left = Math.min(span.left, each.dot(right));
    span.right = Math.max(span.right, each.dot(right));
    span.low = Math.min(span.low, each.dot(up));
    span.high = Math.max(span.high, each.dot(up));
  }
  const wide = Math.max(span.right - span.left, 1e-6);
  const high = Math.max(span.high - span.low, 1e-6);
  const spots = new Float32Array(place.count * 2);
  for (let index = 0; index < place.count; index += 1) {
    each.fromBufferAttribute(place, index);
    spots[index * 2] = (each.dot(right) - span.left) / wide;
    spots[index * 2 + 1] = (each.dot(up) - span.low) / high;
  }
  return { spots, aspect: wide / high };
}

function litScreen(part) {
  let mesh = null;
  part.traverse((each) => {
    if (mesh === null && each.isMesh) mesh = each;
  });
  if (mesh === null) return null;
  const { spots, aspect } = faceOf(mesh);
  mesh.geometry = mesh.geometry.clone();
  mesh.geometry.setAttribute("uv", new THREE.BufferAttribute(spots, 2));
  const canvas = document.createElement("canvas");
  canvas.width = 464;
  canvas.height = Math.max(64, Math.round(464 / aspect));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const glass = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: texture, emissiveIntensity: GLOW.rest, roughness: 0.45, metalness: 0 });
  mesh.material = glass;
  return { canvas, texture, glass, geometry: mesh.geometry };
}

/** Which way a button goes in: against whichever of its own two directions it sticks out along the most. */
function buttonOf(part) {
  const outline = ownOutline(part);
  const axis = outline.max.z > outline.max.y ? "z" : "y";
  return { part, axis, rest: part.position[axis], deep: Math.max(outline.max[axis], 0.004) * 0.7, push: springOf(0.12, 0.55), held: false, letGoIn: 0 };
}

export function pagerToy({ body, parts, view }) {
  const screen = litScreen(parts.get("screen"));
  const buttons = ["button-left", "button-right"].flatMap((name) => (parts.has(name) ? [buttonOf(parts.get(name))] : []));
  const halfDay = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;
  const glow = springOf(0.55, 0.6, GLOW.rest);
  let minute = -1;
  let since = Infinity;
  let buzzed = BUZZES.length;
  let litFor = 0;
  let spinWay = 1;
  let shownWords = "";

  function press(button) {
    button.held = true;
    button.push.target = button.deep;
    tick(6);
  }
  function letUp(button) {
    button.held = false;
    // A quick tap still has to go all the way in to be seen.
    button.letGoIn = 0.07;
  }
  function brighten(seconds) {
    glow.target = GLOW.bright;
    litFor = Math.max(litFor, seconds);
  }
  function buzz() {
    since = 0;
    buzzed = 0;
    brighten(1.6);
    body.jump(1.5);
    body.kick(body.tipY, 3.4 * spinWay);
    body.kick(body.tipZ, -1.3 * spinWay);
    spinWay = -spinWay;
    tick([30, 60, 30]);
  }

  return {
    kind: "pager",
    take(finger) {
      const button = buttons.find((each) => view.near(each.part, finger, 10));
      if (button === undefined) return null;
      press(button);
      brighten(0.8);
      return {
        move() {},
        end(tapped) {
          letUp(button);
          if (tapped) buzz();
        },
      };
    },
    tapped() {
      buzz();
      return true;
    },
    always() {
      const now = Math.floor(Date.now() / 60_000);
      if (now === minute || screen === null) return;
      minute = now;
      const time = new Date();
      shownWords = clockWords(time.getHours(), time.getMinutes(), halfDay);
      drawTime(screen.canvas, shownWords);
      screen.texture.needsUpdate = true;
    },
    step(slice, calm) {
      since += slice;
      while (buzzed < BUZZES.length && since >= BUZZES[buzzed]) {
        body.buzz(0.016, 190);
        buzzed += 1;
      }
      if (litFor > 0) {
        litFor -= slice;
        if (litFor <= 0) glow.target = GLOW.rest;
      }
      stepSpring(glow, slice, calm);
      for (const button of buttons) {
        if (!button.held && button.letGoIn > 0) {
          button.letGoIn -= slice;
          if (button.letGoIn <= 0) button.push.target = 0;
        }
        stepSpring(button.push, slice, calm);
      }
    },
    show() {
      if (screen !== null) screen.glass.emissiveIntensity = glow.value;
      for (const button of buttons) button.part.position[button.axis] = button.rest - Math.max(-0.2 * button.deep, button.push.value);
    },
    goHome() {
      for (const button of buttons) {
        button.held = false;
        button.letGoIn = 0;
        button.push.target = 0;
      }
      litFor = 0;
      glow.target = GLOW.rest;
    },
    quiet: () => litFor <= 0 && atRest(glow, 0.002) && buttons.every(buttonStill),
    settle() {
      snapToRest(glow);
      for (const button of buttons) snapToRest(button.push);
      since = Infinity;
      buzzed = BUZZES.length;
    },
    dispose() {
      screen?.texture.dispose();
      screen?.glass.dispose();
      screen?.geometry.dispose();
    },
    look: () => ({ words: shownWords, glow: glow.value, pressed: buttons.map((button) => button.push.value) }),
  };
}

const buttonStill = (button) => !button.held && button.letGoIn <= 0 && atRest(button.push, 0.0004);
