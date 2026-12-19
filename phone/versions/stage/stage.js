// The 3D home (Stage 5): a dark glass stage with the crew ring on top and the
// project ring below, each slowly turning. Tap anyone or anything to bring it forward.
import * as THREE from "./three.js";
import { at, button, get, make, post, whenUnpaired } from "../home/api.js";
import { CREW, nameOf } from "../home/people.js";
import { animateMember, backToIdle, faceForward, HALL_TABLE, hallTableOf, measureMember, measureName, membersOf, onBody, settleNames, STANDEE_HEIGHT, swapInBody, swapInTable } from "./crew-ring.js";
import { forget, readCrew, redraw, roleWordsOf, showHall, showMember } from "./crew-panel.js";
import { crewListOf, hallRowsOf } from "./crew-words.js";

const CREW_TURN_PER_SECOND = -0.07;
/** The crew ring stands on its own floor this high above the projects; a tall phone screen has room to spread them apart. */
const CREW_Y = 3.7;
const CREW_Y_TALL = 3.9;
/**
 * Each ring is an oval that people walk round, not a turning plate: wide on a wide screen so the
 * crew at the sides stand clear of each other, deep on a tall one so the back row rises above the front.
 */
const CREW_OVAL = { x: 3.9, z: 3 };
const CREW_OVAL_TALL = { x: 2.5, z: 2.6 };
/** How far the camera looks down (rise over distance): steeper on a tall screen so the back of each ring opens up above the front. */
const LOOK_DOWN = 0.56;
const LOOK_DOWN_TALL = 0.75;
/** The first load: the rings rise into place over this long. */
const ENTRANCE_S = 1.6;
const RING_POLL_MS = 30_000;
const OBJECT_SIZE = 1.25;
const PIECE_HEIGHT = 1.3;
/** A press that moves less than this, and lets go this soon, is a tap; anything else is a turn. */
const TAP_SLOP_PX = 8;
const TAP_MS = 500;
const stillness = window.matchMedia("(prefers-reduced-motion: reduce)");

const canvas = document.getElementById("scene");
const labels = document.getElementById("labels");
const empty = document.getElementById("empty");
const hint = document.getElementById("hint");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(navigator.webdriver ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = backdrop();
const environment = new THREE.PMREMGenerator(renderer).fromScene(new THREE.RoomEnvironment(), 0.04).texture;
scene.environment = environment;
scene.environmentIntensity = 0.55;
// Fog in the backdrop's own dark, so the back of each ring falls away instead of sitting flat.
const DARK = 0x07090b;
scene.fog = new THREE.Fog(DARK, 8, 20);

// A longish lens: the back of each ring keeps its size instead of shrinking into a pile.
const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
// One warm key from high up front, a cool edge from behind, and a dim sky-and-ground fill: lit like a room, not haloed.
const key = new THREE.DirectionalLight(0xffe4c4, 2);
key.position.set(-3.5, 6, 5);
const rim = new THREE.DirectionalLight(0x9db6cf, 0.9);
rim.position.set(-4, 3, -5);
const fill = new THREE.HemisphereLight(0x8ea3b6, 0x1b1611, 0.5);
const side = new THREE.DirectionalLight(0xd8e2ea, 0.6);
side.position.set(4, 3, 4);
scene.add(key, rim, fill, side);

/** The dark vignette, painted into the scene so the glass has something real to bend. */
function backdrop() {
  const paint = document.createElement("canvas");
  paint.width = 512;
  paint.height = 512;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(256, 200, 0, 256, 256, 420);
  fade.addColorStop(0, "#12161a");
  fade.addColorStop(0.5, "#0a0c0f");
  fade.addColorStop(1, "#040506");
  brush.fillStyle = fade;
  brush.fillRect(0, 0, 512, 512);
  const texture = new THREE.CanvasTexture(paint);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** A faint, slightly warm pool where the key light lands, fading to the dark instead of a hard floor edge. */
function lightPool(y = -0.95, strength = 1) {
  const size = 256;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, `rgba(150, 146, 138, ${0.14 * strength})`);
  fade.addColorStop(0.45, `rgba(90, 92, 94, ${0.04 * strength})`);
  fade.addColorStop(1, "rgba(0, 0, 0, 0)");
  brush.fillStyle = fade;
  brush.fillRect(0, 0, size, size);
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(paint), transparent: true, depthWrite: false }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = y;
  return pool;
}
const floor = lightPool();
scene.add(floor);

const ring = new THREE.Group();
scene.add(ring);
const crewRing = new THREE.Group();
crewRing.position.y = CREW_Y;
scene.add(crewRing);
const crewFloor = lightPool(CREW_Y, 0.75);
const crewShape = { ...CREW_OVAL };
const projectShape = { x: 2.2, z: 2.2 };

/**
 * A seat's spot on its oval, `spin` of the way round. Seats drift apart near the oval's ends,
 * where the camera sees the ring edge-on, so the people there don't stack up behind each other.
 */
const SPREAD_AT_ENDS = 0.1;
/** Projects sit the other way: drawn toward the sides, because names at the front and back of a ring sit side by side on screen. */
const PROJECT_SPREAD = -0.3;
function onOval(home, seat, count, spin, shape, spread = SPREAD_AT_ENDS) {
  const even = (seat / count) * Math.PI * 2 + spin;
  const angle = even - spread * Math.sin(2 * even);
  home.set(Math.sin(angle) * shape.x, 0, Math.cos(angle) * shape.z);
}
scene.add(crewFloor);


const glassMaterial = () =>
  new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0.08,
    transmission: 1,
    thickness: 0.7,
    ior: 1.45,
    iridescence: 0.2,
    iridescenceIOR: 1.3,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    attenuationColor: new THREE.Color(0x9fb8c4),
    attenuationDistance: 3,
    emissive: 0x16222a,
  });

