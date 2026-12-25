// The crew and their Hall: each member as a standee cut from their clay sprite sheet
// (or their 3D body, once one is made), with a contact shadow and a warm glow when they
// wait on Keani, gathered loosely round the community hall building.
import * as THREE from "./three.js";
import { button } from "../home/api.js";
import { nameOf } from "../home/people.js";
import { FRAME, SHEETS, sheetOf } from "../home/sprites.js";
import { frameAt, onceFrameAt } from "./crew-words.js";
import { crewLightOf, hasCrewLight } from "./state-lights.js";

export const STANDEE_HEIGHT = 1.0;
const STANDEE_WIDTH = (STANDEE_HEIGHT * FRAME.w) / FRAME.h;
/** The sheets' floor line sits this far up the frame, so feet land on y = 0. */
const FEET_UP = STANDEE_HEIGHT * (1 - FRAME.feetY / FRAME.h);
/** Only the middle of a frame holds the body; a tap on its clear edges falls through. */
const BODY_SPAN = [0.24, 0.76];

const textures = new THREE.TextureLoader();
const models = new THREE.GLTFLoader();

function softDisc(inner, outer) {
  const size = 128;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, inner);
  fade.addColorStop(1, outer);
  brush.fillStyle = fade;
  brush.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(paint);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const standeeShape = new THREE.PlaneGeometry(STANDEE_WIDTH, STANDEE_HEIGHT).translate(0, STANDEE_HEIGHT / 2 - FEET_UP, 0);
const shadowShape = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const shadowLook = new THREE.MeshBasicMaterial({ map: softDisc("rgba(0,0,0,0.55)", "rgba(0,0,0,0)"), transparent: true, depthWrite: false });
const glowLook = new THREE.MeshBasicMaterial({ map: softDisc("rgba(255,196,110,0.55)", "rgba(255,196,110,0)"), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
const glowShape = new THREE.PlaneGeometry(STANDEE_WIDTH * 1.5, STANDEE_HEIGHT * 1.15).translate(0, STANDEE_HEIGHT * 0.42, -0.02);

function sheetTexture(address, frames) {
  const texture = textures.load(address);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.repeat.set(1 / frames, 1);
  texture.anisotropy = 4;
  return texture;
}

/** One member: the face group turns to the camera; the shadow stays on the floor. */
function standeeOf(agent, index, onTap) {
  const group = new THREE.Group();
  const face = new THREE.Group();
  const idle = sheetTexture(sheetOf("idle", agent), SHEETS.idle.frames);
  const look = new THREE.MeshBasicMaterial({ map: idle, alphaTest: 0.5, alphaToCoverage: true, toneMapped: false });
  const body = new THREE.Mesh(standeeShape, look);
  body.userData.standee = true;
  const glow = new THREE.Mesh(glowShape, glowLook.clone());
  glow.visible = false;
  glow.raycast = () => {};
  face.add(glow, body);
  const shadow = new THREE.Mesh(shadowShape, shadowLook.clone());
  shadow.scale.set(0.62, 1, 0.62);
  shadow.position.y = 0.004;
  group.add(shadow, face);
  const label = button("tag glass", nameOf(agent), (event) => onTap(piece, event.detail === 0), `${nameOf(agent)}, crew`);
  label.dataset.agent = agent;
  const piece = {
    kind: "member",
    agent,
    group,
    face,
    body,
    look,
    glow,
    shadow,
    idle,
    arrive: null,
    model: null,
    pose: null,
    yaw: 0,
    lastTime: -1,
    label,
    waiting: false,
    busy: { thinking: false, working: false },
    light: null,
    home: new THREE.Vector3(),
    phase: (index * 5) % SHEETS.idle.frames,
    bob: index * 1.3,
    arrivedAt: -1,
    dim: 1,
    sharp: null,
    fading: false,
    nameBox: { left: 0, right: 0, top: 0, bottom: 0 },
    nameSize: { w: 0, h: 0, words: 0, box: 0 },
    bodyBox: { left: 0, right: 0, top: 0, bottom: 0 },
    nameDepth: 0,
    nameWant: 0,
    nameRoom: 1,
    nameShown: false,
  };
  return piece;
}

/** A made 3D body takes the sprite's place, scaled to the same height, feet on the floor. */
export function swapInBody(piece, address, isCurrent) {
  models.load(
    address,
    (gltf) => {
      if (!isCurrent(piece)) return;
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      model.scale.setScalar(STANDEE_HEIGHT / Math.max(size.y, 0.001));
      box.setFromObject(model);
      model.position.y -= box.min.y;
      model.traverse((part) => {
        if (part.isMesh) part.userData.standee = true;
      });
      if (hasCrewLight(piece.agent)) piece.light = crewLightOf(model);
      // The body has no rig, so it moves as one piece: `pose` turns and breathes round its feet.
      const pose = new THREE.Group();
      pose.add(model);
      piece.face.remove(piece.body);
      piece.face.add(pose);
      piece.model = model;
      piece.pose = pose;
      piece.dim = -1;
    },
    undefined,
    () => {},
  );
}

export function membersOf(list, onTap) {
  return list.map((entry, index) => standeeOf(entry.agent, index, onTap));
}

/** Turns to face Keani: plays their arrive sheet once, then holds its last frame. */
export function faceForward(piece, time, still) {
  if (piece.model !== null) {
    piece.arrivedAt = still ? -Infinity : time;
    return;
  }
  if (piece.sharp === null) piece.sharp = sharpOf(piece);
  if (piece.arrive === null) piece.arrive = sheetTexture(sheetOf("arrive", piece.agent), SHEETS.arrive.frames);
  piece.look.map = piece.arrive;
  piece.arrivedAt = still ? -Infinity : time;
}

export function backToIdle(piece) {
  piece.arrivedAt = -1;
  if (piece.model !== null) return;
  piece.look.map = piece.idle;
}

const measuring = document.createElement("canvas");

/** Where the body sits inside a sprite frame (0 to 1 from the frame's top left), read off the sheet's first frame. */
function bodyBoxOf(image, frames) {
  const width = Math.round(image.width / frames);
  const height = image.height;
  measuring.width = width;
  measuring.height = height;
  const brush = measuring.getContext("2d", { willReadFrequently: true });
  brush.clearRect(0, 0, width, height);
  brush.drawImage(image, 0, 0, width, height, 0, 0, width, height);
  const { data } = brush.getImageData(0, 0, width, height);
  let left = width;
  let right = 0;
  let top = height;
  let bottom = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] < 128) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right <= left || bottom <= top) return null;
  return { left: left / width, right: right / width, top: top / height, bottom: bottom / height };
}

