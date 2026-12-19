// The 3D home (Stage 5): a dark glass stage with the project ring slowly turning.
// The crew ring joins once the agents' real models exist (step 152).
import * as THREE from "./three.js";
import { button, get, make, post, whenUnpaired } from "../home/api.js";

const TURN_PER_SECOND = 0.12;
const RING_POLL_MS = 30_000;
const OBJECT_SIZE = 1.25;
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
function lightPool() {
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
  pool.position.y = -0.95;
  return pool;
}
const floor = lightPool();
scene.add(floor);

const ring = new THREE.Group();
scene.add(ring);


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
  const label = make("span", "label glass", project.replace(/-/g, " "));
  labels.append(label);
  return label;
}

function layOut(entries) {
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
    const piece = { project: entry.project, group, body, label: labelFor(entry.project), waiting: false, bob: index * 1.7 };
    if (entry.object !== null) swapInModel(piece, entry.object);
    return piece;
  });
  empty.hidden = entries.length > 0;
  hint.hidden = entries.length < 2;
  frameCamera();
  ring.updateMatrixWorld(true);
  placeLabels();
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
  } catch {
    // Unpaired or offline: the gate or the last good ring stays up.
  }
}

function frameCamera() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  const reach = radius + 0.75;
  const fitWidth = reach / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.min(camera.aspect, 1.6);
  const fitHeight = (reach + 0.4) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const distance = Math.max(fitWidth * 0.95, fitHeight * 0.95);
  camera.position.set(0, distance * 0.24, distance);
  camera.lookAt(0, -0.05, 0);
  camera.updateProjectionMatrix();
}

let spin = 0;
let spinSpeed = 0;
let dragging = null;

canvas.addEventListener("pointerdown", (event) => {
  dragging = { x: event.clientX, at: performance.now() };
  spinSpeed = 0;
  canvas.setPointerCapture(event.pointerId);
  hint.classList.add("gone");
});
canvas.addEventListener("pointermove", (event) => {
  if (dragging === null) return;
  const now = performance.now();
  const turned = ((event.clientX - dragging.x) / window.innerWidth) * Math.PI;
  spin += turned;
  spinSpeed = turned / Math.max((now - dragging.at) / 1000, 0.008);
  dragging = { x: event.clientX, at: now };
});
const letGo = () => {
  dragging = null;
};
canvas.addEventListener("pointerup", letGo);
canvas.addEventListener("pointercancel", letGo);

const spot = new THREE.Vector3();
function placeLabels() {
  const halfWidth = window.innerWidth / 2;
  const halfHeight = window.innerHeight / 2;
  for (const piece of pieces) {
    piece.group.getWorldPosition(spot);
    const depth = radius === 0 ? 1 : (spot.z / radius + 1) / 2;
    spot.y -= 0.88;
    spot.project(camera);
    const x = spot.x * halfWidth + halfWidth;
    const y = -spot.y * halfHeight + halfHeight;
    piece.label.style.transform = `translate(${x}px, ${y}px) translate(-50%, 0) scale(${0.82 + depth * 0.18})`;
    piece.label.style.opacity = String(0.35 + depth * 0.65);
  }
}

// Automated test browsers draw WebGL in software, where glass at full rate starves the page.
const FRAME_GAP_MS = navigator.webdriver ? 250 : 0;
let lastDrawn = 0;
const clock = new THREE.Clock();
function frame(now = 0) {
  if (now - lastDrawn < FRAME_GAP_MS) {
    requestAnimationFrame(frame);
    return;
  }
  lastDrawn = now;
  const seconds = clock.getDelta();
  const time = clock.elapsedTime;
  const moving = !stillness.matches;
  if (dragging === null) {
    spin += spinSpeed * seconds;
    spinSpeed *= Math.pow(0.04, seconds);
    if (moving && Math.abs(spinSpeed) < TURN_PER_SECOND) spin += TURN_PER_SECOND * seconds;
  }
  ring.rotation.y = spin;
  for (const piece of pieces) {
    piece.body.rotation.y = -spin * 0.6 + (moving ? time * 0.25 : 0);
    piece.group.position.y = moving ? Math.sin(time * 0.8 + piece.bob) * 0.06 : 0;
    const core = piece.body.userData.core;
    if (core !== undefined) {
      const pulse = piece.waiting && moving ? 0.5 + 0.5 * Math.sin(time * 2.4) : 0;
      core.material.emissive.setHex(piece.waiting ? 0xffc46e : 0xbfd6e0);
      core.material.emissiveIntensity = piece.waiting ? 1.4 + pulse * 1.6 : 0.55;
    }
  }
  placeLabels();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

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
setInterval(refresh, RING_POLL_MS);
requestAnimationFrame(frame);