const loader = new THREE.GLTFLoader();
let pieces = [];
let radius = 2.2;

/** The glow etched into a stand-in's face: the project's first letter, thin and soft. */
function etchingOf(project) {
  const size = 256;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  brush.fillStyle = "#ffffff";
  brush.textAlign = "center";
  brush.textBaseline = "middle";
  brush.font = '200 150px -apple-system, "SF Pro Display", "Helvetica Neue", sans-serif';
  brush.shadowColor = "rgba(255, 255, 255, 0.9)";
  brush.shadowBlur = 18;
  brush.fillText(project.charAt(0).toUpperCase(), size / 2, size / 2 + 6);
  brush.shadowBlur = 0;
  brush.fillText(project.charAt(0).toUpperCase(), size / 2, size / 2 + 6);
  const texture = new THREE.CanvasTexture(paint);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const SLAB = { width: 0.98, height: 1.12, depth: 0.42 };
/** A project's name hangs this far under the front edge of its base (seen from above, under the middle lands on the object itself). */
const PROJECT_NAME_GAP_PX = 12;
/** Room the front project's name takes under that gap (its 44px tap box, pulled up 8px), for framing. */
const PROJECT_NAME_PX = 36;
/** Clear space kept under the top buttons (14px inset + 44px buttons + 28px air), and over the hint (its 40px + 20px air). */
const TOP_CLEAR_PX = 86;
const BOTTOM_CLEAR_PX = 60;

/** The warm aura behind a project waiting on Keani; the only glow on the stage, so it reads as a call. */
const haloLook = (() => {
  const size = 128;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, "rgba(255,255,255,0.5)");
  fade.addColorStop(0.4, "rgba(255,255,255,0.16)");
  fade.addColorStop(1, "rgba(255,255,255,0)");
  brush.fillStyle = fade;
  brush.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(paint);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false });
})();
const etchShape = new THREE.PlaneGeometry(0.62, 0.62);

/** The floor each project hovers over, and the soft shadow it casts there, so it sits in the room instead of floating in a glow. */
const PROJECT_FLOOR_Y = -0.95;
const groundShadowLook = (() => {
  const size = 128;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, "rgba(0,0,0,0.7)");
  fade.addColorStop(0.5, "rgba(0,0,0,0.3)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  brush.fillStyle = fade;
  brush.fillRect(0, 0, size, size);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(paint), transparent: true, depthWrite: false });
})();
const groundShadowShape = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/**
 * A project with no model yet: a thick block of glass lit softly from inside, its first letter
 * etched on both faces, so a new project never leaves a hole and still says whose it is.
 */
function standIn(project) {
  const holder = new THREE.Group();
  const glass = glassMaterial();
  const block = new THREE.Mesh(new THREE.RoundedBoxGeometry(SLAB.width, SLAB.height, SLAB.depth, 8, 0.2), glass);
  const etchLook = new THREE.MeshBasicMaterial({ map: etchingOf(project), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, color: 0xdfeaf0, opacity: 0.5 });
  const front = new THREE.Mesh(etchShape, etchLook);
  front.position.z = SLAB.depth / 2 + 0.002;
  const back = new THREE.Mesh(etchShape, etchLook);
  back.position.z = -front.position.z;
  back.rotation.y = Math.PI;
  holder.add(block, front, back);
  holder.userData.glow = { glass, etch: etchLook };
  return holder;
}

function fitted(model) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  model.position.sub(center);
  const holder = new THREE.Group();
  holder.add(model);
  holder.scale.setScalar(OBJECT_SIZE / Math.max(size.x, size.y, size.z, 0.001));
  return holder;
}

/** How far a piece reaches below and in front of its middle, so its name hangs just under its base. */
function footprintOf(piece) {
  const box = new THREE.Box3().setFromObject(piece.body);
  piece.base = Math.max(0.3, -box.min.y);
  piece.front = Math.max(0.15, box.max.z);
}

function swapInModel(piece, address) {
  loader.load(
    address,
    (gltf) => {
      if (!pieces.includes(piece)) return;
      piece.group.remove(piece.body);
      piece.body = fitted(gltf.scene);
      footprintOf(piece);
      piece.group.add(piece.body);
    },
    undefined,
    () => {},
  );
}

function labelFor(project) {
  const label = button("label glass", project.replace(/-/g, " "), (event) => {
    const piece = pieces.find((each) => each.label === label);
    // A click with no pointer behind it (detail 0) came from the keyboard, so the keyboard follows into the panel.
    if (piece !== undefined) focusOn(piece, { byKeyboard: event.detail === 0 });
  });
  labels.append(label);
  return label;
}

function layOut(entries) {
  if (focused?.kind === "project") letGoOfFocus();
  for (const piece of pieces) {
    ring.remove(piece.group, piece.shadow);
    piece.label.remove();
  }
  // Never tighter than this, so a piece turning past another never sits on it or on its name.
  radius = entries.length <= 1 ? 0 : Math.max(1.8, (entries.length * 1.45) / (2 * Math.PI) + 0.9);
  pieces = entries.map((entry, index) => {
    const group = new THREE.Group();
    const body = standIn(entry.project);
    const halo = new THREE.Sprite(haloLook.clone());
    halo.scale.set(2.1, 2.3, 1);
    halo.raycast = () => {};
    halo.visible = false;
    group.add(halo, body);
    const shadow = new THREE.Mesh(groundShadowShape, groundShadowLook.clone());
    shadow.position.y = PROJECT_FLOOR_Y + 0.004;
    shadow.raycast = () => {};
    ring.add(shadow, group);
    const piece = { kind: "project", project: entry.project, group, home: group.position.clone(), body, label: labelFor(entry.project), waiting: false, bob: index * 1.7, seat: index, halo, shadow, base: SLAB.height / 2, front: SLAB.depth / 2 };
    if (entry.object !== null) swapInModel(piece, entry.object);
    return piece;
  });
  empty.hidden = entries.length > 0;
  frameCamera();
  for (const piece of pieces) {
    onOval(piece.home, piece.seat, pieces.length, projectTurn.spin, projectShape, PROJECT_SPREAD);
    piece.group.position.copy(piece.home);
  }
  ring.updateMatrixWorld(true);
  placeLabels();
}

