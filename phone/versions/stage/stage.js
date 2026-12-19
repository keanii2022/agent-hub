// The 3D home (Stage 5): a dark glass stage with the crew ring on top and the
// project ring below, each slowly turning. Tap anyone or anything to bring it forward.
import * as THREE from "./three.js";
import { at, button, get, make, post, whenUnpaired } from "../home/api.js";
import { CREW, nameOf } from "../home/people.js";
import { animateMember, backToIdle, faceForward, HALL_TABLE, hallTableOf, measureMember, measureName, membersOf, onBody, settleNames, STANDEE_HEIGHT, swapInBody, swapInTable } from "./crew-ring.js";
import { forget, readCrew, redraw, roleWordsOf, showHall, showMember } from "./crew-panel.js";
import { crewListOf, hallRowsOf } from "./crew-words.js";

const TURN_PER_SECOND = 0.12;
const CREW_TURN_PER_SECOND = -0.07;
/** The crew ring stands on its own floor this high above the projects; a tall phone screen has room to spread them apart. */
const CREW_Y = 3.1;
const CREW_Y_TALL = 3.9;
/**
 * Each ring is an oval that people walk round, not a turning plate: wide on a wide screen so the
 * crew at the sides stand clear of each other, deep on a tall one so the back row rises above the front.
 */
const CREW_OVAL = { x: 3.1, z: 2.4 };
const CREW_OVAL_TALL = { x: 2.15, z: 2.6 };
/** How far the camera looks down (rise over distance): steeper on a tall screen so the back of each ring opens up above the front. */
const LOOK_DOWN = 0.56;
const LOOK_DOWN_TALL = 0.62;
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
scene.environmentIntensity = 0.75;
// Fog in the backdrop's own dark, so the back of each ring falls away instead of sitting flat.
const DARK = 0x07090b;
scene.fog = new THREE.Fog(DARK, 8, 20);

const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(3, 6, 4);
const rim = new THREE.DirectionalLight(0xa9c8e6, 1.4);
rim.position.set(-4, 2, -5);
scene.add(key, rim);

/** The dark vignette, painted into the scene so the glass has something real to bend. */
function backdrop() {
  const paint = document.createElement("canvas");
  paint.width = 512;
  paint.height = 512;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(256, 230, 0, 256, 256, 400);
  fade.addColorStop(0, "#141a1f");
  fade.addColorStop(0.45, "#0a0d10");
  fade.addColorStop(1, "#040506");
  brush.fillStyle = fade;
  brush.fillRect(0, 0, 512, 512);
  const texture = new THREE.CanvasTexture(paint);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** A soft pool of light under the ring that fades to the dark, instead of a hard floor edge. */
function lightPool(y = -0.95, strength = 1) {
  const size = 256;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, `rgba(170, 192, 206, ${0.22 * strength})`);
  fade.addColorStop(0.4, `rgba(100, 120, 135, ${0.09 * strength})`);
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
const SPREAD_AT_ENDS = 0.22;
function onOval(home, seat, count, spin, shape) {
  const even = (seat / count) * Math.PI * 2 + spin;
  const angle = even - SPREAD_AT_ENDS * Math.sin(2 * even);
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

/** The aura round each project: a soft light behind the glass, so its edges glow against the dark. */
const haloLook = (() => {
  const size = 128;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, "rgba(255,255,255,0.55)");
  fade.addColorStop(0.35, "rgba(255,255,255,0.22)");
  fade.addColorStop(1, "rgba(255,255,255,0)");
  brush.fillStyle = fade;
  brush.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(paint);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false });
})();
const etchShape = new THREE.PlaneGeometry(0.62, 0.62);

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