/**
 * The sharp close-up: the member's 1024px cutout on its own plane, sized and placed over the
 * sprite's body so the two can crossfade. Hidden until it loads.
 */
function sharpOf(piece) {
  const look = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), look);
  mesh.visible = false;
  mesh.raycast = () => {};
  mesh.position.z = 0.01;
  piece.face.add(mesh);
  const sharp = { mesh, look, ready: false };
  look.map = textures.load(`/api/crew-bodies/${piece.agent}.png`, (texture) => {
    const image = texture.image;
    const box = piece.idle.image ? bodyBoxOf(piece.idle.image, SHEETS.idle.frames) : null;
    const span = box ?? { left: 0.3, right: 0.7, top: 0.12, bottom: FRAME.feetY / FRAME.h };
    const tall = STANDEE_HEIGHT * (span.bottom - span.top) * 1.04;
    const feet = STANDEE_HEIGHT * (1 - span.bottom) - FEET_UP;
    mesh.scale.set((tall * image.width) / image.height, tall, 1);
    mesh.position.set(STANDEE_WIDTH * ((span.left + span.right) / 2 - 0.5), feet + tall / 2 - STANDEE_HEIGHT * 0.01, 0.01);
    sharp.ready = true;
  });
  look.map.colorSpace = THREE.SRGBColorSpace;
  look.map.anisotropy = 8;
  return sharp;
}

/** The sprite gives way to the sharp cutout: alpha-tested while solid (crisp edges), blended only while it fades. */
function fadeSprite(piece, amount) {
  const fading = amount < 0.999;
  if (fading !== piece.fading) {
    piece.fading = fading;
    piece.look.transparent = fading;
    piece.look.alphaTest = fading ? 0.02 : 0.5;
    piece.look.alphaToCoverage = !fading;
    piece.look.depthWrite = !fading;
    piece.look.needsUpdate = true;
  }
  piece.look.opacity = amount;
}