// ---- the crew ring: everyone on the crew, standing in a slow circle above the projects.
let members = [];
const hallTable = hallTableOf();
crewRing.add(hallTable);
const hallLabel = button("tag hall-tag glass", "Hall", (event) => focusOn(HALL, { byKeyboard: event.detail === 0 }), "Hall, the whole crew");
labels.append(hallLabel);
const HALL = { kind: "hall", label: hallLabel };
/** The hall's name sits on the floor just in front of the table's base. */
const hallNameSpot = new THREE.Object3D();
hallNameSpot.position.set(0, 0, HALL_TABLE.radius * 0.5);
hallTable.add(hallNameSpot);
/** The hall's name settles with the crew's; it counts as front-most, so it always shows and theirs make room. */
const OFF_SCREEN = { left: -1e6, right: -1e6, top: -1e6, bottom: -1e6 };
const hallName = { label: hallLabel, nameBox: { left: 0, right: 0, top: 0, bottom: 0 }, nameSize: { w: 0, h: 0, box: 0 }, bodyBox: OFF_SCREEN, nameDepth: 1, nameWant: 0, nameRoom: 1, nameShown: false };
let names = [hallName];

function layOutCrew(list) {
  members = membersOf(list, (piece, byKeyboard) => focusOn(piece, { byKeyboard }));
  names = [hallName, ...members];
  members.forEach((piece, index) => {
    onOval(piece.home, index, members.length, crewTurn.spin, crewShape);
    piece.group.position.copy(piece.home);
    crewRing.add(piece.group);
    labels.append(piece.label);
    const body = list[index].body;
    if (body !== null) swapInBody(piece, body, (each) => members.includes(each));
  });
  crewRing.updateMatrixWorld(true);
  placeLabels();
}

async function startCrew() {
  // A member with a made 3D body stands as that; everyone else as their sprite, also when the hub can't say.
  const bodies = await get("crew-bodies").catch(() => null);
  layOutCrew(crewListOf(bodies, CREW));
  // Once the hall's real table is made, the hub names it alongside the bodies; until then the glass stand-in stays.
  if (typeof bodies?.hall === "string") loader.load(bodies.hall, (gltf) => swapInTable(hallTable, gltf.scene), undefined, () => {});
  refreshCrew();
}

async function refreshCrew() {
  try {
    const people = await readCrew(CREW);
    for (const piece of members) {
      piece.waiting = people.get(piece.agent)?.presence === "needs";
      piece.label.classList.toggle("waiting", piece.waiting);
    }
    if (focused !== null && focused.kind !== "project" && focusTarget === 1) redraw(focusBody, afterSend);
  } catch {
    // Offline: the crew keeps standing as last seen.
  }
}

/** After a message goes out, read again a little later so the reply has a moment to land. */
function afterSend() {
  setTimeout(refreshCrew, 1500);
}

function showWaiting(entries) {
  for (const piece of pieces) {
    piece.waiting = entries.some((entry) => entry.project === piece.project && entry.waiting);
    piece.label.classList.toggle("waiting", piece.waiting);
  }
}

let lastOrder = "";
async function refresh() {
  try {
    const answer = await get("ring");
    const order = JSON.stringify(answer.ring.map((entry) => [entry.project, entry.object]));
    if (order !== lastOrder) {
      lastOrder = order;
      layOut(answer.ring);
    }
    showWaiting(answer.ring);
    renderSheet(answer);
    if (focused?.kind === "project" && focusTarget === 1) loadDetail(focused.project);
  } catch {
    // Unpaired or offline: the gate or the last good ring stays up.
  }
}

const aim = { middle: 0, distance: 10, crewY: CREW_Y };
const probe = new THREE.Vector3();

/** Where `x, y, z` lands on screen, from -1 to 1 each way. */
function ndcOf(x, y, z) {
  return probe.set(x, y, z).project(camera);
}

/** Idle, the camera breathes: a slow sway and dip, so the stage has depth without anything rushing. */
const drift = { x: 0, y: 0 };

