// The 3D home (Stage 5): a dark glass stage with the crew ring on top and the
// project ring below, each slowly turning. Tap anyone or anything to bring it forward.
import * as THREE from "./three.js";
import { at, button, get, make, post, whenUnpaired } from "../home/api.js";
import { CREW, nameOf } from "../home/people.js";
import { animateMember, backToIdle, faceForward, hallDiscOf, membersOf, onBody, STANDEE_HEIGHT, swapInBody } from "./crew-ring.js";
import { forget, readCrew, redraw, roleWordsOf, showHall, showMember } from "./crew-panel.js";
import { crewListOf, hallRowsOf } from "./crew-words.js";

const TURN_PER_SECOND = 0.12;
const CREW_TURN_PER_SECOND = -0.07;
/** The crew ring stands on its own floor this high above the projects; a tall phone screen has room to spread them apart. */
const CREW_Y = 1.55;
const CREW_Y_TALL = 2.5;
const CREW_RADIUS = 1.9;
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
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
scene.background = backdrop();
const environment = new THREE.PMREMGenerator(renderer).fromScene(new THREE.RoomEnvironment(), 0.04).texture;
scene.environment = environment;
scene.environmentIntensity = 0.7;

const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(3, 6, 4);
const rim = new THREE.DirectionalLight(0x9fc4ff, 1.2);
rim.position.set(-4, 2, -5);
scene.add(key, rim);

/** The dark vignette, painted into the scene so the glass has something real to bend. */
function backdrop() {
  const paint = document.createElement("canvas");
  paint.width = 512;
  paint.height = 512;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(256, 210, 0, 256, 256, 420);
  fade.addColorStop(0, "#161b20");
  fade.addColorStop(0.5, "#090b0d");
  fade.addColorStop(1, "#030404");
  brush.fillStyle = fade;
  brush.fillRect(0, 0, 512, 512);
  const texture = new THREE.CanvasTexture(paint);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** A soft pool of light under the ring that fades to the dark, instead of a hard floor edge. */
function lightPool(y = -0.95) {
  const size = 256;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  const fade = brush.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, "rgba(150, 175, 190, 0.20)");
  fade.addColorStop(0.45, "rgba(90, 110, 125, 0.08)");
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
const crewFloor = lightPool(CREW_Y);
crewFloor.scale.setScalar((CREW_RADIUS + 1.1) * 2);
scene.add(crewFloor);


const glassMaterial = () =>
  new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0.08,
    transmission: 1,
    thickness: 0.7,
    ior: 1.45,
    iridescence: 0.35,
    iridescenceIOR: 1.3,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    attenuationColor: new THREE.Color(0x9fb8c4),
    attenuationDistance: 3,
  });

const loader = new THREE.GLTFLoader();
let pieces = [];
let radius = 2.2;

/** A project with no model yet: a glass block with a soft light inside, so a new project never leaves a hole. */
function standIn() {
  const holder = new THREE.Group();
  const block = new THREE.Mesh(new THREE.RoundedBoxGeometry(0.95, 1.3, 0.34, 8, 0.16), glassMaterial());
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.12, 4),
    new THREE.MeshStandardMaterial({ color: 0x0f1214, emissive: 0xbfd6e0, emissiveIntensity: 0.55, roughness: 0.3 }),
  );
  holder.add(block, core);
  holder.userData.core = core;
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
  floor.scale.setScalar((Math.max(radius, 0.9) + 1.6) * 2);
  pieces = entries.map((entry, index) => {
    const angle = (index / entries.length) * Math.PI * 2;
    const group = new THREE.Group();
    group.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
    const body = standIn();
    group.add(body);
    ring.add(group);
    const piece = { kind: "project", project: entry.project, group, home: group.position.clone(), body, label: labelFor(entry.project), waiting: false, bob: index * 1.7 };
    if (entry.object !== null) swapInModel(piece, entry.object);
    return piece;
  });
  empty.hidden = entries.length > 0;
  frameCamera();
  ring.updateMatrixWorld(true);
  placeLabels();
}

// ---- the crew ring: everyone on the crew, standing in a slow circle above the projects.
let members = [];
const hallDisc = hallDiscOf(glassMaterial());
crewRing.add(hallDisc);
const hallLabel = button("tag hall-tag glass", "Hall", (event) => focusOn(HALL, { byKeyboard: event.detail === 0 }), "Hall, the whole crew");
labels.append(hallLabel);
const HALL = { kind: "hall", label: hallLabel };