/**
 * One frame of a member: the sheet frame, the float, the glow, the dim. `ringTurn` keeps them facing the camera;
 * `sharp` (0 to 1) crossfades to the sharp cutout for the close-up.
 */
export function animateMember(piece, time, moving, ringTurn, dim, sharp = 0) {
  piece.face.rotation.y = -ringTurn;
  if (piece.model === null) {
    if (piece.arrivedAt !== -1) {
      const frame = piece.arrivedAt === -Infinity ? SHEETS.arrive.frames - 1 : onceFrameAt(time - piece.arrivedAt, SHEETS.arrive.fps, SHEETS.arrive.frames);
      piece.arrive.offset.x = frame / SHEETS.arrive.frames;
    } else {
      piece.idle.offset.x = (moving ? frameAt(time, SHEETS.idle.fps, SHEETS.idle.frames, piece.phase) : 0) / SHEETS.idle.frames;
    }
  } else animateBody(piece, time, moving);
  const lift = moving ? 0.03 + Math.sin(time * 1.1 + piece.bob) * 0.025 : 0.03;
  piece.face.position.y = lift;
  piece.shadow.scale.setScalar(0.62 - lift * 1.4);
  piece.shadow.material.opacity = (1 - lift * 4) * dim;
  if (piece.sharp !== null) {
    const shown = piece.sharp.ready ? sharp : 0;
    piece.sharp.mesh.visible = shown > 0.001;
    piece.sharp.look.opacity = shown;
    fadeSprite(piece, 1 - shown);
  }
  piece.glow.visible = piece.waiting;
  if (piece.waiting) piece.glow.material.opacity = (moving ? 0.75 + 0.25 * Math.sin(time * 2.4) : 0.9) * dim;
  if (dim !== piece.dim) {
    piece.dim = dim;
    const shade = 0.14 + 0.86 * dim;
    if (piece.model === null) piece.look.color.setScalar(shade);
    else darken(piece.model, shade);
  }
}

/** How far (radians) an idle body looks round to either side, and how long its turn-to-face hop lasts (s). */
const LOOK_ROUND = 0.4;
const HOP_SECONDS = 0.45;

/**
 * The 3D body's stand-in for the sprite sheets: idle, it breathes, sways and looks round; facing Keani,
 * it turns to the front with a small hop. Holding still (reduced motion), it just faces the front.
 */
function animateBody(piece, time, moving) {
  const pose = piece.pose;
  const step = piece.lastTime < 0 ? 0 : Math.min(time - piece.lastTime, 0.1);
  piece.lastTime = time;
  const facing = piece.arrivedAt !== -1;
  const want = moving && !facing ? Math.sin(time * 0.3 + piece.bob) * LOOK_ROUND : 0;
  if (!moving || piece.arrivedAt === -Infinity) piece.yaw = want;
  else piece.yaw += (want - piece.yaw) * (1 - Math.exp(-step * (facing ? 10 : 2)));
  pose.rotation.y = piece.yaw;
  const breath = moving ? Math.sin(time * 1.7 + piece.bob) : 0;
  pose.scale.set(1 - breath * 0.008, 1 + breath * 0.015, 1 - breath * 0.008);
  pose.rotation.z = moving ? Math.sin(time * 0.8 + piece.bob) * 0.03 : 0;
  const hop = facing && moving && Number.isFinite(piece.arrivedAt) ? (time - piece.arrivedAt) / HOP_SECONDS : 1;
  pose.position.y = hop < 1 ? Math.sin(hop * Math.PI) * 0.07 : 0;
}

function darken(model, shade) {
  model.traverse((part) => {
    if (!part.isMesh) return;
    for (const material of [part.material].flat()) {
      if (material.color === undefined) continue;
      material.userData.baseColor ??= material.color.clone();
      material.color.copy(material.userData.baseColor).multiplyScalar(shade);
    }
  });
}