function placeCamera() {
  // A crowded ring on a tall screen is seen from higher up, so its back rows don't pile onto each other.
  const rise = camera.aspect < 0.8 ? LOOK_DOWN_TALL + 0.015 * Math.max(0, pieces.length - 4) : LOOK_DOWN;
  camera.position.set(drift.x, aim.middle + aim.distance * rise + drift.y, aim.distance);
  camera.lookAt(0, aim.middle, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
}

function frameCamera() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  const tall = camera.aspect < 0.8;
  Object.assign(crewShape, tall ? CREW_OVAL_TALL : CREW_OVAL);
  // A crowded project ring on a phone borrows some of the crew's depth.
  if (tall) crewShape.z -= 0.22 * Math.min(4, Math.max(0, pieces.length - 4));
  // A narrow screen has no width to spare, so a bigger ring grows deeper instead of wider.
  projectShape.x = tall ? Math.min(radius * 1.25, 2.3) : radius * 1.9;
  projectShape.z = tall ? radius * 1.1 + Math.max(0, radius - 2) * 3.4 : radius * 1.15;
  aim.crewY = tall ? CREW_Y_TALL : CREW_Y;
  crewFloor.scale.set((crewShape.x + 1.1) * 2, (crewShape.z + 1.1) * 2, 1);
  floor.scale.set((Math.max(projectShape.x, 0.9) + 1.6) * 2, (Math.max(projectShape.z, 0.9) + 1.6) * 2, 1);
  const widestName = Math.max(0, ...pieces.map((piece) => piece.label.offsetWidth));
  // The room the rings may use, leaving the header on top and the hint below (in -1 to 1 screen units).
  // The stage uses all the height between the buttons and the hint (a phone browser's own bars already take plenty).
  const roof = 1 - (2 * TOP_CLEAR_PX) / height;
  const ground = -1 + (2 * (BOTTOM_CLEAR_PX + PROJECT_NAME_PX)) / height;
  const side = 1 - (2 * 14) / width;
  aim.middle = (aim.crewY + -1) / 2;
  aim.distance = 10;
  // Fit by looking: the back crew's heads, the front project's name and both rings' sides must land on screen.
  // The crew also climbs until the front crew's names clear the back projects by a name and some air.
  const between = (2 * 36) / height;
  for (let pass = 0; pass < 16; pass += 1) {
    placeCamera();
    const crewFront = ndcOf(0, aim.crewY, crewShape.z).y;
    const projectsBack = ndcOf(0, 0.62, -projectShape.z).y;
    const short = between - (crewFront - projectsBack);
    const head = ndcOf(0, aim.crewY + STANDEE_HEIGHT + 0.1, -crewShape.z).y;
    // The front project's name hangs under its front edge; leave it about a line of text.
    const feet = ndcOf(0, -0.66, Math.max(projectShape.z, 0.6) + 0.62).y - (2 * PROJECT_NAME_GAP_PX) / height;
    // The side projects' names are wider than the things themselves; half of the widest must fit too.
    const reachX = Math.max(ndcOf(crewShape.x + 0.42, aim.crewY + 0.5, 0).x, ndcOf(projectShape.x, 0, 0).x + (2 * (widestName / 2 + 6)) / width);
    const span = (head - feet) / (roof - ground);
    const across = reachX / side;
    // A tall phone runs out of width first. The spare height goes into depth: the projects spread further
    // front to back and the crew stands higher, so the rings fill the screen and turn without stacking up.
    const spare = tall ? across - span : 0;
    if (spare > 0.01) {
      projectShape.z += spare * 1.2;
      crewShape.z += spare * 0.8;
      aim.crewY += spare * 1.0;
    }
    aim.distance *= Math.max(span, across, 0.6) ** 0.9;
    // Slide the aim so the picture sits in the middle of the room it has.
    const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aim.distance;
    aim.middle += (((head + feet) / 2 - (roof + ground) / 2) * slope) / 1.1;
    if (short > 0) aim.crewY += short * slope * 0.8;
  }
  crewFloor.position.y = aim.crewY;
  crewFloor.scale.set((crewShape.x + 1.1) * 2, (crewShape.z + 1.1) * 2, 1);
  floor.scale.set((Math.max(projectShape.x, 0.9) + 1.6) * 2, (Math.max(projectShape.z, 0.9) + 1.6) * 2, 1);
  placeCamera();
  crewRing.position.y = aim.crewY;
  // Fog only past the back of the projects, so the safe and the clapperboard keep their colour.
  scene.fog.near = aim.distance * 1.05;
  scene.fog.far = aim.distance + crewShape.z * 2 + 7;
}

/** Each ring turns on its own: a swipe turns the one it starts on, with inertia. */
// The projects rest on their seats, where the layout is fitted, so nothing stacks up; a swipe turns them a seat at a time.
const projectTurn = { spin: 0, speed: 0, auto: 0, seats: true };
const crewTurn = { spin: 0, speed: 0, auto: CREW_TURN_PER_SECOND };
let dragging = null;

let press = null;

const between = new THREE.Vector3();
/** A swipe above the line between the two rings turns the crew; below it, the projects. */
function turnUnder(x, y) {
  const hit = pieceAt(x, y);
  if (hit?.kind === "member" || hit?.kind === "hall") return crewTurn;
  if (hit?.kind === "project") return projectTurn;
  between.set(0, (aim.crewY + 0.75) / 2, projectShape.z).project(camera);
  return y < (-between.y * window.innerHeight) / 2 + window.innerHeight / 2 ? crewTurn : projectTurn;
}

canvas.addEventListener("pointerdown", (event) => {
  press = { x: event.clientX, y: event.clientY, at: performance.now() };
  canvas.setPointerCapture(event.pointerId);
  if (focused !== null) return;
  const turn = turnUnder(event.clientX, event.clientY);
  dragging = { x: event.clientX, at: performance.now(), turn };
  turn.speed = 0;
  hint.classList.add("gone");
});
canvas.addEventListener("pointermove", (event) => {
  if (dragging === null) return;
  const now = performance.now();
  const turned = ((event.clientX - dragging.x) / window.innerWidth) * Math.PI;
  dragging.turn.spin += turned;
  dragging.turn.speed = turned / Math.max((now - dragging.at) / 1000, 0.008);
  dragging.x = event.clientX;
  dragging.at = now;
});
canvas.addEventListener("pointerup", (event) => {
  dragging = null;
  const pressed = press;
  press = null;
  if (pressed === null || performance.now() - pressed.at > TAP_MS || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > TAP_SLOP_PX) return;
  const hit = pieceAt(event.clientX, event.clientY);
  if (hit !== null && hit !== focused) {
    focusOn(hit);
  } else if (hit === null && focused !== null) closeFocus();
});
canvas.addEventListener("pointercancel", () => {
  dragging = null;
  press = null;
});

const pointer = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
const hits = [];
let hitTargets = [];
function pieceAt(x, y) {
  pointer.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  hitTargets = [...pieces.map((piece) => piece.group), ...members.map((piece) => piece.face), hallTable];
  hits.length = 0;
  raycaster.intersectObjects(hitTargets, true, hits);
  for (const hit of hits) {
    if (hit.object.userData.standee === true && !onBody(hit)) continue;
    if (hallTable.getObjectById(hit.object.id) !== undefined) return HALL;
    const owner = [...pieces, ...members].find((piece) => piece.group.getObjectById(hit.object.id) !== undefined);
    if (owner !== undefined) return owner;
  }
  return null;
}

