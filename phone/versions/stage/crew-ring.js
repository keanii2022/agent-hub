// The crew ring's bodies: each member as a standee cut from their clay sprite sheet
// (or their 3D body, once one is made), with a contact shadow, a warm glow when they
// wait on Keani, and the hall's round table in the middle.
import * as THREE from "./three.js";
import { button } from "../home/api.js";
import { nameOf } from "../home/people.js";
import { FRAME, SHEETS, sheetOf } from "../home/sprites.js";
import { frameAt, onceFrameAt } from "./crew-words.js";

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
    label,
    waiting: false,
    home: new THREE.Vector3(),
    phase: (index * 5) % SHEETS.idle.frames,
    bob: index * 1.3,
    arrivedAt: -1,
    dim: 1,
    sharp: null,
    fading: false,
    nameBox: { left: 0, right: 0, top: 0, bottom: 0 },
    nameSize: { w: 0, h: 0, box: 0 },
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
      piece.face.remove(piece.body);
      piece.face.add(model);
      piece.model = model;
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
  if (piece.model !== null) return;
  if (piece.sharp === null) piece.sharp = sharpOf(piece);
  if (piece.arrive === null) piece.arrive = sheetTexture(sheetOf("arrive", piece.agent), SHEETS.arrive.frames);
  piece.look.map = piece.arrive;
  piece.arrivedAt = still ? -Infinity : time;
}

export function backToIdle(piece) {
  if (piece.model !== null) return;
  piece.look.map = piece.idle;
  piece.arrivedAt = -1;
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
  }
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
    size.w = text.width / scale + NAME_SIDE_PX * 2;
    size.h = text.height / scale;
    size.box = piece.label.offsetHeight;
  }
  const name = piece.nameBox;
  name.left = x - (size.w * scale) / 2;
  name.right = x + (size.w * scale) / 2;
  name.top = y - NAME_LIFT_PX + (size.box * (1 - scale)) / 2 + ((size.box - size.h) * scale) / 2;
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
    let room = piece.nameWant > 0.01;
    for (let ahead = 0; ahead < index && room; ahead += 1) {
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

/** Whether a ray hit landed on a member's body, not the clear edge of their frame. */
export function onBody(hit) {
  if (hit.object.userData.standee !== true) return false;
  if (hit.uv === undefined || !hit.object.geometry.parameters?.width) return true;
  return hit.uv.x > BODY_SPAN[0] && hit.uv.x < BODY_SPAN[1] && hit.uv.y < 0.95;
}

/** The hall's table: round, about half a member tall, wide enough to read on a phone but clear of everyone round it. */
export const HALL_TABLE = { radius: 0.85, height: 0.6 };

/**
 * The hall: a round meeting table in the middle of the ring, a stand-in until its real model is made.
 * A smoked-glass top with one thin quiet rim, a single pedestal on a low base, and a soft contact
 * shadow under it. A clear cylinder round it takes the tap; the light only glows.
 */
export function hallTableOf() {
  const { radius, height } = HALL_TABLE;
  const group = new THREE.Group();
  const stand = new THREE.Group();
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false };
  const smoked = new THREE.MeshPhysicalMaterial({
    color: 0x1c272e,
    metalness: 0.2,
    roughness: 0.08,
    clearcoat: 0.5,
    clearcoatRoughness: 0.04,
    specularIntensity: 0.4,
    emissive: 0x0b1318,
    // The room light is bright overhead; seen from above, full reflections wash the smoke out to grey.
    envMapIntensity: 0.15,
  });
  const top = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.06, 72), smoked);
  top.position.y = height - 0.03;
  const sheen = new THREE.Mesh(new THREE.CircleGeometry(radius, 72).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...additive, map: softDisc("rgba(170,205,230,0)", "rgba(170,205,230,0.06)") }));
  sheen.position.y = height + 0.002;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.012, 8, 128).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ ...additive, color: 0xc9d8e2, opacity: 0.21 }));
  rim.position.y = height;
  const metal = new THREE.MeshStandardMaterial({ color: 0x3a464e, metalness: 0.85, roughness: 0.3 });
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, height - 0.08, 24), metal);
  leg.position.y = (height - 0.08) / 2 + 0.02;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, 0.04, 48), metal);
  base.position.y = 0.018;
  stand.add(base, leg, top, sheen, rim);
  // Under the table: a soft contact shadow, not a pool of light, so it stands on the floor like furniture.
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2.4, radius * 2.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, map: softDisc("rgba(0,0,0,0.35)", "rgba(0,0,0,0)") }));
  glow.position.y = 0.01;
  for (const light of [sheen, rim, glow]) light.raycast = () => {};
  const reach = new THREE.Mesh(new THREE.CylinderGeometry(radius + 0.1, radius + 0.1, height + 0.1, 24), new THREE.MeshBasicMaterial({ visible: false }));
  reach.position.y = (height + 0.1) / 2;
  group.add(glow, stand, reach);
  group.userData.glow = glow;
  group.userData.rim = rim;
  group.userData.stand = stand;
  return group;
}

/** The real table, once it's made, takes the stand-in's place at the same width, standing on the floor. */
export function swapInTable(table, model) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -box.min.y, -center.z);
  const made = new THREE.Group();
  made.add(model);
  made.scale.setScalar((HALL_TABLE.radius * 2) / Math.max(size.x, size.z, 0.001));
  const old = table.userData.stand;
  table.remove(old);
  table.add(made);
  table.userData.stand = made;
}