/** The body inside a sprite frame, roughly: below the frame's clear top, across its middle. */
const BODY_TALL = STANDEE_HEIGHT * (FRAME.feetY / FRAME.h - 0.12);
const BODY_WIDE = STANDEE_WIDTH * 0.4;
const NAME_FADE_MS = 250;
/** A name's box starts this far above its spot (the negative margin on .label, .tag in stage.css). */
const NAME_LIFT_PX = 8;
/** A little air either side of a name's words when checking it against its neighbours. */
const NAME_SIDE_PX = 3;
const textRange = document.createRange();
/** Front-row names (and the hall's) always show: only another name can push them out, never a body. */
const FRONT_ROW = 0.84;
/** How far a name may slide sideways to make room. */
const NAME_SLIDE_PX = 10;
/** Names keep at least this much clear space between their tap boxes. */
const NAME_GAP_PX = 8;
/** A hidden name waits for this much clear space before it comes back, so it can't flicker on an edge. */
const NAME_CLEARANCE_PX = 6;
/** The small second line under some names (a project's purpose, what someone's doing): its height and the gap above it, matching stage.css. */
const subLinePx = () => (window.innerWidth >= 900 ? 16 : 13);

let fontsReady = false;
document.fonts?.ready.then(() => {
  fontsReady = true;
});

const feet = new THREE.Vector3();
const head = new THREE.Vector3();

/** Where a name sits on screen this frame, placed with `translate(x, y) translate(-50%, 0) scale(scale)` round its own middle. */
export function measureName(piece, x, y, scale, depth, want) {
  const size = piece.nameSize;
  if (size.w === 0 || !fontsReady) {
    // Names clear each other by the words you see, not the bigger invisible tap box around them.
    textRange.selectNodeContents(piece.label);
    const text = textRange.getBoundingClientRect();
    const sub = piece.label.dataset.sub ?? "";
    // The second line is drawn by CSS, so its width is guessed from its letters (it's set smaller than the name).
    size.w = Math.max(text.width / scale, sub.length * (window.innerWidth >= 900 ? 7 : 6)) + NAME_SIDE_PX * 2;
    size.words = text.height / scale;
    size.h = size.words + (sub === "" ? 0 : subLinePx());
    size.box = piece.label.offsetHeight;
  }
  const name = piece.nameBox;
  name.left = x - (size.w * scale) / 2;
  name.right = x + (size.w * scale) / 2;
  name.top = y - NAME_LIFT_PX + (size.box * (1 - scale)) / 2 + ((size.box - size.words) * scale) / 2;
  name.bottom = name.top + size.h * scale;
  piece.nameDepth = depth;
  piece.nameWant = want;
}

/** Where a member's name and body sit on screen this frame. */
export function measureMember(piece, camera, x, y, scale, depth, want) {
  measureName(piece, x, y, scale, depth, want);
  piece.group.getWorldPosition(feet);
  head.copy(feet);
  head.y += (BODY_TALL + piece.face.position.y) * piece.group.scale.y;
  feet.project(camera);
  head.project(camera);
  const body = piece.bodyBox;
  body.top = ((1 - head.y) * window.innerHeight) / 2;
  body.bottom = ((1 - feet.y) * window.innerHeight) / 2;
  const half = ((body.bottom - body.top) * BODY_WIDE) / BODY_TALL / 2;
  const middle = ((feet.x + 1) * window.innerWidth) / 2;
  body.left = middle - half;
  body.right = middle + half;
}

function overlaps(a, b, pad) {
  return a.left < b.right + pad && b.left < a.right + pad && a.top < b.bottom + pad && b.top < a.bottom + pad;
}

const frontFirst = (a, b) => b.nameDepth - a.nameDepth;
const order = [];
let lastSettled = 0;

/**
 * Names never sit on each other or on a body: front-most first, a name that would land on a
 * nearer name or well onto a nearer standee fades out over 250ms and waits until it has room. Run after measureMember.
 */