const spot = new THREE.Vector3();
const placed = { x: 0, y: 0, scale: 1 };
function placeLabel(label, group, depth, below, opacity, forward = 0, gapPx = 0, scale = 0.9 + depth * 0.1) {
  group.getWorldPosition(spot);
  spot.y -= below * group.scale.y;
  spot.z += forward * group.scale.z;
  spot.project(camera);
  placed.x = (spot.x + 1) * (window.innerWidth / 2);
  placed.y = (1 - spot.y) * (window.innerHeight / 2) + gapPx;
  placed.scale = scale;
  label.style.transform = `translate(${placed.x}px, ${placed.y}px) translate(-50%, 0) scale(${placed.scale})`;
  if (opacity !== undefined) label.style.opacity = String(opacity);
}

function placeLabels() {
  const fade = 1 - focusAmount;
  for (const piece of pieces) {
    piece.group.getWorldPosition(spot);
    const depth = radius === 0 ? 1 : THREE.MathUtils.clamp((spot.z / projectShape.z + 1) / 2, 0, 1);
    // Never fainter than 0.8: a name at the back still has to read.
    placeLabel(piece.label, piece.group, depth, piece.base, (0.8 + depth * 0.2) * fade, piece.front, PROJECT_NAME_GAP_PX, 1);
  }
  const gathered = focused === HALL ? focusAmount : 0;
  for (const piece of members) {
    piece.group.getWorldPosition(spot);
    const depth = THREE.MathUtils.clamp((spot.z / crewShape.z + 1) / 2, 0, 1);
    // The back of the ring goes nameless so the names that show read clean; a name comes in fast as they come round.
    // The back row's names stay, smaller and quieter (11px and 0.55 against 13px and full), so everyone is named.
    const near = gathered > 0.5 ? 1 : THREE.MathUtils.clamp((depth - 0.4) / 0.15, 0, 1);
    const far = near < 0.5;
    if (piece.label.classList.contains("far") !== far) {
      piece.label.classList.toggle("far", far);
      piece.nameSize.w = 0;
    }
    placeLabel(piece.label, piece.group, depth, 0.02, undefined, 0, 0, 1);
    measureMember(piece, camera, placed.x, placed.y, placed.scale, depth, Math.max((0.55 + 0.45 * near) * fade, gathered));
  }
  placeLabel(hallLabel, hallNameSpot, 1, 0, undefined, 0, 0, 1);
  // Settles right after the front row: it gives way to their names, and everyone further back gives way to it.
  measureName(hallName, placed.x, placed.y, placed.scale, 0.845, fade);
  settleNames(names, stillness.matches);
}

// Automated test browsers draw WebGL in software, where glass at full rate starves the page.
const FRAME_GAP_MS = navigator.webdriver ? 250 : 0;
let lastDrawn = 0;
const clock = new THREE.Clock();

function turnRing(turn, seconds, moving) {
  if (dragging?.turn === turn || focused !== null) return;
  turn.spin += turn.speed * seconds;
  turn.speed *= Math.pow(0.04, seconds);
  if (moving && Math.abs(turn.speed) < Math.abs(turn.auto)) turn.spin += turn.auto * seconds;
  if (turn.seats && pieces.length > 0 && Math.abs(turn.speed) < SEAT_SNAP_SPEED) {
    const seat = (Math.PI * 2) / pieces.length;
    const nearest = Math.round(turn.spin / seat) * seat;
    turn.spin += (nearest - turn.spin) * (moving ? 1 - Math.pow(0.02, seconds) : 1);
  }
}
/** Below this turning speed a swiped project ring eases onto the nearest seat. */
const SEAT_SNAP_SPEED = 0.6;