function layOutCrew(list) {
  members = membersOf(list, (piece, byKeyboard) => focusOn(piece, { byKeyboard }));
  members.forEach((piece, index) => {
    const angle = (index / members.length) * Math.PI * 2;
    piece.group.position.set(Math.sin(angle) * CREW_RADIUS, 0, Math.cos(angle) * CREW_RADIUS);
    piece.home.copy(piece.group.position);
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

function frameCamera() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  crewRing.position.y = camera.aspect < 0.8 ? CREW_Y_TALL : CREW_Y;
  crewFloor.position.y = crewRing.position.y;
  // The hall floats over the ring's middle, high enough to clear the heads at the back from this camera.
  hallDisc.position.y = camera.aspect < 0.8 ? 1.95 : 1.5;
  // Both rings and their names fit across; the crew's heads and the projects' names fit top to bottom.
  const reach = Math.max(radius + 0.75, CREW_RADIUS + 0.55);
  const bottom = -1.25;
  const top = crewRing.position.y + Math.max(STANDEE_HEIGHT + 0.15, hallDisc.position.y + 0.35);
  const fitWidth = reach / slope / Math.min(camera.aspect, 1.6);
  const fitHeight = ((top - bottom) / 2 + 0.9) / slope;
  const distance = Math.max(fitWidth * 0.95, fitHeight);
  const middle = (top + bottom) / 2;
  // A tall screen looks down a little more, so the back of each ring opens up instead of hiding behind the front.
  camera.position.set(0, middle + distance * (camera.aspect < 0.8 ? 0.4 : 0.27), distance);
  camera.lookAt(0, middle, 0);
  camera.updateProjectionMatrix();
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
  between.set(0, (crewRing.position.y + 0.75) / 2, radius).project(camera);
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
  hitTargets = [...pieces.map((piece) => piece.group), ...members.map((piece) => piece.face), hallDisc];
  hits.length = 0;
  raycaster.intersectObjects(hitTargets, true, hits);
  for (const hit of hits) {
    if (hit.object.userData.standee === true && !onBody(hit)) continue;
    if (hallDisc.getObjectById(hit.object.id) !== undefined || hit.object === hallDisc) return HALL;
    const owner = [...pieces, ...members].find((piece) => piece.group.getObjectById(hit.object.id) !== undefined);
    if (owner !== undefined) return owner;
  }
  return null;
}

const spot = new THREE.Vector3();
function placeLabel(label, group, depth, below, opacity) {
  group.getWorldPosition(spot);
  spot.y -= below;
  spot.project(camera);
  const x = (spot.x + 1) * (window.innerWidth / 2);
  const y = (1 - spot.y) * (window.innerHeight / 2);
  label.style.transform = `translate(${x}px, ${y}px) translate(-50%, 0) scale(${0.82 + depth * 0.18})`;
  label.style.opacity = String(opacity);
}

function placeLabels() {
  const fade = 1 - focusAmount;
  for (const piece of pieces) {
    piece.group.getWorldPosition(spot);
    const depth = radius === 0 ? 1 : (spot.z / radius + 1) / 2;
    placeLabel(piece.label, piece.group, depth, 0.88, (0.35 + depth * 0.65) * fade);
  }
  const gathered = focused === HALL ? focusAmount : 0;
  for (const piece of members) {
    piece.group.getWorldPosition(spot);
    const depth = THREE.MathUtils.clamp((spot.z / CREW_RADIUS + 1) / 2, 0, 1);
    // The back of the ring stays quiet so the front names read; gathered in the hall, everyone's name shows.
    const ringOpacity = depth < 0.5 ? 0 : (depth - 0.5) / 0.5;
    const opacity = Math.max(ringOpacity * fade, gathered);
    placeLabel(piece.label, piece.group, gathered > 0.5 ? 1 : depth, 0.02, opacity);
    // A name too faint to see can't be tapped by accident; it still takes the keyboard.
    piece.label.classList.toggle("quiet", opacity < 0.2);
  }
  placeLabel(hallLabel, hallDisc, 0.6, -0.2, fade);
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
  turnRing(projectTurn, seconds, moving);
  turnRing(crewTurn, seconds, moving);
  ring.rotation.y = projectTurn.spin;
  crewRing.rotation.y = crewTurn.spin;
  scene.updateMatrixWorld();
  if (!stillness.matches) focusAmount += (focusTarget - focusAmount) * (1 - Math.pow(0.0025, seconds));
  const eased = easeInOut(focusAmount);
  if (focused?.kind === "project") frontSpot(ring, PIECE_HEIGHT);
  if (focused?.kind === "member") frontSpot(crewRing, STANDEE_HEIGHT);
  if (focused === HALL) hallSpots();
  // With the crew up front, the projects sink out of the way; glass ignores opacity, so dimming alone leaves it showing.
  const sink = focused !== null && focused.kind !== "project" ? 1.4 * focusAmount : 0;
  for (const piece of pieces) {
    piece.body.rotation.y = -projectTurn.spin * 0.6 + (moving ? time * 0.25 : 0);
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
    const core = piece.body.userData.core;
    if (core !== undefined) {
      const pulse = piece.waiting && moving ? 0.5 + 0.5 * Math.sin(time * 2.4) : 0;
      core.material.emissive.setHex(piece.waiting ? 0xffc46e : 0xbfd6e0);
      core.material.emissiveIntensity = piece.waiting ? 1.4 + pulse * 1.6 : 0.55;
    }
  }
  for (let index = 0; index < members.length; index += 1) {
    const piece = members[index];
    let dim = 1 - 0.9 * focusAmount;
    if (piece === focused) {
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
    animateMember(piece, time, moving, crewRing.rotation.y, dim);
  }
  hallDisc.scale.setScalar(1 - 0.6 * focusAmount);
  hallDisc.visible = focusAmount < 0.9;
  hallDisc.userData.glow.material.opacity = 1 - focusAmount;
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
  const perRow = camera.aspect < 1 ? 5 : members.length;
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
    const feet = room.top + room.height - 30 - seat.row * (standPixels * 0.8 + 40);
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