export function settleNames(members, still) {
  const now = performance.now();
  const step = still ? 1 : Math.min(1, (now - lastSettled) / NAME_FADE_MS);
  lastSettled = now;
  order.length = 0;
  for (const piece of members) order.push(piece);
  order.sort(frontFirst);
  for (let index = 0; index < order.length; index += 1) {
    const piece = order[index];
    // The extra room before a name comes back only stops flicker while things move; held still, room is room.
    const pad = NAME_GAP_PX + (piece.nameShown || still ? 0 : NAME_CLEARANCE_PX);
    // A name that just grazes a nearer one slides sideways to clear it instead of vanishing.
    let slide = 0;
    for (let ahead = 0; ahead < index; ahead += 1) {
      const nearer = order[ahead];
      // Slides go by where names want to be, not which are showing, so a slide can't flip a name and loop.
      if (nearer.nameWant <= 0.01 || !overlaps(piece.nameBox, nearer.nameBox, pad)) continue;
      const right = piece.nameBox.left + piece.nameBox.right > nearer.nameBox.left + nearer.nameBox.right;
      // The wider not-yet-shown gap, fixed, so the name can appear and the slide doesn't jump once it has.
      const gap = NAME_GAP_PX + NAME_CLEARANCE_PX + 1;
      const shift = right ? nearer.nameBox.right + gap - piece.nameBox.left : nearer.nameBox.left - gap - piece.nameBox.right;
      if (Math.abs(shift) > NAME_SLIDE_PX) continue;
      piece.nameBox.left += shift;
      piece.nameBox.right += shift;
      slide += shift;
    }
    // The stage doesn't re-place a still name every frame, so replace the last slide rather than stacking another.
    const placed = piece.label.style.transform.replace(/ translateX\([^)]*\)$/, "");
    piece.label.style.transform = slide === 0 ? placed : `${placed} translateX(${slide}px)`;
    // Every crew name and the Hall's always show (and any name marked alwaysShown): the layout keeps them apart,
    // and a name that vanished would hide who's there (or where to go). Only project names still give way.
    let room = piece.nameWant > 0.01;
    for (let ahead = 0; ahead < index && room && piece.kind !== "member" && piece.kind !== "hall" && piece.alwaysShown !== true; ahead += 1) {
      const nearer = order[ahead];
      if (nearer.nameShown && overlaps(piece.nameBox, nearer.nameBox, pad)) room = false;
      // Only the words landing on a nearer body hide a name, not the clear tap padding round them.
      else if (piece.nameDepth < FRONT_ROW && overlaps(piece.nameBox, nearer.bodyBox, pad - NAME_GAP_PX - piece.nameSize.h * 0.3)) room = false;
    }
    piece.nameShown = room;
    piece.nameRoom = room ? Math.min(1, piece.nameRoom + step) : Math.max(0, piece.nameRoom - step);
    const opacity = piece.nameWant * piece.nameRoom;
    piece.label.style.opacity = String(opacity);
    // A name too faint to see can't be tapped by accident; it still takes the keyboard.
    piece.label.classList.toggle("quiet", opacity < 0.2);
  }
}

/** Project names closer than this don't both show; the further one fades in over the next few px of air. */
const PART_GAP_PX = 8;
const PART_FADE_PX = 6;
/** How much further forward a hidden name must come to take over from one that's showing, so two level names don't trade places. */
const PART_HOLD = 0.01;
let lastParted = 0;

/** 0 when two names are too close to both show, 1 when there's room, in between as they part. */
function roomBetween(a, b) {
  const across = Math.max(a.left, b.left) - Math.min(a.right, b.right) + NAME_SIDE_PX * 2;
  const down = Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
  return THREE.MathUtils.clamp((Math.max(across, down) - PART_GAP_PX) / PART_FADE_PX, 0, 1);
}

/**
 * The turning ring's names: the one nearer the front stays, one further back gives way before they touch.
 * It goes by where they are, not by a timer, so names never cross while one is still fading, however fast the ring
 * turns. Only a change of who's in front is timed: the old name leaves first, then the new one comes in.
 * Run after measureName; the opacity to use is each piece's nameWant * nameRoom.
 */