function frame(now = 0) {
  if (now - lastDrawn < FRAME_GAP_MS) {
    requestAnimationFrame(frame);
    return;
  }
  lastDrawn = now;
  const seconds = clock.getDelta();
  const time = clock.elapsedTime;
  const moving = !stillness.matches;
  const risen = moving ? easeOut(Math.min(1, time / ENTRANCE_S)) : 1;
  const sway = moving && dragging === null ? 1 - focusAmount : 0;
  drift.x = Math.sin(time * 0.09) * 0.55 * sway;
  drift.y = Math.sin(time * 0.061 + 1) * 0.22 * sway;
  if (moving) placeCamera();
  crewRing.position.y = aim.crewY - 0.45 * (1 - risen);
  ring.position.y = -0.3 * (1 - risen);
  turnRing(projectTurn, seconds, moving);
  turnRing(crewTurn, seconds, moving);
  if (focused === null) {
    // Resting, the projects rock a little either way on their seats, never far enough to meet.
    const rock = (moving ? 1 - focusAmount : 0) * Math.sin(time * 0.23) * 0.09;
    for (const piece of pieces) onOval(piece.home, piece.seat, pieces.length, projectTurn.spin + rock, projectShape, PROJECT_SPREAD);
    for (let index = 0; index < members.length; index += 1) onOval(members[index].home, index, members.length, crewTurn.spin, crewShape);
  }
  scene.updateMatrixWorld();
  if (!stillness.matches) focusAmount += (focusTarget - focusAmount) * (1 - Math.pow(0.0025, seconds));
  const eased = easeInOut(focusAmount);
  if (focused?.kind === "project") frontSpot(ring, PIECE_HEIGHT);
  if (focused?.kind === "member") frontSpot(crewRing, STANDEE_HEIGHT);
  if (focused === HALL) hallSpots();
  // With the crew up front, the projects sink out of the way; glass ignores opacity, so dimming alone leaves it showing.
  const sink = focused !== null && focused.kind !== "project" ? 1.4 * focusAmount : 0;
  for (const piece of pieces) {
    // Each piece faces the camera and sways a little, so none is ever seen edge-on.
    piece.body.rotation.y = Math.atan2(camera.position.x - piece.group.position.x, camera.position.z - piece.group.position.z) + (moving ? Math.sin(time * 0.35 + piece.bob) * 0.45 : 0);
    const bob = moving ? Math.sin(time * 0.8 + piece.bob) * 0.06 : 0;
    if (piece === focused) {
      piece.group.position.lerpVectors(piece.home, front.spot, eased);
      piece.group.position.y += bob;
      piece.group.scale.setScalar(1 + (front.scale - 1) * eased);
      fadeBody(piece, 1);
    } else {
      piece.group.position.copy(piece.home).multiplyScalar(1 + 0.3 * focusAmount);
      piece.group.position.y = bob - 0.25 * focusAmount - sink;
      piece.group.scale.setScalar(1 - 0.18 * focusAmount);
      fadeBody(piece, 1 - 0.75 * focusAmount);
    }
    piece.halo.visible = piece.waiting;
    piece.halo.material.opacity = (0.7 + (moving ? 0.25 * Math.sin(time * 2.4) : 0)) * (piece === focused ? 1 : 1 - 0.85 * focusAmount);
    piece.halo.material.color.setHex(0xffb35c);
    // The shadow stays on the floor and softens as the piece rises; it goes when anything comes forward.
    piece.shadow.position.x = piece.group.position.x;
    piece.shadow.position.z = piece.group.position.z;
    piece.shadow.scale.setScalar(1.35 - bob * 1.5);
    piece.shadow.material.opacity = (0.85 - bob * 2) * (1 - focusAmount);
    const glow = piece.body.userData.glow;
    if (glow !== undefined) {
      // Waiting on Keani: the glass warms from inside and breathes; otherwise a cool, still light.
      const pulse = piece.waiting && moving ? 0.5 + 0.5 * Math.sin(time * 2.4) : 0.5;
      glow.glass.emissive.setHex(piece.waiting ? 0x3a2410 : 0x16222a);
      glow.glass.emissiveIntensity = piece.waiting ? 1 + pulse * 1.2 : 1;
      glow.etch.color.setHex(piece.waiting ? 0xffd39a : 0xdfeaf0);
      glow.etch.opacity = (piece.waiting ? 0.7 + pulse * 0.3 : 0.55) * (piece === focused ? 1 : 1 - 0.75 * focusAmount);
    }
  }
  for (let index = 0; index < members.length; index += 1) {
    const piece = members[index];
    let dim = 1 - 0.9 * focusAmount;
    let sharp = 0;
    if (piece === focused) {
      sharp = THREE.MathUtils.clamp((eased - 0.5) / 0.4, 0, 1);
      piece.group.position.lerpVectors(piece.home, front.spot, eased);
      piece.group.scale.setScalar(1 + (front.scale - 1) * eased);
      dim = 1;
    } else if (focused === HALL) {
      piece.group.position.lerpVectors(piece.home, gathering[index], eased);
      piece.group.scale.setScalar(1 + (gatheringScale - 1) * eased);
      dim = 1;
    } else {
      piece.group.position.copy(piece.home).multiplyScalar(1 + 0.25 * focusAmount);
      piece.group.position.y = -0.35 * focusAmount;
      piece.group.scale.setScalar(1 - 0.18 * focusAmount);
    }
    animateMember(piece, time, moving, 0, dim, sharp);
  }
  hallTable.scale.setScalar(1 - 0.6 * focusAmount);
  hallTable.visible = focusAmount < 0.9;
  hallTable.userData.glow.material.opacity = 1 - focusAmount;
  const shimmer = moving ? 0.8 + 0.2 * Math.sin(time * 1.6) : 1;
  hallTable.userData.rim.material.opacity = 0.21 * shimmer * (1 - focusAmount);
  placeLabels();
  renderer.render(scene, camera);
  if (focusTarget === 0 && focusAmount < 0.002) {
    focusAmount = 0;
    if (focused?.kind === "member") backToIdle(focused);
    if (focused === HALL) members.forEach(backToIdle);
    focused = null;
  }
  requestAnimationFrame(frame);
}

const easeInOut = (t) => t * t * (3 - 2 * t);
const easeOut = (t) => 1 - (1 - t) ** 3;

/** Dims a piece by fading its materials; a material only turns transparent while it is dimmed, so the glass renders as before otherwise. */
function fadeBody(piece, opacity) {
  piece.body.traverse((part) => {
    if (!part.isMesh) return;
    for (const material of [part.material].flat()) {
      if (material.userData.wasTransparent === undefined) material.userData.wasTransparent = material.transparent;
      const dimmed = opacity < 0.999;
      const transparent = dimmed || material.userData.wasTransparent;
      if (material.transparent !== transparent) {
        material.transparent = transparent;
        material.needsUpdate = true;
      }
      material.opacity = dimmed ? opacity : 1;
      // Transmissive glass ignores opacity and is mostly shine, so its shine fades instead.
      if (material.isMeshPhysicalMaterial) {
        material.userData.shine ??= { clearcoat: material.clearcoat, specularIntensity: material.specularIntensity };
        material.clearcoat = material.userData.shine.clearcoat * material.opacity;
        material.specularIntensity = material.userData.shine.specularIntensity * material.opacity;
      }
    }
  });
}

// ---- one piece up close: it comes forward, the rest step back, and its panel rises below it.
const focusPanel = document.getElementById("focus");
const focusName = document.getElementById("focus-name");
const focusRole = document.getElementById("focus-role");
const focusBody = document.getElementById("focus-body");
const HEADER_ROOM_PX = 64;
let focused = null;
let focusTarget = 0;
let focusAmount = 0;
let panelTimer = 0;