function swapInModel(piece, address) {
  loader.load(
    address,
    (gltf) => {
      if (!pieces.includes(piece)) return;
      piece.group.remove(piece.body);
      piece.body = fitted(gltf.scene);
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
    ring.remove(piece.group);
    piece.label.remove();
  }
  radius = entries.length <= 1 ? 0 : Math.max(1.5, (entries.length * 1.45) / (2 * Math.PI) + 0.9);
  pieces = entries.map((entry, index) => {
    const group = new THREE.Group();
    const body = standIn(entry.project);
    const halo = new THREE.Sprite(haloLook.clone());
    halo.scale.set(2.1, 2.3, 1);
    halo.raycast = () => {};
    group.add(halo, body);
    ring.add(group);
    const piece = { kind: "project", project: entry.project, group, home: group.position.clone(), body, label: labelFor(entry.project), waiting: false, bob: index * 1.7, seat: index, halo };
    if (entry.object !== null) swapInModel(piece, entry.object);
    return piece;
  });
  empty.hidden = entries.length > 0;
  frameCamera();
  for (const piece of pieces) {
    onOval(piece.home, piece.seat, pieces.length, projectTurn.spin, projectShape);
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
/** The hall's name sits on the floor just past the table's foot, so it reads under the table and clear of the crew in front. */
const hallNameSpot = new THREE.Object3D();
hallNameSpot.position.z = HALL_TABLE.radius * 0.45;
hallTable.add(hallNameSpot);
/** The hall's name settles with the crew's; it counts as front-most, so it always shows and theirs make room. */
const OFF_SCREEN = { left: -1e6, right: -1e6, top: -1e6, bottom: -1e6 };
const hallName = { label: hallLabel, nameBox: { left: 0, right: 0, top: 0, bottom: 0 }, nameSize: { w: 0, h: 0 }, bodyBox: OFF_SCREEN, nameDepth: 1, nameWant: 0, nameRoom: 1, nameShown: false };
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

function placeCamera() {
  const rise = camera.aspect < 0.8 ? LOOK_DOWN_TALL : LOOK_DOWN;
  camera.position.set(0, aim.middle + aim.distance * rise, aim.distance);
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
  aim.crewY = tall ? CREW_Y_TALL : CREW_Y;
  Object.assign(crewShape, tall ? CREW_OVAL_TALL : CREW_OVAL);
  projectShape.x = radius * (tall ? 1 : 1.45);
  projectShape.z = radius * (tall ? 1.2 : 1);
  crewFloor.position.y = aim.crewY;
  crewFloor.scale.set((crewShape.x + 1.1) * 2, (crewShape.z + 1.1) * 2, 1);
  floor.scale.set((Math.max(projectShape.x, 0.9) + 1.6) * 2, (Math.max(projectShape.z, 0.9) + 1.6) * 2, 1);
  // The room the rings may use, leaving the header on top and the hint below (in -1 to 1 screen units).
  const roof = 1 - (2 * (HEADER_ROOM_PX + 6)) / height;
  const ground = -1 + (2 * 46) / height;
  const side = 1 - (2 * 14) / width;
  aim.middle = (aim.crewY + -1) / 2;
  aim.distance = 10;
  // Fit by looking: the back crew's heads, the front project's name and both rings' sides must land on screen.
  for (let pass = 0; pass < 8; pass += 1) {
    placeCamera();
    const head = ndcOf(0, aim.crewY + STANDEE_HEIGHT + 0.1, -crewShape.z).y;
    const feet = ndcOf(0, -0.95 - 0.12, Math.max(projectShape.z, 0.6) + 0.1).y;
    const reachX = Math.max(ndcOf(crewShape.x + 0.42, aim.crewY + 0.5, 0).x, ndcOf(projectShape.x + 0.7, 0, 0).x);
    const span = (head - feet) / (roof - ground);
    const across = reachX / side;
    aim.distance *= Math.max(span, across, 0.6) ** 0.9;
    // Slide the aim so the picture sits in the middle of the room it has.
    const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aim.distance;
    aim.middle += (((head + feet) / 2 - (roof + ground) / 2) * slope) / 1.1;
  }
  placeCamera();
  crewRing.position.y = aim.crewY;
  scene.fog.near = aim.distance * 0.9;
  scene.fog.far = aim.distance + crewShape.z * 2 + 7;
}

/** Each ring turns on its own: a swipe turns the one it starts on, with inertia. */
const projectTurn = { spin: 0, speed: 0, auto: TURN_PER_SECOND };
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
function placeLabel(label, group, depth, below, opacity) {
  group.getWorldPosition(spot);
  spot.y -= below;
  spot.project(camera);
  placed.x = (spot.x + 1) * (window.innerWidth / 2);
  placed.y = (1 - spot.y) * (window.innerHeight / 2);
  placed.scale = 0.9 + depth * 0.1;
  label.style.transform = `translate(${placed.x}px, ${placed.y}px) translate(-50%, 0) scale(${placed.scale})`;
  if (opacity !== undefined) label.style.opacity = String(opacity);
}

function placeLabels() {
  const fade = 1 - focusAmount;
  for (const piece of pieces) {
    piece.group.getWorldPosition(spot);
    const depth = radius === 0 ? 1 : THREE.MathUtils.clamp((spot.z / projectShape.z + 1) / 2, 0, 1);
    placeLabel(piece.label, piece.group, depth, SLAB.height / 2 + 0.16, (0.45 + depth * 0.55) * fade);
  }
  const gathered = focused === HALL ? focusAmount : 0;
  for (const piece of members) {
    piece.group.getWorldPosition(spot);
    const depth = THREE.MathUtils.clamp((spot.z / crewShape.z + 1) / 2, 0, 1);
    // The back of the ring goes nameless so the names that show read clean; a name comes in fast as they come round.
    const ringOpacity = THREE.MathUtils.clamp((depth - 0.4) / 0.1, 0, 1);
    placeLabel(piece.label, piece.group, gathered > 0.5 ? 1 : depth, 0.02);
    measureMember(piece, camera, placed.x, placed.y, placed.scale, depth, Math.max(ringOpacity * fade, gathered));
  }
  placeLabel(hallLabel, hallNameSpot, 1, 0);
  measureName(hallName, placed.x, placed.y, placed.scale, 1, fade);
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
}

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
  crewRing.position.y = aim.crewY - 0.45 * (1 - risen);
  ring.position.y = -0.3 * (1 - risen);
  turnRing(projectTurn, seconds, moving);
  turnRing(crewTurn, seconds, moving);
  if (focused === null) {
    for (const piece of pieces) onOval(piece.home, piece.seat, pieces.length, projectTurn.spin, projectShape);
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
    piece.body.rotation.y = projectTurn.spin * 0.4 + (moving ? time * 0.25 : 0);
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
    piece.halo.material.opacity = (piece.waiting ? 0.75 + (moving ? 0.25 * Math.sin(time * 2.4) : 0) : 0.5) * (piece === focused ? 1 : 1 - 0.85 * focusAmount);
    piece.halo.material.color.setHex(piece.waiting ? 0xffb35c : 0x8fb6cc);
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
  hallTable.userData.rim.material.opacity = 0.7 * shimmer * (1 - focusAmount);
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