export function partNames(pieces, still) {
  const now = performance.now();
  const step = still ? 1 : Math.min(1, (now - lastParted) / NAME_FADE_MS);
  lastParted = now;
  const rank = (piece) => piece.nameDepth + (piece.nameRoom > 0.5 ? PART_HOLD : 0);
  const nearest = pieces.map((piece) => ({ piece, rank: rank(piece) })).sort((a, b) => b.rank - a.rank || a.piece.seat - b.piece.seat);
  for (let index = 0; index < nearest.length; index += 1) {
    const { piece } = nearest[index];
    let cap = 1;
    let leavingFor = 1;
    let mustWait = false;
    for (let at = 0; at < nearest.length; at += 1) {
      const other = nearest[at].piece;
      if (at === index) continue;
      const room = roomBetween(piece.nameBox, other.nameBox);
      if (room === 1) continue;
      if (at > index) mustWait ||= piece.nameRoom === 0 && other.nameRoom > 0;
      else if (other.nameRoom > 0) cap = Math.min(cap, room);
      else if (!other.nameBlocked) leavingFor = Math.min(leavingFor, room);
    }
    piece.nameBlocked = cap === 0;
    if (piece.nameRoom > cap) piece.nameRoom = cap;
    else if (leavingFor < 1) piece.nameRoom = Math.max(Math.min(leavingFor, piece.nameRoom), piece.nameRoom - step);
    else if (!mustWait) piece.nameRoom = Math.min(cap, piece.nameRoom + step);
  }
}

/** Whether a ray hit landed on a member's body, not the clear edge of their frame. */
export function onBody(hit) {
  if (hit.object.userData.standee !== true) return false;
  if (hit.uv === undefined || !hit.object.geometry.parameters?.width) return true;
  return hit.uv.x > BODY_SPAN[0] && hit.uv.x < BODY_SPAN[1] && hit.uv.y < 0.95;
}

/** The Hall building, in stage units: this wide across its roof, with the stand-in's other sizes in proportion to the made model. */
export const HALL_BUILDING = { width: 2.8, depth: 1.93, height: 2.0, eave: 1.03 };

/** What someone on a job is doing, in one word under their name. */
const DOING = { hexx: "building", carmina: "testing", mello: "reviewing", sora: "designing", maya: "researching", mars: "writing", jig: "checking", neo: "teaching", "big-bro": "planning", benjamin: "counting" };
export const doingOf = (agent) => DOING[agent] ?? "working";

/**
 * On an upright phone with many projects: where everyone stands round the Hall, in the village's own space. One knot each side of the building,
 * C by the steps, and two loose groups out front at different depths. Nobody stands inside the Hall's
 * outline, and nobody stands in a column just in front of someone close behind, so a nearer head never
 * lands on a name. Each is `[across, forward]`: across as a share of `shape.x` (how far out the outermost
 * stands), forward as a share of `shape.z`. Listed in the crew's (alphabetical) order; past ten the rest
 * fill a line further out.
 */
const SPOTS = [
  [1.04, 0.14], // benjamin, beside the Hall, right
  [-0.16, 1.66], // big bro, out front, facing the door
  [-0.56, 1.14], // c, by the steps
  [-1.1, -0.22], // hexx, beside the Hall, left
  [-0.84, 1.8], // jig, front left
  [-1.04, 1.04], // mars, front left
  [-0.74, 0.32], // maya, beside the Hall, left
  [0.34, 1.34], // mello, front right
  [0.66, 0.9], // neo, front right
  [1.04, 1.28], // sora, front right
];

/**
 * A phone on its side has width and no height: one loose arc out from the Hall's sides, bending forward,
 * everyone in their own column so no head ever lands on a name.
 */
const SPOTS_WIDE = [
  [-0.62, 0.42], // benjamin
  [0.62, 0.24], // big bro
  [-0.26, 0.32], // c
  [0.78, 0.5], // hexx
  [-0.78, 0.62], // jig
  [-0.94, 0.95], // mars
  [-0.42, 0.0], // maya
  [0.3, 0.32], // mello
  [0.45, 0.08], // neo
  [0.94, 0.9], // sora
];

/**
 * A phone held upright: two even rows of five in front of the Hall, like a team lined up for its photo. Across is
 * a share of the shape's x; how far forward each row stands comes from `shape.rows`, set by the stage from where
 * the names really land on screen, so a row's heads always clear the names in front of them.
 */
const ROW_SEATS = 5;

/** On a wide screen: one even curve in front of the buildings, the ends back and the middle toward Keani. Shares of the shape's z. */
const ARC = { ends: 1.0, bow: 0.55 };