/** The room between the header and the panel, in screen pixels. */
const room = { top: HEADER_ROOM_PX, height: 0 };
function roomAbove() {
  const bottom = focusPanel.hidden ? window.innerHeight * 0.55 : focusPanel.offsetTop - 12;
  room.height = Math.max(bottom - HEADER_ROOM_PX, 80);
}

const ahead = new THREE.Vector3();
const front = { spot: new THREE.Vector3(), scale: 1 };
/** Where the chosen piece sits: in the room above its panel, as big as that room allows, in `holder`'s own space. */
function frontSpot(holder, height) {
  roomAbove();
  const screenHeight = window.innerHeight;
  const reach = camera.position.length() * 0.55;
  const standing = holder === crewRing;
  const fills = (room.height * (standing ? 0.78 : 0.64)) / screenHeight;
  front.scale = THREE.MathUtils.clamp((fills * 2 * reach * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height, 0.8, standing ? 4 : 2.1);
  // Glass is centered on its middle; a standee stands on its feet, so its feet go at the bottom of the space it fills.
  const middle = room.top + room.height / 2 + (standing ? (room.height * 0.78) / 2 : 0);
  ahead.set(0, 1 - (2 * middle) / screenHeight, 0.5).unproject(camera).sub(camera.position).normalize();
  front.spot.copy(camera.position).addScaledVector(ahead, reach);
  holder.worldToLocal(front.spot);
}

/** Where everyone stands when the hall gathers: a row facing Keani (two on a narrow screen), in the crew ring's space. */
const gathering = [];
let gatheringScale = 1;
function hallSpots() {
  roomAbove();
  const screenHeight = window.innerHeight;
  // A tall sheet leaves a phone only a thin strip above it: two rows of names would climb into the top buttons there.
  const perRow = camera.aspect < 1 && room.height >= 180 ? 5 : members.length;
  const { spots, rows } = hallRowsOf(members.length, perRow);
  const reach = camera.position.length() * 0.6;
  const visibleHeight = 2 * reach * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const visibleWidth = visibleHeight * camera.aspect;
  const rowShare = rows === 1 ? 0.72 : 0.42;
  const byHeight = ((room.height * rowShare) / screenHeight) * visibleHeight;
  const byWidth = ((visibleWidth * 0.94) / perRow) * 1.15;
  gatheringScale = Math.min(byHeight, byWidth) / STANDEE_HEIGHT;
  const standPixels = (gatheringScale * STANDEE_HEIGHT * screenHeight) / visibleHeight;
  const span = 1 - 1 / perRow;
  while (gathering.length < members.length) gathering.push(new THREE.Vector3());
  spots.forEach((seat, index) => {
    // Feet clear their names below; a back row stands a full head above the front one, like a team photo on risers.
    const feet = room.top + room.height - (perRow > 5 && camera.aspect < 1 ? 44 : 30) - seat.row * (standPixels * 0.8 + 40);
    ahead.set(seat.x * span * 0.94, 1 - (2 * feet) / screenHeight, 0.5).unproject(camera).sub(camera.position).normalize();
    gathering[index].copy(camera.position).addScaledVector(ahead, reach + seat.row * 0.25);
    crewRing.worldToLocal(gathering[index]);
  });
}

/** Reduced motion: the stage fades between its two looks instead of flying. */
function fadeStage() {
  focusAmount = focusTarget;
  canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: "ease-out" });
}

function focusOn(piece, { byKeyboard = false } = {}) {
  if (focused?.kind === "member" && focused !== piece) backToIdle(focused);
  if (focused === HALL && piece !== HALL) members.forEach((each) => each !== piece && backToIdle(each));
  focused = piece;
  focusTarget = 1;
  projectTurn.speed = 0;
  crewTurn.speed = 0;
  dragging = null;
  if (stillness.matches) fadeStage();
  hint.classList.add("gone");
  document.body.classList.add("focusing");
  focusPanel.dataset.kind = piece.kind;
  focusName.textContent = piece.kind === "project" ? piece.project.replace(/-/g, " ") : piece.kind === "hall" ? "Hall" : nameOf(piece.agent);
  focusRole.textContent = piece.kind === "member" ? roleWordsOf(piece.agent) : piece.kind === "hall" ? "The whole crew" : "";
  focusBody.replaceChildren();
  focusPanel.classList.remove("fits");
  clearTimeout(panelTimer);
  focusPanel.hidden = false;
  void focusPanel.offsetHeight;
  focusPanel.classList.add("shown");
  if (byKeyboard) document.getElementById("focus-close").focus({ preventScroll: true });
  const time = clock.elapsedTime;
  if (piece.kind === "project") loadDetail(piece.project);
  else if (piece.kind === "member") {
    faceForward(piece, time, stillness.matches);
    showMember(focusBody, piece.agent, afterSend);
  } else {
    members.forEach((each) => faceForward(each, time, stillness.matches));
    showHall(focusBody, afterSend);
  }
}

function closeFocus() {
  if (focused === null || focusTarget === 0) return;
  const label = focused.label;
  focusTarget = 0;
  forget();
  if (stillness.matches) fadeStage();
  document.body.classList.remove("focusing");
  focusPanel.classList.remove("shown");
  panelTimer = setTimeout(() => {
    focusPanel.hidden = true;
  }, 320);
  if (focusPanel.contains(document.activeElement)) label.focus({ preventScroll: true });
}

/** The ring was laid out again under the panel: drop the focus at once, nothing to ease back to. */
function letGoOfFocus() {
  for (const piece of pieces) fadeBody(piece, 1);
  focused = null;
  focusTarget = 0;
  focusAmount = 0;
  document.body.classList.remove("focusing");
  focusPanel.classList.remove("shown");
  focusPanel.hidden = true;
}