export function gatherSpotsOf(count, shape, wide = shape.wide) {
  if (shape.arc && !wide) {
    return Array.from({ length: count }, (_, index) => {
      const across = count === 1 ? 0 : (index / (count - 1)) * 2 - 1;
      return { x: across * shape.x, z: (ARC.ends + (1 - across * across) * ARC.bow) * shape.z };
    });
  }
  if (shape.tall && !wide && count <= ROW_SEATS * 2) {
    const rows = shape.rows ?? [1.15 * shape.z, 1.95 * shape.z];
    const back = Math.ceil(count / 2);
    return Array.from({ length: count }, (_, index) => {
      const row = index < back ? 0 : 1;
      const inRow = row === 0 ? back : count - back;
      const seat = row === 0 ? index : index - back;
      const across = inRow === 1 ? 0 : (seat / (inRow - 1)) * 2 - 1;
      return { x: across * shape.x, z: rows[row] };
    });
  }
  const spots = (wide ? SPOTS_WIDE : SPOTS).slice(0, count).map(([across, forward]) => ({ x: across * shape.x, z: forward * shape.z }));
  for (let index = SPOTS.length; index < count; index += 1) {
    const share = (index - SPOTS.length + 0.5) / (count - SPOTS.length);
    spots.push({ x: (share * 2 - 1) * shape.x, z: 1.7 * shape.z });
  }
  return spots;
}

function clay(color, roughness = 0.9) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
}

/**
 * The Hall until its made model loads: the same building in plain clay, walls, a pitched roof, a porch and
 * warm windows, so the layout never jumps when the real one arrives. A clear box round it takes the tap.
 */
export function hallBuildingOf() {
  const { width, depth, height, eave } = HALL_BUILDING;
  const group = new THREE.Group();
  const stand = new THREE.Group();
  const walls = clay(0x8a7c69);
  const roofing = clay(0x16181b, 0.6);
  const lit = new THREE.MeshBasicMaterial({ color: 0xe8954a });
  const wide = width * 0.91;
  const deep = depth * 0.62;
  const front = deep / 2;
  const body = new THREE.Mesh(new THREE.RoundedBoxGeometry(wide, eave, deep, 2, 0.02), walls);
  body.position.y = eave / 2;
  const ridge = eave + (deep / 2) * Math.tan(Math.PI / 6);
  // A three-sided cylinder laid along x is a triangular prism: apex up at y = 1, base at y = -0.5 spanning z = ±0.866.
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 3).rotateZ(-Math.PI / 2).rotateX(-Math.PI / 2), roofing);
  roof.scale.set(width, (ridge - eave + 0.1) / 1.5, (deep + 0.2) / 1.732);
  roof.position.y = eave - 0.05 + 0.5 * roof.scale.y;
  const lantern = new THREE.Mesh(new THREE.RoundedBoxGeometry(0.16, 0.16, 0.16, 2, 0.01), lit);
  lantern.position.y = ridge + 0.14;
  const door = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.42), lit);
  door.position.set(0, 0.29, front + 0.004);
  stand.add(body, roof, lantern, door);
  for (const x of [-0.76, -0.53, 0.53, 0.76]) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.32), lit);
    pane.position.set(x, 0.43, front + 0.004);
    stand.add(pane);
  }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(width * 1.3, depth * 1.3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, map: softDisc("rgba(0,0,0,0.45)", "rgba(0,0,0,0)") }));
  shadow.position.y = 0.006;
  shadow.raycast = () => {};
  const reach = new THREE.Mesh(new THREE.RoundedBoxGeometry(width, height, depth, 1, 0.01), new THREE.MeshBasicMaterial({ visible: false }));
  reach.position.y = height / 2;
  group.add(shadow, stand, reach);
  group.userData.stand = stand;
  group.userData.shadow = shadow;
  group.userData.front = depth / 2;
  return group;
}

/** The made Hall takes the stand-in's place at the same width, standing on the floor, its door facing Keani. */
export function swapInHall(building, model) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -box.min.y, -center.z);
  const made = new THREE.Group();
  made.add(model);
  const scale = HALL_BUILDING.width / Math.max(size.x, 0.001);
  made.scale.setScalar(scale);
  const old = building.userData.stand;
  building.remove(old);
  building.add(made);
  building.userData.stand = made;
  building.userData.front = (size.z / 2) * scale;
}