async function loadDetail(project) {
  try {
    const detail = await get(`ring/${at(project)}`);
    if (focused?.project === project && focusTarget === 1) renderDetail(detail);
  } catch {
    if (focused?.project === project && focusBody.childElementCount === 0) focusBody.replaceChildren(make("p", "focus-calm", "Couldn't reach the hub."));
  }
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function part(title, ...content) {
  const holder = make("div", "focus-part");
  holder.append(make("h3", "", title), ...content);
  return holder;
}

function faceOf(agent) {
  if (!CREW.includes(agent)) return make("span", "who-face", nameOf(agent).charAt(0));
  const face = make("img", "who-face");
  face.alt = "";
  face.decoding = "async";
  face.src = `/phone/versions/home/crew-${agent}.png`;
  face.addEventListener("error", () => face.replaceWith(make("span", "who-face", nameOf(agent).charAt(0))));
  return face;
}

function renderDetail(detail) {
  const parts = [];
  if (detail.happening) parts.push(part("What's happening", make("p", "focus-line", detail.happening)));
  if (detail.crew.length > 0) {
    const crew = make("ul", "who-list");
    for (const member of detail.crew) {
      const item = make("li", member.now ? "who now" : "who");
      item.append(faceOf(member.agent), make("span", "", nameOf(member.agent)));
      crew.append(item);
    }
    parts.push(part("Who's on it", crew));
  }
  if (detail.needs.length > 0) {
    const needs = make("ul", "need-list");
    for (const need of detail.needs) {
      const link = make("a", "need");
      link.href = need.open;
      link.append(make("span", "need-dot"), make("span", "need-words", need.words), make("span", "need-go", "›"));
      const item = make("li");
      item.append(link);
      needs.append(item);
    }
    parts.push(part("Needs you", needs));
  } else {
    parts.push(make("p", "focus-calm", "Nothing needs you."));
  }
  if (detail.earnings !== null) {
    const earned = make("p", "earned");
    earned.append(make("span", "earned-big", dollars.format(detail.earnings.sales)), make("span", "earned-what", " in sales"));
    if (detail.earnings.profit !== null) earned.append(make("span", "earned-what", ` · ${dollars.format(detail.earnings.profit)} profit`));
    parts.push(part("Earnings", earned));
  }
  focusBody.replaceChildren(...parts);
  focusPanel.classList.toggle("fits", focusPanel.scrollHeight <= focusPanel.clientHeight);
}

document.getElementById("focus-close").addEventListener("click", closeFocus);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeFocus();
});

// Swipe the panel down to put the project back.
let pull = null;
let pulled = false;
focusPanel.addEventListener("pointerdown", (event) => {
  const onHead = event.target.closest(".focus-head") !== null;
  if (!onHead && !focusPanel.classList.contains("fits")) return;
  pull = { y: event.clientY, id: event.pointerId };
  pulled = false;
});
focusPanel.addEventListener("pointermove", (event) => {
  if (pull === null || event.pointerId !== pull.id) return;
  const down = Math.max(0, event.clientY - pull.y);
  if (down > TAP_SLOP_PX && !pulled) {
    pulled = true;
    focusPanel.setPointerCapture(event.pointerId);
    focusPanel.classList.add("pulling");
  }
  if (pulled) focusPanel.style.transform = `translateY(${down}px)`;
});
function endPull(event) {
  if (pull === null) return;
  const down = event.clientY - pull.y;
  pull = null;
  focusPanel.classList.remove("pulling");
  focusPanel.style.transform = "";
  if (pulled && down > 70) closeFocus();
}
focusPanel.addEventListener("pointerup", endPull);
focusPanel.addEventListener("pointercancel", endPull);
// A pull that started on a link isn't a tap on it.
focusPanel.addEventListener(
  "click",
  (event) => {
    if (!pulled) return;
    pulled = false;
    event.preventDefault();
    event.stopPropagation();
  },
  true,
);

// The sheet: what's on the ring and what can join it.
const sheet = document.getElementById("sheet");
const onList = document.getElementById("on");
const offList = document.getElementById("off");
const note = document.getElementById("note");

function row(project, words, className, onPress) {
  const item = make("li", "", project.replace(/-/g, " "));
  item.append(button(className, words, onPress, `${words} ${project}`));
  return item;
}

function renderSheet(answer) {
  onList.replaceChildren(
    ...(answer.ring.length === 0 ? [make("li", "none", "Nothing yet.")] : answer.ring.map((entry) => row(entry.project, "Remove", "out", () => change("remove", entry.project)))),
  );
  offList.replaceChildren(
    ...(answer.candidates.length === 0 ? [make("li", "none", "No other project folders.")] : answer.candidates.map((project) => row(project, "Add", "in", () => change("add", project)))),
  );
}

async function change(how, project) {
  note.textContent = "";
  try {
    const answer = await post(`ring/${how}`, { project });
    if (answer?.changed !== true) note.textContent = answer?.reason ?? "That didn't go through.";
  } catch {
    note.textContent = "Couldn't reach the hub.";
  }
  await refresh();
}

document.getElementById("edit").addEventListener("click", () => {
  sheet.hidden = false;
});
document.getElementById("close").addEventListener("click", () => {
  sheet.hidden = true;
});

whenUnpaired((locked, reason) => {
  document.getElementById("gate-words").textContent = locked ? "The hub is locked. Open it to unlock with Face ID." : (reason ?? "This phone isn't paired.");
  document.getElementById("gate").hidden = false;
});

window.addEventListener("resize", frameCamera);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
frameCamera();
refresh();
startCrew();
setInterval(() => {
  refresh();
  refreshCrew();
}, RING_POLL_MS);
requestAnimationFrame(frame);
