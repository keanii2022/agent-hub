// The 3D home (Stage 5): a dark glass stage with the Hall up top, the crew gathered
// round it, and the project ring below. Tap anyone or anything to bring it forward.
import * as THREE from "./three.js";
import { at, button, get, make, post, whenUnpaired } from "../home/api.js";
import { CREW, nameOf } from "../home/people.js";
import { animateMember, backToIdle, doingOf, faceForward, gatherSpotsOf, HALL_BUILDING, hallBuildingOf, measureMember, measureName, membersOf, onBody, partNames, settleNames, STANDEE_HEIGHT, swapInBody, swapInHall } from "./crew-ring.js";
import { leavePosts, openPostNext } from "./posts.js";
import { readPosts, waitingPosts } from "./posts-data.js";
import { forget, jobsOpen, readCrew, redraw, roleWordsOf, showHall, showMember, thinkingNow } from "./crew-panel.js";
import { crewListOf, hallRowsOf } from "./crew-words.js";
import { closeRoom, openRoom, roomOpenFor } from "./project-room.js";
import { closeClassroom, openClassroom } from "./classroom.js";
import { drawWires } from "./chat-wires.js";
import { liftOverKeyboard } from "./keyboard-lift.js";
import { startFixChat } from "./fix-chat.js";
import { startUsageRing } from "./usage-ring.js";
import { airOf } from "./stage-air.js";
import { startPlay } from "./play.js";
import { hasProjectLight, markSeen, projectLightOf, projectLightsOn, seenAtOf } from "./state-lights.js";

/** The Hall and its crew stand on their own floor this high above the projects; a tall phone screen has room to spread them apart. */
const CREW_Y = 3.7;
const CREW_Y_TALL = 3.9;
// On its side the crew stands only a little above the projects: height is what a landscape phone lacks.
const CREW_Y_WIDE = 2.2;
/**
 * How far the crew reaches out round the Hall: across (x) and forward (z). Wide on a wide screen, so the
 * sides stand clear of the building; on a tall one they stand closer in and further forward.
 */
const GATHER = { x: 4.8, z: 3.3, wide: false, arc: true };
/** The crew stands a size up on the stage, so they read next to a Hall that's the main thing up top. */
const CREW_SIZE = 1;
/** Upright on a phone, width runs out long before height: everyone and the Hall stand a size up to use it. */
const CREW_SIZE_TALL = 1.45;
/** How far out the ends of an upright row stand, wide enough that nobody's hands touch the next person's. */
const ROW_HALF = 2.65;
/** Half a body's width across its open arms, at size 1. */
const ARMS_HALF = 0.42;
const HALL_SIZE_TALL = 1.25;
const look = { crew: CREW_SIZE, hall: 1 };
const GATHER_TALL = { x: 2.5, z: 2.8, wide: false, arc: false };
// A phone on its side has width to burn and almost no height: the crew spreads out and stands shallower.
const GATHER_WIDE = { x: 8.4, z: 2.3, wide: true, arc: false };
/** How far the camera looks down (rise over distance): steeper on a tall screen so the back of each ring opens up above the front. */
const LOOK_DOWN = 0.56;
const LOOK_DOWN_TALL = 0.75;
// With the crew in rows, the camera keeps this rise over distance above the crew's own floor (see placeCamera).
const LOOK_DOWN_ROWS = 0.6;
// A landscape phone is seen nearly level, so depth costs little height and everything can stand bigger.
const LOOK_DOWN_WIDE = 0.36;
/** The first load: the rings rise into place over this long. */
const ENTRANCE_S = 1.6;
const RING_POLL_MS = 30_000;
const OBJECT_SIZE = 1.45;
const PIECE_HEIGHT = 1.3;
/** A press that moves less than this, and lets go this soon, is a tap; anything else is a turn. */
const TAP_SLOP_PX = 8;
const TAP_MS = 500;
const stillness = window.matchMedia("(prefers-reduced-motion: reduce)");

const canvas = document.getElementById("scene");
const labels = document.getElementById("labels");
const empty = document.getElementById("empty");
const hint = document.getElementById("hint");
const signedOutLine = document.getElementById("signed-out");
/** The hub's Claude login has run out: `{ words, fix, command }` as the hub says it, or null. */
let signedOut = null;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(navigator.webdriver ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const environment = new THREE.PMREMGenerator(renderer).fromScene(new THREE.RoomEnvironment(), 0.04).texture;
scene.environment = environment;
// Fog in the backdrop's own dark, so the back of each ring falls away instead of sitting flat.
const DARK = 0x07090b;
scene.fog = new THREE.Fog(DARK, 8, 20);

// A longish lens: the back of each ring keeps its size instead of shrinking into a pile.
const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
// One key from high up front, a cool edge from behind, and a dim sky-and-ground fill: lit like a room, not haloed.
// Their colour and strength follow the time of day (stage-air.js).
const key = new THREE.DirectionalLight(0xffe4c4, 2);
key.position.set(-3.5, 6, 5);
const rim = new THREE.DirectionalLight(0x9db6cf, 0.9);
rim.position.set(-4, 3, -5);
const fill = new THREE.HemisphereLight(0x8ea3b6, 0x1b1611, 0.5);
const side = new THREE.DirectionalLight(0xd8e2ea, 0.6);
side.position.set(4, 3, 4);
scene.add(key, rim, fill, side);

/** Buildings whose lit windows burn warmer after dark; filled in as they're built. */
const litBuildings = [];
const air = airOf({ renderer, scene, lights: { key, rim, fill, side }, windows: () => litBuildings });
const play = startPlay({ camera, canvas });

const ring = new THREE.Group();
scene.add(ring);
/** The Hall's floor: the building, and the crew gathered round it. */
const village = new THREE.Group();
village.position.y = CREW_Y;
scene.add(village);
const crewShape = { ...GATHER };
const projectShape = { x: 2.2, z: 2.2 };
/** With the Hall open, the crew lines up above its sheet; on a phone every other name drops this far so all ten fit. */
const hallStrip = { stagger: false };
const STAGGER_PX = 22;

/**
 * A seat's spot on its oval, `spin` of the way round. Seats drift apart near the oval's ends,
 * where the camera sees the ring edge-on, so the people there don't stack up behind each other.
 */
const SPREAD_AT_ENDS = 0.1;
/** Projects sit the other way: drawn toward the sides, because names at the front and back of a ring sit side by side on screen. */
const PROJECT_SPREAD = -0.3;
/** Three on a phone: the side two sit further back, so the front one's top stays clear of their names. */
const PROJECT_SPREAD_FEW_TALL = 0.1;
/**
 * Five projects and up, by screen: how far the seats drift off even, and how wide and deep the oval opens for its
 * radius. Measured over whole turns of the ring, so no name lands on the thing in front of it.
 */
function crowdedRing() {
  if (camera.aspect < 0.8) return window.innerWidth < 600 ? { spread: 0, x: 1.6, z: 2.3 } : { spread: 0.15, x: 1.9, z: 1.5 };
  const spread = pieces.length === 5 ? 0.15 : 0.3;
  if (window.innerHeight < 500) return { spread, x: pieces.length > 7 ? 4.2 : 5, z: 0.9 };
  return pieces.length === 5 ? { spread, x: 2.5, z: 1.15 } : { spread, x: 3.1, z: 1.5 };
}
/**
 * A phone on its side, by how many projects: how far the seats drift off even, and how deep the oval opens for its
 * radius. Seen that level, one passing behind another only clears it with depth, measured over whole turns.
 */
const SIDEWAYS_RING = { 2: { spread: 0.15, z: 1.5 }, 3: { spread: 0.15, z: 1.1 }, 4: { spread: 0.4, z: 1.55 } };
const sidewaysRing = () => (camera.aspect > 1.9 ? SIDEWAYS_RING[pieces.length] : undefined);
const CROWDED_CREW_SCALE = 1.35;
/** A small phone, or eight projects and up on any phone: any bigger and the crew's names run out of room between the bodies. */
const PACKED_CREW_SCALE = 1.06;
const projectSpread = () => {
  if (pieces.length > 4) return crowdedRing().spread;
  return camera.aspect < 0.8 && pieces.length <= 3 ? PROJECT_SPREAD_FEW_TALL : (sidewaysRing()?.spread ?? PROJECT_SPREAD);
};
function onOval(home, seat, count, spin, shape, spread = SPREAD_AT_ENDS) {
  const even = (seat / count) * Math.PI * 2 + spin;
  const angle = even - spread * Math.sin(2 * even);
  home.set(Math.sin(angle) * shape.x, 0, Math.cos(angle) * shape.z);
}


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
const PROJECT_NAME_GAP_PX = 4;
/** Room the front project's name takes under that gap (its 44px tap box, pulled up 8px, and its purpose line), for framing. */
const PROJECT_NAME_PX = 46;
/** Clear space kept under the top buttons (14px inset + 44px buttons + 28px air), and over the hint (its 40px + 20px air). */
const TOP_CLEAR_PX = 86;
const BOTTOM_CLEAR_PX = 60;
const ROWS_BOTTOM_CLEAR_PX = 48;
/** How much further in a phone's notch and home bar push the buttons and the hint than on a plain screen, and the signed-out line's second row. */
function safeInsets() {
  const plainButtonsBottom = 58;
  const plainHintBottom = 19;
  const buttons = document.querySelector("header.top .pill")?.getBoundingClientRect().bottom ?? 0;
  const homeBar = Math.max(0, parseFloat(getComputedStyle(hint).bottom) - plainHintBottom) || 0;
  const secondRow = signedOut === null ? 0 : Math.max(0, signedOutLine.offsetHeight - hint.offsetHeight);
  const tallerLine = secondRow > 8 ? secondRow + 6 : 0;
  return { top: Math.max(0, buttons - plainButtonsBottom), bottom: homeBar + tallerLine };
}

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
const PROJECT_FLOOR_Y = -1.0;
air.floor.position.y = PROJECT_FLOOR_Y;
/** About where a project's top stands, for keeping names clear of it. */
const PROJECT_TOP_Y = 0.72;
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
 * Each project stands on its own low base, tinted faintly by what it's for, so a business, the money
 * and a portfolio piece read as three different things. Known purposes keep their colour; any other
 * word gets one of the spares, the same one every time. Never amber: that's for waiting on Keani.
 */
const PURPOSE_TINTS = { business: 0x7196b8, money: 0x7fae84, portfolio: 0xae8fc2 };
const SPARE_TINTS = [0x86aeb0, 0x9aa0c4, 0xb59a9a, 0x9fb38a];
function tintOf(purpose) {
  if (purpose === null) return 0x8e9aa4;
  if (PURPOSE_TINTS[purpose] !== undefined) return PURPOSE_TINTS[purpose];
  let sum = 0;
  for (const letter of purpose) sum = (sum * 31 + letter.charCodeAt(0)) % 997;
  return SPARE_TINTS[sum % SPARE_TINTS.length];
}
const PLINTH = { radius: 0.62, height: 0.08 };
const plinthShape = new THREE.CylinderGeometry(PLINTH.radius, PLINTH.radius + 0.03, PLINTH.height, 64);
const plinthEdgeShape = new THREE.TorusGeometry(PLINTH.radius - 0.035, 0.007, 6, 96).rotateX(Math.PI / 2);
const tinted = new THREE.Color();
function plinthOf(purpose) {
  const tint = tintOf(purpose);
  const holder = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: tinted.set(0x15181b).lerp(new THREE.Color(tint), 0.3).clone(), roughness: 0.6, metalness: 0.15, transparent: true });
  const top = new THREE.Mesh(plinthShape, stone);
  top.position.y = PLINTH.height / 2;
  // One fine line of the tint set into the top: the only colour on the base.
  const edge = new THREE.Mesh(plinthEdgeShape, new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: 0.42, fog: false }));
  edge.position.y = PLINTH.height + 0.002;
  holder.add(top, edge);
  holder.userData.stone = stone;
  holder.userData.edge = edge.material;
  edge.raycast = () => {};
  return holder;
}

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
  // Centred on its biggest part, not its whole outline: the safe's open door swings out in front, and centring
  // the outline pushed the safe itself to the back of its base.
  model.updateMatrixWorld(true);
  let biggest = 0;
  model.traverse((part) => {
    if (!part.isMesh) return;
    const own = new THREE.Box3().setFromObject(part);
    const ownSize = own.getSize(new THREE.Vector3());
    const volume = ownSize.x * ownSize.y * ownSize.z;
    if (volume <= biggest) return;
    biggest = volume;
    const middle = own.getCenter(new THREE.Vector3());
    center.x = middle.x;
    center.z = middle.z;
  });
  model.position.sub(center);
  const holder = new THREE.Group();
  // A group of its own on the object's middle: play spins and squashes this, the stage's own sway turns the holder.
  const turn = new THREE.Group();
  turn.add(model);
  holder.add(turn);
  holder.userData.turn = turn;
  holder.scale.setScalar(OBJECT_SIZE / Math.max(size.x, size.y, size.z, 0.001));
  return holder;
}

/**
 * How far a piece reaches below its middle and across, so its base sits just under it, a quarter wider
 * than what stands on it, and its name hangs under the base.
 */
function footprintOf(piece) {
  const box = new THREE.Box3().setFromObject(piece.body);
  const size = box.getSize(new THREE.Vector3());
  piece.base = Math.max(0.3, -box.min.y);
  piece.front = Math.max(0.15, box.max.z);
  // Every base stands on the one floor, which mirrors it; what stands on it rests a hair above.
  piece.restY = PROJECT_FLOOR_Y + PLINTH.height + 0.03 + piece.base;
  piece.home.y = piece.restY;
  const reach = Math.max(0.42, (Math.max(size.x, size.z) / 2) * 1.25);
  piece.plinth.scale.set(reach / PLINTH.radius, 1, reach / PLINTH.radius);
  piece.reach = reach;
  // Seen a little from above, so its depth shows as height too.
  piece.looksTall = size.y * 0.93 + size.z * 0.4;
}

function swapInModel(piece, address) {
  loader.load(
    address,
    (gltf) => {
      if (!pieces.includes(piece)) return;
      piece.group.remove(piece.body);
      if (hasProjectLight(piece.project)) piece.light = projectLightsOn(gltf.scene);
      piece.body = fitted(gltf.scene);
      footprintOf(piece);
      piece.group.add(piece.body);
      play.adopt(piece);
    },
    undefined,
    () => {},
  );
}

function labelFor(project, purpose) {
  const name = project.replace(/-/g, " ");
  const label = button("label glass", name, (event) => {
    const piece = pieces.find((each) => each.label === label);
    // A click with no pointer behind it (detail 0) came from the keyboard, so the keyboard follows into the panel.
    if (piece !== undefined) focusOn(piece, { byKeyboard: event.detail === 0 });
  }, purpose === null ? "" : `${name}, ${purpose}`);
  // The purpose is drawn under the name by CSS, so the name stays the button's own words.
  if (purpose !== null) {
    label.dataset.sub = purpose;
    label.style.setProperty("--tint", `#${tintOf(purpose).toString(16).padStart(6, "0")}`);
  }
  labels.append(label);
  return label;
}

function seatOf(piece, spin) {
  onOval(piece.home, piece.seat, pieces.length, spin, projectShape, projectSpread());
  piece.home.y = piece.restY;
}

function layOut(entries) {
  if (focused?.kind === "project") letGoOfFocus();
  for (const piece of pieces) {
    ring.remove(piece.group, piece.shadow, piece.plinth);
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
    shadow.position.y = PROJECT_FLOOR_Y + PLINTH.height + 0.004;
    shadow.raycast = () => {};
    const purpose = typeof entry.purpose === "string" ? entry.purpose : null;
    const plinth = plinthOf(purpose);
    ring.add(plinth, shadow, group);
    const piece = { kind: "project", project: entry.project, group, home: group.position.clone(), body, label: labelFor(entry.project, purpose), waiting: false, activity: null, light: null, bob: index * 1.7, seat: index, halo, shadow, plinth, base: SLAB.height / 2, front: SLAB.depth / 2, restY: 0, sway: 0, reach: PLINTH.radius, nameBox: { left: 0, right: 0, top: 0, bottom: 0 }, nameSize: { w: 0, h: 0, box: 0 }, nameDepth: 0, nameWant: 0, nameRoom: 1, nameBlocked: false };
    footprintOf(piece);
    if (entry.object !== null) swapInModel(piece, entry.object);
    return piece;
  });
  empty.hidden = entries.length > 0;
  frameCamera();
  for (const piece of pieces) {
    seatOf(piece, projectTurn.spin);
    piece.group.position.copy(piece.home);
    piece.plinth.position.set(piece.home.x, PROJECT_FLOOR_Y, piece.home.z);
  }
  ring.updateMatrixWorld(true);
  placeLabels();
}

// ---- the Hall: its own building up top, the whole crew gathered loosely round it.
let members = [];
const hallBuilding = hallBuildingOf();
village.add(hallBuilding);
litBuildings.push(hallBuilding);
const hallLabel = button("tag hall-tag glass", "Hall", (event) => focusOn(HALL, { byKeyboard: event.detail === 0 }), "Hall, the whole crew");
// Like a project, the Hall says what it is under its name, so it never reads as one more person.
hallLabel.dataset.sub = "the whole crew";
labels.append(hallLabel);
const HALL = { kind: "hall", label: hallLabel };
/** The hall's name sits on the ground just in front of its steps; it stays put while the building turns. */
const hallNameSpot = new THREE.Object3D();
village.add(hallNameSpot);
/** Where the Hall stands across: right of the middle when the classroom is beside it, so the two are centred as a pair (see placeClassroom). */
let hallX = 0;
const placeHallName = () => hallNameSpot.position.set(hallX, 0, hallBuilding.userData.front * look.hall + 0.08);
placeHallName();
/** Spots round the Hall, in the village's space, and a slow wander off each so the group feels alive. */
let gatherSpots = [];
function homeOf(piece, index, time, moving) {
  const spot = gatherSpots[index];
  const wander = moving ? 1 : 0;
  piece.home.set(spot.x + Math.sin(time * 0.17 + piece.bob) * 0.07 * wander, 0, spot.z + Math.sin(time * 0.13 + piece.bob * 1.7) * 0.05 * wander);
}
/** The hall's name settles with the crew's; it counts as front-most, so it always shows and theirs make room. */
const OFF_SCREEN = { left: -1e6, right: -1e6, top: -1e6, bottom: -1e6 };
const hallName = { kind: "hall", label: hallLabel, nameBox: { left: 0, right: 0, top: 0, bottom: 0 }, nameSize: { w: 0, h: 0, box: 0 }, bodyBox: OFF_SCREEN, nameDepth: 1, nameWant: 0, nameRoom: 1, nameShown: false };

// ---- the classroom (step 168): a small building of its own on the crew's floor, where the crew learns and Keani judges their tests.
/** Air between the classroom and the end of a loose crew, in the stage's units. */
const CLASSROOM_GAP = 0.45;
/** Air between the classroom and the Hall when they stand side by side: tighter upright, where width is what limits everyone's size. */
const PAIR_GAP = 1.0;
const PAIR_GAP_ROWS = 0.6;
/** On a narrow phone the buildings are small but their names are not: stood this far apart, neither name covers the other. */
const PAIR_GAP_NARROW = 2.7;
const classroomBuilding = new THREE.Group();
village.add(classroomBuilding);
litBuildings.push(classroomBuilding);
/** Its outline at its own size: how far it reaches either side, back and front, and how tall it stands. */
const classroomLook = { minX: -0.5, maxX: 0.5, minZ: -0.25, maxZ: 0.25, top: 1, half: 0.5, front: 0.25 };
/** The made classroom stands at this share of the made Hall's scale, so its doors and windows match the Hall's. */
const CLASSROOM_OF_HALL = 0.8;
/**
 * Stands `model` on the floor: the glass stand-in at an object's size until the made model loads, like a project;
 * the made one at `scale` (from the Hall's), facing Keani.
 */
function standClassroom(model, scale = null) {
  let holder;
  if (scale === null) holder = fitted(model);
  else {
    const raw = new THREE.Box3().setFromObject(model);
    const middle = raw.getCenter(new THREE.Vector3());
    model.position.set(-middle.x, 0, -middle.z);
    holder = new THREE.Group();
    holder.add(model);
    holder.scale.setScalar(scale);
  }
  const box = new THREE.Box3().setFromObject(holder);
  holder.position.y = -box.min.y;
  classroomBuilding.clear();
  classroomBuilding.add(holder);
  Object.assign(classroomLook, { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, top: box.max.y - box.min.y });
  classroomLook.half = Math.max(-box.min.x, box.max.x);
  classroomLook.front = box.max.z;
}
standClassroom(standIn("classroom"));
const classroomLabel = button("tag classroom-tag glass", "Classroom", (event) => focusOn(CLASSROOM, { byKeyboard: event.detail === 0 }), "Classroom, training");
classroomLabel.dataset.sub = "training";
labels.append(classroomLabel);
const CLASSROOM = { kind: "classroom", label: classroomLabel };
const classroomNameSpot = new THREE.Object3D();
village.add(classroomNameSpot);
const classroomName = { kind: "classroom", label: classroomLabel, nameBox: { left: 0, right: 0, top: 0, bottom: 0 }, nameSize: { w: 0, h: 0, box: 0 }, bodyBox: OFF_SCREEN, nameDepth: 1, nameWant: 0, nameRoom: 1, nameShown: false };
/**
 * Beside the Hall on its left, on the same line, the two centred on the screen together. On a phone on its side
 * the crew stands either side of the Hall, so it's just past the crew's left end instead, at the back.
 *
 * On an upright phone with many projects there's no room for a third building, so the classroom shows only as
 * a glass tag beside the Hall's (the pill); its building isn't drawn.
 */
const classroomSpot = { x: 0, z: 0, pill: false };
/** Air between the Hall's tag and the classroom pill under it, in px. */
const CLASSROOM_PILL_GAP_PX = 6;
function placeClassroom() {
  const half = classroomLook.half * look.hall;
  classroomSpot.pill = !crewShape.tall && camera.aspect < 0.8;
  const paired = !crewShape.wide && !classroomSpot.pill;
  const gap = !crewShape.tall ? PAIR_GAP : narrow() ? PAIR_GAP_NARROW : PAIR_GAP_ROWS;
  hallX = paired ? gap / 2 + half : 0;
  hallBuilding.position.x = hallX;
  placeHallName();
  classroomSpot.x = paired ? hallX - (HALL_BUILDING.width / 2) * look.hall - gap - half : -(1.1 * crewShape.x + ARMS_HALF + CLASSROOM_GAP + half);
  classroomSpot.z = paired ? 0 : -0.22 * crewShape.z;
  classroomBuilding.position.set(classroomSpot.x, 0, classroomSpot.z);
  classroomBuilding.scale.setScalar(look.hall);
  classroomNameSpot.position.set(classroomSpot.x, 0, classroomSpot.z + classroomLook.front * look.hall + 0.08);
}
let names = [hallName, classroomName];
/** Where the pill's top sits on screen, from the Hall tag's top, in px: right under it, where the crew already leaves room. */
const pillYOf = (hallY) => hallY + wordsOf(hallLabel).h + CLASSROOM_PILL_GAP_PX;
/** The classroom's outline corners on screen (-1 to 1) for the fit, before the village is placed: widest x and highest y. */
function classroomReachOf() {
  if (classroomSpot.pill) return { x: 0, y: -1 };
  let x = 0;
  let y = -1;
  const scale = look.hall;
  for (let corner = 0; corner < 8; corner += 1) {
    const at = ndcOf(classroomSpot.x + (corner & 1 ? classroomLook.maxX : classroomLook.minX) * scale, aim.crewY + (corner & 2 ? classroomLook.top * scale : 0), classroomSpot.z + (corner & 4 ? classroomLook.maxZ : classroomLook.minZ) * scale);
    x = Math.max(x, Math.abs(at.x));
    y = Math.max(y, at.y);
  }
  return { x, y };
}

function layOutCrew(list) {
  members = membersOf(list, (piece, byKeyboard) => focusOn(piece, { byKeyboard }));
  names = [hallName, classroomName, ...members];
  gatherSpots = gatherSpotsOf(members.length, crewShape, crewShape.wide);
  members.forEach((piece, index) => {
    homeOf(piece, index, 0, false);
    piece.group.position.copy(piece.home);
    village.add(piece.group);
    labels.append(piece.label);
    const body = list[index].body;
    if (body !== null) swapInBody(piece, body, (each) => members.includes(each));
  });
  // Upright, the rows are fitted to the names, which only now have their real widths.
  if (crewShape.tall) frameCamera();
  else spreadNames();
  village.updateMatrixWorld(true);
  placeLabels();
}

/** Two crew names closer than this (px) read as one clump. A bit over the 8 the eye needs, so a slow wander can't close it. */
const NAME_AIR_PX = 18;
/**
 * The spot table only says roughly where everyone stands. This settles it on the real screen: each name is
 * measured where it will hang under its feet, and anyone whose name would crowd another's (or the Hall's) steps
 * sideways, in world space, until there's air. Names that can't go further out (the screen's edge) hold, and
 * nobody steps into the Hall's outline.
 */
/**
 * A name's drawn words, not its 44px tap box: how wide (the name or its small second line, whichever is wider;
 * that line hangs outside the box, so offsetWidth misses it), how tall, and how far down the tap box they start.
 */
const SUB_LINE_PX = 14;
const namePen = document.createElement("canvas").getContext("2d");
function wordsOf(label) {
  const look = getComputedStyle(label);
  namePen.font = `${look.fontWeight} ${look.fontSize} ${look.fontFamily}`;
  let wide = namePen.measureText(label.textContent).width;
  const line = parseFloat(look.fontSize) * 1.2;
  const sub = label.dataset.sub;
  if (sub) {
    const after = getComputedStyle(label, "::after");
    namePen.font = `${after.fontWeight} ${after.fontSize} ${after.fontFamily}`;
    wide = Math.max(wide, namePen.measureText(sub).width);
  }
  return { w: wide + 4, h: line + (sub ? SUB_LINE_PX : 0), down: Math.max(0, (label.offsetHeight - line) / 2) };
}
/**
 * The crew's names as they'll be drawn, measured from a stand-in tag when the crew hasn't arrived yet, so the stage
 * is laid out for them from the first frame and nothing jumps when they do.
 */
function crewWords() {
  if (members.length > 0) return members.map((piece) => wordsOf(piece.label));
  const stand = document.createElement("span");
  stand.className = "tag glass";
  stand.style.visibility = "hidden";
  labels.append(stand);
  const words = CREW.map((agent) => {
    stand.textContent = nameOf(agent);
    return wordsOf(stand);
  });
  stand.remove();
  return words;
}
/** Air (px) between a row's names and the heads of the row in front, and between the Hall's name and the back row. */
const ROW_AIR_PX = 10;
/** Neighbours in a row sit evenly spaced, so the tightest pair sets the step: this much air between their names. */
const ROW_NAME_AIR_PX = 12;
/** Air at the screen's edge in the rows layout. */
const ROW_EDGE_PX = 14;
/** Five names in a row don't fit a 320px phone with that air, and then no camera distance does: it backs off until everyone is a speck. */
const narrow = () => window.innerWidth < 360;
const rowAir = () => (narrow() ? { names: 8, edge: 8 } : { names: ROW_NAME_AIR_PX, edge: ROW_EDGE_PX });
/**
 * Upright on a phone the crew stands in two rows (see gatherSpotsOf), measured on the screen as the camera stands
 * now: the back row steps forward until its heads clear the Hall's name, the front row until its heads clear the
 * back row's names (with room kept for a "building" line), and both spread until neighbours' names have air.
 * Three projects in a near row spread the same way, by their two widest names.
 */
function measureRows(fewTall) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const downOf = (z, up = 0) => ((1 - ndcOf(0, aim.crewY + up, z).y) / 2) * height;
  const hallZ = hallBuilding.userData.front * look.hall + 0.08;
  const hallWords = wordsOf(hallLabel);
  const hallBottom = downOf(hallZ) + hallWords.down + hallWords.h;
  const crewNames = crewWords();
  const nameDown = Math.max(...crewNames.map((one) => one.down));
  const nameTall = Math.max(...crewNames.map((one) => one.h)) + SUB_LINE_PX;
  const tallest = STANDEE_HEIGHT * look.crew;
  let back = hallZ + 0.2;
  while (back < hallZ + 40 && downOf(back, tallest) < hallBottom + ROW_AIR_PX) back += 0.04;
  let front = back + 0.3;
  while (front < back + 40 && downOf(front, tallest) < downOf(back) + nameDown + nameTall + ROW_AIR_PX) front += 0.04;
  const widths = crewNames.map((one) => one.w);
  const inBack = Math.ceil(widths.length / 2);
  let needPx = 0;
  for (let index = 0; index + 1 < widths.length; index += 1) {
    if (index + 1 !== inBack) needPx = Math.max(needPx, (widths[index] + widths[index + 1]) / 2 + rowAir().names);
  }
  const pxPerUnit = (x, y, z) => Math.max(1, ((ndcOf(x + 1, y, z).x - ndcOf(x, y, z).x) / 2) * width);
  const x = Math.max(ROW_HALF, (needPx / pxPerUnit(0, aim.crewY, back)) * 2);
  // The projects get just enough depth that, as a swipe turns them past each other (two share a column when
  // they're 30° either side of the middle), the nearer one's top clears the further one's name.
  let projectZ = projectShape.z;
  let projectX = projectShape.x;
  if (fewTall && pieces.length > 1) {
    const words = pieces.map((piece) => wordsOf(piece.label));
    // The two side seats sit at sin(120°) of the oval's width; any two names there keep some air, with room for the rock.
    const [widest, next] = words.map((one) => one.w).sort((one, two) => two - one);
    projectX = Math.max(projectX, ((widest + (next ?? 0)) / 2 + NAME_AIR_PX + 8) / pxPerUnit(0, PROJECT_FLOOR_Y, 0) / 1.73);
    const nameFoot = PROJECT_NAME_GAP_PX + Math.max(...words.map((one) => one.down + one.h));
    const downAt = (x, y, z) => ((1 - ndcOf(x, y, z).y) / 2) * height;
    const column = projectX * 0.5;
    projectZ = 0.3;
    while (projectZ < 12 && downAt(column, PROJECT_TOP_Y, projectZ * 0.87) < downAt(column, PROJECT_FLOOR_Y, -projectZ * 0.87 + PLINTH.radius) + nameFoot + ROW_AIR_PX) projectZ += 0.04;
  }
  return { rows: [back, front], x, projectX, projectZ };
}
function spreadNames() {
  if (members.length === 0) return;
  // Rows are placed by measure already; the nudging below is for the loose gathering on wider screens.
  if (crewShape.tall) {
    gatherSpots = gatherSpotsOf(members.length, crewShape);
    return;
  }
  const width = window.innerWidth;
  const height = window.innerHeight;
  // A narrow phone asks for less air: with the full amount the names push each other in circles and never all fit.
  const air = narrow() ? 11 : NAME_AIR_PX;
  const edge = narrow() ? 8 : 14;
  const onScreen = (x, z, up = 0) => {
    const at = ndcOf(x, aim.crewY + up, z);
    return { x: ((at.x + 1) / 2) * width, y: ((1 - at.y) / 2) * height };
  };
  const hallZ = hallBuilding.userData.front * look.hall + 0.08;
  const hallAt = onScreen(hallX, hallZ);
  const hallWords = wordsOf(hallLabel);
  const hall = { x: hallAt.x, y: hallAt.y + hallWords.down, w: hallWords.w, h: hallWords.h };
  const besideHall = (HALL_BUILDING.width / 2) * look.hall + 0.4;
  const classroomAt = onScreen(classroomSpot.x, classroomNameSpot.position.z);
  const classroomWords = wordsOf(classroomLabel);
  const classroom = classroomSpot.pill
    ? { x: hall.x, y: pillYOf(hall.y), w: classroomWords.w, h: classroomWords.h }
    : { x: classroomAt.x, y: classroomAt.y + classroomWords.down, w: classroomWords.w, h: classroomWords.h };
  // A crowded screen has no more width to give, so a name can also step a little forward, out of the row it's in.
  const startZ = gatherSpots.map((spot) => spot.z);
  const FORWARD_MAX = 0.8;
  for (let pass = 0; pass < 80; pass += 1) {
    const boxes = members.map((piece, index) => {
      const spot = gatherSpots[index];
      const at = onScreen(spot.x, spot.z);
      // How many px one world unit sideways is at this depth.
      const perUnit = Math.max(1, onScreen(spot.x + 1, spot.z).x - at.x);
      const head = onScreen(spot.x, spot.z, STANDEE_HEIGHT * look.crew).y;
      const words = wordsOf(piece.label);
      // `y` is where the words start, `foot` where the body stands.
      const perDepth = Math.max(1, onScreen(spot.x, spot.z + 1).y - at.y);
      return { spot, index, x: at.x, y: at.y + words.down, foot: at.y, w: words.w, h: words.h, perUnit, perDepth, head, body: perUnit * 0.6 };
    });
    let crowded = false;
    const push = (box, px) => {
      box.spot.x += px / box.perUnit;
      const half = box.w / 2 + edge;
      const leftmost = onScreen(0, box.spot.z);
      const minX = (half - leftmost.x) / box.perUnit;
      const maxX = (width - half - leftmost.x) / box.perUnit;
      box.spot.x = THREE.MathUtils.clamp(box.spot.x, minX, maxX);
      if (box.spot.z < (HALL_BUILDING.depth / 2) * look.hall + 0.3 && Math.abs(box.spot.x - hallX) < besideHall) box.spot.x = hallX + Math.sign(box.spot.x - hallX || 1) * besideHall;
    };
    // The Hall's and the classroom's names keep clear of bodies: whoever stands in one steps aside.
    for (const fixed of [hall, classroom]) {
      for (const b of boxes) {
        if (fixed.y + fixed.h + air / 2 <= b.head || fixed.y >= b.foot + air / 2) continue;
        const short = (fixed.w + b.body) / 2 + air / 2 - Math.abs(fixed.x - b.x);
        if (short <= 1) continue;
        crowded = true;
        push(b, (b.x === fixed.x ? -1 : Math.sign(b.x - fixed.x)) * short * 0.6);
      }
    }
    // A name hanging into someone else's body, too: step the two apart sideways.
    for (const a of boxes) {
      for (const b of boxes) {
        if (a === b) continue;
        const apartY = a.y + a.h + air / 2 <= b.head || a.y >= b.foot + air / 2;
        if (apartY) continue;
        const short = (a.w + b.body) / 2 + air / 2 - Math.abs(a.x - b.x);
        if (short <= 1) continue;
        crowded = true;
        const away = a.x === b.x ? (a.x < width / 2 ? -1 : 1) : Math.sign(a.x - b.x);
        push(a, away * short * 0.3);
        push(b, -away * short * 0.3);
      }
    }
    for (let one = 0; one < boxes.length; one += 1) {
      const a = boxes[one];
      for (const b of [hall, classroom, ...boxes.slice(one + 1)]) {
        const apartY = a.y < b.y ? b.y - (a.y + a.h) : a.y - (b.y + b.h);
        if (apartY >= air) continue;
        const need = (a.w + b.w) / 2 + air;
        const dx = a.x - b.x;
        const short = need - Math.abs(dx);
        if (short <= 1) continue;
        crowded = true;
        const away = dx === 0 ? (a.x < width / 2 ? -1 : 1) : Math.sign(dx);
        if (b === hall) push(a, away * short * 0.6);
        else if (b === classroom) {
          // The classroom's name sits at the back by the Hall, so whoever's name crowds it can also step forward,
          // further than between crew: at a screen edge, stepping forward is the only way out.
          push(a, away * short * 0.3);
          a.spot.z = Math.min(startZ[a.index] + 2 * FORWARD_MAX, a.spot.z + Math.min((air - apartY) * 0.5, short * 0.5) / a.perDepth);
        }
        else {
          push(a, away * short * 0.3);
          push(b, -away * short * 0.3);
          const lower = a.y > b.y ? a : b;
          const step = Math.min((air - apartY) * 0.3, short * 0.3) / lower.perDepth;
          lower.spot.z = Math.min(startZ[lower.index] + FORWARD_MAX, lower.spot.z + step);
        }
      }
    }
    if (!crowded) break;
  }
}

// Nothing shows until the Hall and the crew are in: a cold load on a phone takes a while, and names floating
// over an empty stage looks broken. A calm line holds the space meanwhile.
document.body.classList.add("loading");
let loadingItems = 0;
let hallSettled = false;
const startedAt = performance.now();
THREE.DefaultLoadingManager.onStart = (url, loaded, total) => {
  loadingItems = total - loaded;
};
THREE.DefaultLoadingManager.onProgress = (url, loaded, total) => {
  loadingItems = total - loaded;
};
THREE.DefaultLoadingManager.onLoad = () => {
  loadingItems = 0;
};
/** Past this the stage shows whatever has come in, rather than wait forever on a slow file. */
const LOADING_LIMIT_MS = 90_000;
function revealWhenIn() {
  if (!document.body.classList.contains("loading")) return;
  const allIn = hallSettled && members.length > 0 && loadingItems === 0;
  if (allIn || performance.now() - startedAt > LOADING_LIMIT_MS) document.body.classList.remove("loading");
}

async function startCrew() {
  // A member with a made 3D body stands as that; everyone else as their sprite, also when the hub can't say.
  const bodies = await get("crew-bodies").catch(() => null);
  layOutCrew(crewListOf(bodies, CREW));
  // Once the Hall's model is made, the hub names it alongside the bodies; until then the clay stand-in stays.
  // The made classroom waits for the made Hall: it's drawn at a share of the Hall's scale. Without one it keeps its stand-in.
  const loadClassroom = () => {
    if (typeof bodies?.classroom !== "string" || hallBuilding.userData.stand.userData.made !== true) return;
    loader.load(
      bodies.classroom,
      (gltf) => {
        standClassroom(gltf.scene, hallBuilding.userData.stand.scale.x * CLASSROOM_OF_HALL);
        air.relight();
        frameCamera();
      },
      undefined,
      () => {},
    );
  };
  if (typeof bodies?.hall === "string") {
    loader.load(
      bodies.hall,
      (gltf) => {
        swapInHall(hallBuilding, gltf.scene);
        hallBuilding.userData.stand.userData.made = true;
        air.relight();
        placeHallName();
        hallSettled = true;
        loadClassroom();
      },
      undefined,
      () => {
        hallSettled = true;
      },
    );
  } else hallSettled = true;
  // A post link needs Mars, who often comes in after the ring: without this it waits for the next ring read.
  if (askedPost !== null && lastOrder !== "") openAsked();
  refreshCrew();
}

const POSTS_POLL_MS = 60_000;
let postsReadAt = 0;
/** Now and then is plenty: a new post also buzzes the phone. */
function readPostsNowAndThen() {
  if (Date.now() - postsReadAt < POSTS_POLL_MS) return;
  postsReadAt = Date.now();
  // Unreachable: Mars keeps the dot she had.
  readPosts().catch(() => {});
}

async function refreshCrew() {
  readPostsNowAndThen();
  try {
    const people = await readCrew(CREW);
    for (const piece of members) {
      const person = people.get(piece.agent);
      const hasPosts = piece.agent === "mars" && waitingPosts().length > 0;
      piece.waiting = person?.presence === "needs" || hasPosts;
      piece.label.classList.toggle("waiting", piece.waiting);
      piece.busy = { thinking: thinkingNow(piece.agent), working: (person?.jobs?.length ?? 0) > 0 };
      // On a job right now: one word under their name says what kind of work.
      const doing = (person?.jobs?.length ?? 0) > 0 ? doingOf(piece.agent) : hasPosts ? "post to check" : "";
      if ((piece.label.dataset.sub ?? "") !== doing) {
        if (doing === "") delete piece.label.dataset.sub;
        else piece.label.dataset.sub = doing;
        piece.nameSize.w = 0;
      }
    }
    if ((focused?.kind === "member" || focused?.kind === "hall") && focusTarget === 1) redraw(focusBody, afterSend);
  } catch {
    // Offline: the crew keeps standing as last seen.
  }
}

// While someone's Jobs tab is up, read again now and then, so a pick that runs or a lead that lands shows up on its own.
const JOBS_POLL_MS = 20_000;
setInterval(() => {
  if (document.visibilityState === "visible" && jobsOpen()) refreshCrew();
}, JOBS_POLL_MS);

const THINKING_POLL_MS = 4000;
const THINKING_POLLS_MAX = 45;
let thinkingPoll = 0;

/** After a message goes out, read again a little later, then keep reading while the reply is still being thought up. */
function afterSend() {
  setTimeout(refreshCrew, 1500);
  clearInterval(thinkingPoll);
  let polls = 0;
  thinkingPoll = setInterval(() => {
    polls += 1;
    if (polls > THINKING_POLLS_MAX || document.querySelector("#focus .line.thinking") === null) {
      clearInterval(thinkingPoll);
      return;
    }
    refreshCrew();
  }, THINKING_POLL_MS);
}

function showWaiting(entries) {
  for (const piece of pieces) {
    const entry = entries.find((each) => each.project === piece.project);
    piece.waiting = entry?.waiting === true;
    piece.activity = entry?.activity ?? null;
    piece.label.classList.toggle("waiting", piece.waiting);
  }
}

// ?open=<project> opens that project's room once the ring is in, so a link (or the simulator) can go straight there.
let askedOpen = new URLSearchParams(location.search).get("open");
// ?post=<project>/<id> opens that post under Mars; an empty one opens her list.
let askedPost = new URLSearchParams(location.search).get("post");
function openAsked() {
  if (askedPost !== null) {
    const mars = members.find((each) => each.agent === "mars");
    if (mars === undefined) return;
    openPostNext(askedPost);
    askedPost = null;
    focusOn(mars, { tab: "Posts" });
    return;
  }
  if (askedOpen === "classroom") {
    askedOpen = null;
    focusOn(CLASSROOM);
    return;
  }
  const piece = pieces.find((each) => each.project === askedOpen);
  if (piece === undefined) return;
  askedOpen = null;
  focusOn(piece);
}

function signedOutWords() {
  const fix = make("span", "signed-out-fix", `${signedOut.fix} `);
  fix.append(make("code", "", signedOut.command));
  return [make("span", "", signedOut.words), " ", fix];
}
function showSignedOut(notice) {
  if (JSON.stringify(notice) === JSON.stringify(signedOut)) return;
  signedOut = notice;
  document.body.classList.toggle("signed-out-now", notice !== null);
  signedOutLine.hidden = notice === null;
  signedOutLine.replaceChildren(...(notice === null ? [] : [make("span", "need-dot"), ...signedOutWords()]));
  frameCamera();
}

let lastOrder = "";
async function refresh() {
  try {
    const answer = await get("ring");
    const order = JSON.stringify(answer.ring.map((entry) => [entry.project, entry.object, entry.purpose]));
    if (order !== lastOrder) {
      lastOrder = order;
      layOut(answer.ring);
    }
    showWaiting(answer.ring);
    showSignedOut(answer.signedOut ?? null);
    renderSheet(answer);
    openAsked();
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
let swayTime = 0;

function placeCamera() {
  // A crowded ring on a tall screen is seen from higher up, so its back rows don't pile onto each other.
  // A stubbier phone screen (split view, a small iPhone with its bars up) is seen from higher still, so the
  // crew's two lines don't squash into each other's names.
  const stubby = THREE.MathUtils.clamp((camera.aspect - 0.56) * 2.5, 0, 0.3);
  const rise = camera.aspect < 0.8 ? LOOK_DOWN_TALL + stubby + 0.015 * Math.max(0, pieces.length - 4) : camera.aspect > 1.9 ? LOOK_DOWN_WIDE : LOOK_DOWN;
  // The rows are spaced by how the crew's floor is seen, so there the camera keeps one angle onto that floor
  // however far the fit lifts it above the projects; measured from the middle, lifting it would flatten the view
  // and the rows would need ever more depth.
  const height = crewShape.tall && pieces.length <= 3 ? aim.crewY + aim.distance * LOOK_DOWN_ROWS : aim.middle + aim.distance * rise;
  camera.position.set(drift.x, height + drift.y, aim.distance);
  camera.lookAt(0, aim.middle, 0);
  // Near and far hug the stage: iPhone Safari's depth buffer is coarse, and with near at 0.1 the Hall's window
  // panes and trim, a hair off their walls, fought them and flickered every frame. Nothing ever comes closer
  // than the front spot, about half the camera's distance away, so a quarter of it is safe.
  const reach = camera.position.length();
  camera.near = Math.max(0.5, reach * 0.25);
  camera.far = reach + 30;
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
}

const sideSeat = new THREE.Vector3();
function frameCamera() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  // Sized in px, not by CSS: iOS Safari stretches a fixed 100%-tall canvas under its floating toolbar, past
  // window.innerHeight, which every name is placed by, so the 3D slid down out from under its names.
  renderer.setSize(width, height, true);
  camera.aspect = width / height;
  const tall = camera.aspect < 0.8;
  const wide = camera.aspect > 1.9;
  // Three on a phone stand nearly in a row, bowed a touch toward Keani, rather than one dangling out front.
  const fewTall = tall && pieces.length <= 3;
  const widestName = Math.max(0, ...pieces.map((piece) => piece.label.offsetWidth));
  // The room the rings may use, leaving the header on top and the hint below (in -1 to 1 screen units).
  // The stage uses all the height between the buttons and the hint (a phone browser's own bars already take plenty).
  // A short screen keeps just clear of the buttons and the hint; every pixel of height counts there.
  const cramped = height < 500;
  const inset = safeInsets();
  const topClear = (cramped ? 68 : TOP_CLEAR_PX) + inset.top;
  const bottomClear = (cramped ? 52 : BOTTOM_CLEAR_PX) + inset.bottom;
  const roof = 1 - (2 * topClear) / height;
  const ground = -1 + (2 * (bottomClear + PROJECT_NAME_PX)) / height;
  const side = 1 - (2 * 14) / width;
  const between = (2 * 36) / height;
  Object.assign(crewShape, tall ? GATHER_TALL : wide ? GATHER_WIDE : GATHER);
  // Upright with a few projects, the crew lines up in rows (see gatherSpotsOf); a big ring keeps the loose gathering.
  crewShape.tall = fewTall;
  crewShape.rows = null;
  look.crew = fewTall ? CREW_SIZE_TALL : CREW_SIZE;
  look.hall = fewTall ? HALL_SIZE_TALL : 1;
  placeClassroom();
  // A crowded project ring on a phone borrows some of the crew's depth.
  if (tall) crewShape.z -= 0.04 * Math.min(4, Math.max(0, pieces.length - 4));
  // A narrow screen has no width to spare, so a bigger ring grows deeper instead of wider.
  projectShape.x = tall ? (pieces.length <= 3 ? Math.min(radius * 1.7, 3.1) : Math.min(radius * 1.25, 2.3)) : radius * (wide ? 3.8 : 1.9);
  projectShape.z = fewTall ? radius * 0.3 : tall ? radius * 1.1 + Math.max(0, radius - 2) * 3.4 : radius * (wide ? (sidewaysRing()?.z ?? 0.9) : 1.15);
  if (pieces.length > 4) {
    const ring = crowdedRing();
    projectShape.x = radius * ring.x;
    projectShape.z = radius * ring.z;
    // The deep ring pushes the camera back on a phone; the crew and the Hall are drawn bigger to make up for it.
    if (tall && width < 600) {
      const bigger = pieces.length > 7 || width < 390 ? PACKED_CREW_SCALE : CROWDED_CREW_SCALE;
      look.crew *= bigger;
      look.hall *= bigger;
    }
  }
  aim.crewY = tall ? CREW_Y_TALL : wide ? CREW_Y_WIDE : CREW_Y;
  aim.middle = (aim.crewY + -1) / 2;
  aim.distance = 10;
  // The rows' fit measures every name exactly, so it can come closer to the hint than the looser fit below.
  if (fewTall) fitRows(topClear, height - (cramped ? 44 : ROWS_BOTTOM_CLEAR_PX) - inset.bottom);
  // Fit by looking: the Hall's roof, the side crew's heads, the front project's name and every side must land on screen.
  // The Hall's floor also climbs until the front crew's names clear the back projects by a name and some air.
  placeClassroom();
  for (let pass = 0; pass < 16 && !fewTall; pass += 1) {
    placeCamera();
    placeClassroom();
    const spots = gatherSpotsOf(CREW.length, crewShape, crewShape.wide);
    const frontZ = Math.max(...spots.map((spot) => spot.z));
    const outer = spots.reduce((widest, spot) => (Math.abs(spot.x) > Math.abs(widest.x) ? spot : widest), spots[0]);
    const backZ = Math.min(...spots.map((spot) => spot.z));
    const crewFront = ndcOf(0, aim.crewY, frontZ).y;
    const projectsBack = ndcOf(0, PROJECT_TOP_Y, -projectShape.z).y;
    const short = between - (crewFront - projectsBack);
    const head = Math.max(ndcOf(0, aim.crewY + HALL_BUILDING.height * look.hall + 0.05, (-HALL_BUILDING.depth / 4) * look.hall).y, ndcOf(0, aim.crewY + STANDEE_HEIGHT * look.crew + 0.1, backZ).y, classroomReachOf().y);
    // The front project's name hangs under its base; leave it about a line of text and its purpose.
    const feet = ndcOf(0, PROJECT_FLOOR_Y, Math.max(projectShape.z, 0.6) + PLINTH.radius).y - (2 * PROJECT_NAME_GAP_PX) / height;
    // The side projects' names are wider than the things themselves; half of the widest must fit too.
    const classroomBox = classroomReachOf();
    const classroomReach = classroomSpot.pill
      ? (2 * (wordsOf(classroomLabel).w / 2 + 6)) / width
      : Math.max(classroomBox.x, Math.abs(ndcOf(classroomSpot.x, aim.crewY, classroomNameSpot.position.z).x) + (2 * (wordsOf(classroomLabel).w / 2 + 6)) / width);
    const reachX = Math.max(ndcOf(Math.abs(outer.x) + ARMS_HALF, aim.crewY + 0.5, outer.z).x, ndcOf(projectShape.x, 0, 0).x + (2 * (widestName / 2 + 6)) / width, classroomReach);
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
  // The front project stands lower than the two beside it, so its top must clear their names, not tuck under
  // them. Settled with the camera held, so it only slides the front one down into the room under it.
  // Measured by the names' real words here, not the fit's roomy allowance, so it can use the slack that leaves.
  const projectWords = pieces.length === 3 ? Math.max(...pieces.map((piece) => wordsOf(piece.label).h)) : 0;
  const realGround = -1 + (2 * bottomClear) / height;
  for (let nudge = 0; nudge < 30 && pieces.length === 3 && !fewTall; nudge += 1) {
    onOval(sideSeat, 1, pieces.length, 0, projectShape, projectSpread());
    const sideNamesFoot = ndcOf(sideSeat.x, PROJECT_FLOOR_Y, sideSeat.z + PLINTH.radius).y - (2 * (PROJECT_NAME_GAP_PX + projectWords)) / height;
    const frontTop = ndcOf(0, PROJECT_TOP_Y, projectShape.z).y;
    const frontNameFoot = ndcOf(0, PROJECT_FLOOR_Y, projectShape.z + PLINTH.radius).y - (2 * (PROJECT_NAME_GAP_PX + projectWords)) / height;
    if (frontNameFoot <= realGround) {
      // One step too far: its name would touch the hint.
      if (nudge > 0) projectShape.z -= 0.05;
      break;
    }
    if (frontTop <= sideNamesFoot - (2 * 10) / height) break;
    projectShape.z += 0.05;
  }
  placeClassroom();
  air.crewFloor.position.y = aim.crewY;
  air.crewFloor.scale.set((crewShape.x + 1.9) * 2, (crewShape.z + 1.9) * 2, 1);
  air.floor.scale.set((Math.max(projectShape.x, 0.9) + 2) * 2, (Math.max(projectShape.z, 0.9) + 2) * 2, 1);
  air.spill.position.set(hallX, aim.crewY + 0.75 * look.hall, hallBuilding.userData.front * look.hall + 0.5);
  air.fill(Math.max(crewShape.x, projectShape.x) + 1, PROJECT_FLOOR_Y, aim.crewY + 3, Math.max(crewShape.z, projectShape.z) + 1);
  placeCamera();
  village.position.y = aim.crewY;
  gatherSpots = gatherSpotsOf(members.length, crewShape, crewShape.wide);
  spreadNames();
  // Fog only past the back of the projects, so the safe and the clapperboard keep their colour.
  // Measured from where the camera really is: a steeper look puts it further from the projects than aim.distance.
  const reach = camera.position.length();
  scene.fog.near = reach * 1.05;
  scene.fog.far = reach + crewShape.z * 2 + 7;
}

/** Air (px) between the front row's names and the tops of the projects under them. */
const ROWS_TO_PROJECTS_PX = 20;
const rowSeat = new THREE.Vector3();
/**
 * The rows layout's own fit. Names are a fixed size in px while everything else shrinks as the camera backs off,
 * so for any one distance the layout can be built outright: rows measured, the crew lifted until the front row's
 * names clear the projects, the picture centred. Then the nearest distance where it all fits between the top
 * buttons and the hint is found by halving, which always settles (further away only ever takes less room).
 */
function fitRows(topPx, bottomPx) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const pxOf = (x, y, z) => {
    const at = ndcOf(x, y, z);
    return { x: ((at.x + 1) / 2) * width, y: ((1 - at.y) / 2) * height };
  };
  const projectWords = pieces.map((piece) => wordsOf(piece.label));
  const widestProject = Math.max(0, ...projectWords.map((words) => words.w));
  const crewNames = crewWords();
  const nameDown = Math.max(...crewNames.map((one) => one.down));
  const nameTall = Math.max(...crewNames.map((one) => one.h)) + SUB_LINE_PX;
  const widestName = Math.max(...crewNames.map((one) => one.w));
  const inBack = Math.ceil(crewNames.length / 2);
  // A narrow phone can't spare room for the widest name at every end, so there it's who really stands at the ends.
  const endsOf = (row) => (narrow() && row.length > 0 ? Math.max(row[0].w, row.at(-1).w) : widestName);
  const rowEnds = [endsOf(crewNames.slice(0, inBack)), endsOf(crewNames.slice(inBack))];
  const seats = () =>
    pieces.map((_, seat) => {
      onOval(rowSeat, seat, pieces.length, 0, projectShape, projectSpread());
      return { x: rowSeat.x, z: rowSeat.z };
    });
  const baseProjectX = projectShape.x;
  const build = (distance) => {
    aim.distance = distance;
    projectShape.x = baseProjectX;
    aim.crewY = CREW_Y_TALL;
    aim.middle = CREW_Y_TALL / 2;
    let box = null;
    for (let settle = 0; settle < 3; settle += 1) {
      placeCamera();
      const rows = measureRows(true);
      crewShape.rows = rows.rows;
      crewShape.x = rows.x;
      projectShape.x = rows.projectX;
      projectShape.z = rows.projectZ;
      const [back, front] = crewShape.rows;
      const at = seats();
      // Lift in big steps until the names clear, then step back and creep up in small ones, so the gap is the air and no more.
      const clear = () => {
        placeCamera();
        const namesFoot = pxOf(0, aim.crewY, front).y + nameDown + nameTall;
        const projectsTop = Math.min(...at.map((seat) => pxOf(seat.x, PROJECT_TOP_Y, seat.z).y));
        return namesFoot + ROWS_TO_PROJECTS_PX <= projectsTop;
      };
      for (const step of [0.04, 0.004]) {
        let lifts = 0;
        while (lifts < 300 && !clear()) {
          aim.crewY += step * distance;
          lifts += 1;
        }
        if (step === 0.04 && lifts > 0) aim.crewY -= step * distance;
      }
      const classroomBox = classroomReachOf();
      const top = Math.min(pxOf(0, aim.crewY + HALL_BUILDING.height * look.hall + 0.05, (-HALL_BUILDING.depth / 4) * look.hall).y, pxOf(0, aim.crewY + STANDEE_HEIGHT * look.crew + 0.1, back).y, ((1 - classroomBox.y) / 2) * height);
      // No projects yet (locked, or not paired): the crew's names are the bottom, not Math.max() of nothing (-Infinity).
      const bottom = at.length === 0 ? pxOf(0, aim.crewY, front).y + nameDown + nameTall : Math.max(...at.map((seat, index) => pxOf(seat.x, PROJECT_FLOOR_Y, seat.z + PLINTH.radius).y + PROJECT_NAME_GAP_PX + (projectWords[index]?.down ?? 0) + (projectWords[index]?.h ?? 30)));
      const crewEdge = Math.max(...[back, front].map((z, row) => Math.max(pxOf(crewShape.x, aim.crewY, z).x + rowEnds[row] / 2, pxOf(crewShape.x + ARMS_HALF * look.crew, aim.crewY, z).x) - width / 2));
      const projectEdge = Math.max(...at.map((seat) => Math.abs(pxOf(seat.x, PROJECT_FLOOR_Y, seat.z).x - width / 2))) + widestProject / 2;
      const classroomEdge = Math.max((classroomBox.x * width) / 2, Math.abs(pxOf(classroomSpot.x, aim.crewY, classroomNameSpot.position.z).x - width / 2) + wordsOf(classroomLabel).w / 2);
      box = { top, bottom, half: Math.max(crewEdge, projectEdge, classroomEdge) };
      // Centre the picture in the room it has: tilt the aim by the px it's off, at this distance's px per unit.
      const off = (top + bottom) / 2 - (topPx + bottomPx) / 2;
      const perUnit = Math.max(1, pxOf(0, aim.middle, 0).y - pxOf(0, aim.middle + 1, 0).y);
      aim.middle -= off / perUnit;
    }
    placeCamera();
    return box.bottom - box.top <= bottomPx - topPx && box.half <= width / 2 - rowAir().edge;
  };
  let near = 4;
  let far = 400;
  for (let halve = 0; halve < 22; halve += 1) {
    const middle = (near + far) / 2;
    if (build(middle)) far = middle;
    else near = middle;
  }
  build(far);
}

/** A swipe turns only what it starts on, with inertia: the project ring, the Hall or the classroom. A crew member turns nothing. */
// The projects rest on their seats, where the layout is fitted, so nothing stacks up; a swipe turns them a seat at a time.
const projectTurn = { spin: 0, speed: 0, auto: 0, seats: true };
// The Hall turns on its own spot and, left alone a while, swings back to face Keani with its door open. The crew stay put.
const hallTurn = { spin: 0, speed: 0, auto: 0, touchedAt: -Infinity };
const classroomTurn = { spin: 0, speed: 0, auto: 0, touchedAt: -Infinity };
const HALL_SETTLE_S = 2.5;
let dragging = null;

let press = null;
/** The fingers messing with the object up close: they never open, close or start anything. */
const playing = new Set();

const between = new THREE.Vector3();
/** A swipe on empty floor above the line between the two rings turns the Hall; below it, the projects. */
function turnUnder(x, y) {
  const hit = pieceAt(x, y);
  if (hit?.kind === "member") return null;
  if (hit?.kind === "hall") return hallTurn;
  if (hit?.kind === "classroom") return classroomTurn;
  if (hit?.kind === "project") return projectTurn;
  // The line between the two: halfway down from the front crew's feet to the back projects' tops.
  const frontZ = Math.max(...gatherSpots.map((spot) => spot.z), 0);
  between.set(0, aim.crewY, frontZ).project(camera);
  const crewFeet = between.y;
  between.set(0, PROJECT_TOP_Y, -projectShape.z).project(camera);
  const line = (crewFeet + between.y) / 2;
  return y < (-line * window.innerHeight) / 2 + window.innerHeight / 2 ? hallTurn : projectTurn;
}

canvas.addEventListener("pointerdown", (event) => {
  press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() };
  canvas.setPointerCapture(event.pointerId);
  if (focusTarget === 1) {
    if (focused?.kind === "project" && play.down(event, focused)) playing.add(event.pointerId);
    return;
  }
  const turn = turnUnder(event.clientX, event.clientY);
  dragging = { x: event.clientX, at: performance.now(), turn };
  if (turn !== null) turn.speed = 0;
  hint.classList.add("gone");
});
// A swipe that starts on a name still turns what the name belongs to; the name only opens on a real tap.
let swipedFromName = null;
function turnOfName(label) {
  if (label.classList.contains("label")) return projectTurn;
  if (label === hallLabel) return hallTurn;
  if (label === classroomLabel) return classroomTurn;
  return null;
}
labels.addEventListener("pointerdown", (event) => {
  const label = event.target.closest?.(".label, .tag");
  if (label === null || label === undefined || focusTarget === 1) return;
  dragging = { x: event.clientX, at: performance.now(), turn: turnOfName(label) };
  if (dragging.turn !== null) dragging.turn.speed = 0;
  swipedFromName = { x: event.clientX, y: event.clientY, moved: false };
});
window.addEventListener("pointermove", (event) => {
  if (swipedFromName === null || dragging === null) return;
  if (Math.hypot(event.clientX - swipedFromName.x, event.clientY - swipedFromName.y) > TAP_SLOP_PX) swipedFromName.moved = true;
  turnBy(event);
});
window.addEventListener("pointerup", () => {
  if (swipedFromName === null) return;
  dragging = null;
  // Swallow the click the browser sends after a swipe, so the swipe doesn't open the name it began on.
  const swallow = (click) => click.stopPropagation();
  if (swipedFromName.moved) labels.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => {
    labels.removeEventListener("click", swallow, { capture: true });
    swipedFromName = null;
  });
});

function turnBy(event) {
  if (dragging.turn === null) return;
  const now = performance.now();
  const turned = ((event.clientX - dragging.x) / window.innerWidth) * Math.PI;
  dragging.turn.spin += turned;
  dragging.turn.speed = turned / Math.max((now - dragging.at) / 1000, 0.008);
  dragging.x = event.clientX;
  dragging.at = now;
}

canvas.addEventListener("pointermove", (event) => {
  if (playing.has(event.pointerId)) {
    play.move(event);
    return;
  }
  if (dragging === null || swipedFromName !== null) return;
  turnBy(event);
});
canvas.addEventListener("pointerup", (event) => {
  dragging = null;
  const pressed = press?.id === event.pointerId ? press : null;
  if (pressed !== null) press = null;
  if (playing.delete(event.pointerId)) {
    play.up(event);
    return;
  }
  if (pressed === null || performance.now() - pressed.at > TAP_MS || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > TAP_SLOP_PX) return;
  const hit = pieceAt(event.clientX, event.clientY);
  if (hit !== null && hit !== focused) {
    focusOn(hit);
  } else if (hit === null && focused !== null) closeFocus();
});
canvas.addEventListener("pointercancel", (event) => {
  if (playing.delete(event.pointerId)) play.cancel(event);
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
  // A project's base counts as the project: a tap just above its name lands on the base's front edge.
  hitTargets = [...pieces.map((piece) => piece.group), ...pieces.map((piece) => piece.plinth), ...members.map((piece) => piece.face), hallBuilding, classroomBuilding];
  hits.length = 0;
  raycaster.intersectObjects(hitTargets, true, hits);
  for (const hit of hits) {
    if (hit.object.userData.standee === true && !onBody(hit)) continue;
    if (hallBuilding.getObjectById(hit.object.id) !== undefined) return HALL;
    if (classroomBuilding.getObjectById(hit.object.id) !== undefined) {
      if (classroomSpot.pill) continue;
      return CLASSROOM;
    }
    const owner = [...pieces, ...members].find((piece) => piece.group.getObjectById(hit.object.id) !== undefined || piece.plinth?.getObjectById(hit.object.id) !== undefined);
    if (owner !== undefined) return owner;
  }
  // A near miss on a small project still counts: a thumb is bigger than a phone-sized box.
  let nearest = null;
  let nearestPx = PROJECT_TAP_SLOP_PX;
  for (const piece of pieces) {
    piece.group.getWorldPosition(tapSpot).project(camera);
    const away = Math.hypot(((tapSpot.x + 1) / 2) * window.innerWidth - x, ((1 - tapSpot.y) / 2) * window.innerHeight - y);
    if (away < nearestPx) {
      nearest = piece;
      nearestPx = away;
    }
  }
  return nearest;
}
/** How far (px) from a project's middle a tap that hits nothing still opens it. */
const PROJECT_TAP_SLOP_PX = 30;
const tapSpot = new THREE.Vector3();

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
    // Never fainter than 0.8: a name at the back still has to read. It hangs under the front of the project's base.
    placeLabel(piece.label, piece.plinth, depth, 0, undefined, PLINTH.radius, PROJECT_NAME_GAP_PX, 1);
    measureName(piece, placed.x, placed.y, placed.scale, depth, (0.8 + depth * 0.2) * fade);
  }
  partNames(pieces, stillness.matches);
  for (const piece of pieces) {
    piece.label.style.opacity = String(piece.nameWant * piece.nameRoom);
    piece.label.classList.toggle("quiet", piece.nameRoom < 0.2);
  }
  const gathered = focused === HALL ? focusAmount : 0;
  for (const piece of members) {
    piece.group.getWorldPosition(spot);
    // Nobody stands behind the Hall, so every name shows at full size; the nearer ones still settle first.
    const depth = THREE.MathUtils.clamp(0.5 + (spot.z - village.position.z) / (crewShape.z * 2.4), 0, 1);
    const dropped = hallStrip.stagger && members.indexOf(piece) % 2 === 1 ? STAGGER_PX * gathered : 0;
    placeLabel(piece.label, piece.group, depth, 0.02, undefined, 0, dropped, 1 - (hallStrip.stagger ? 0.12 * gathered : 0));
    measureMember(piece, camera, placed.x, placed.y, placed.scale, depth, Math.max(fade, gathered));
  }
  placeLabel(hallLabel, hallNameSpot, 1, 0, undefined, 0, 0, 1);
  // Settles right after the front row: it gives way to their names, and everyone further back gives way to it.
  measureName(hallName, placed.x, placed.y, placed.scale, 0.845, fade);
  if (classroomSpot.pill) {
    placed.y = pillYOf(placed.y);
    classroomLabel.style.transform = `translate(${placed.x}px, ${placed.y}px) translate(-50%, 0) scale(1)`;
  } else placeLabel(classroomLabel, classroomNameSpot, 1, 0, undefined, 0, 0, 1);
  // Like the Hall's name it always shows: a place whose name comes and goes as the crew gets busy looks broken.
  classroomName.alwaysShown = true;
  measureName(classroomName, placed.x, placed.y, placed.scale, 0.84, fade);
  settleNames(names, stillness.matches);
}

const corner = new THREE.Vector3();
const meshBox = new THREE.Box3();
/** The screen box, in CSS px, of everything drawn under `root`: shadows, glows and invisible tap boxes left out. */
function screenBoxOf(root) {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  root.updateWorldMatrix(true, true);
  root.traverseVisible((mesh) => {
    if (!mesh.isMesh || mesh.material?.visible === false || mesh.userData.shadow === true || mesh.material?.depthWrite === false) return;
    if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox();
    meshBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
    for (let index = 0; index < 8; index += 1) {
      corner.set(index & 1 ? meshBox.max.x : meshBox.min.x, index & 2 ? meshBox.max.y : meshBox.min.y, index & 4 ? meshBox.max.z : meshBox.min.z).project(camera);
      const x = ((corner.x + 1) * window.innerWidth) / 2;
      const y = ((1 - corner.y) * window.innerHeight) / 2;
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
    }
  });
  return box;
}

// Test hook: where every drawn thing stands on screen right now, so the e2e specs can check nothing collides.
window.__stage = {
  /** Pins the light to an hour of the day (null: back to the clock), so a picture can be taken of any time. */
  setHour: (hour) => air.setHour(hour),
  spin: (turned) => {
    projectTurn.spin = turned;
  },
  boxes: () => [
    ...pieces.map((piece) => ({ kind: "project", name: piece.label.textContent, ...screenBoxOf(piece.body), glowing: piece.halo.visible })),
    ...members.map((piece) => ({ kind: "member", name: piece.label.textContent, left: piece.bodyBox.left, top: piece.bodyBox.top, right: piece.bodyBox.right, bottom: piece.bodyBox.bottom, glowing: piece.glow.visible })),
    { kind: "hall", name: hallLabel.textContent, ...screenBoxOf(hallBuilding), glowing: false },
    ...(!classroomBuilding.visible ? [] : [{ kind: "classroom", name: classroomLabel.textContent, ...screenBoxOf(classroomBuilding), glowing: false }]),
  ],
  /** The crew members standing as a made 3D body rather than their sprite. */
  bodies: () => members.filter((piece) => piece.model !== null).map((piece) => piece.agent),
  /** What each light says right now, for whoever has one. */
  lights: () => Object.fromEntries([...members.map((piece) => [piece.agent, piece.light]), ...pieces.map((piece) => [piece.project, piece.light])].filter(([, light]) => light !== null).map(([name, light]) => [name, light.says()])),
};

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
/** A building turns on its own spot and, left alone a while, swings back to face Keani. */
function turnBuilding(turn, time, seconds, moving) {
  turnRing(turn, seconds, moving);
  if (dragging?.turn === turn) turn.touchedAt = time;
  else if (time - turn.touchedAt > HALL_SETTLE_S && Math.abs(turn.speed) < 0.2) {
    const home = Math.round(turn.spin / (Math.PI * 2)) * Math.PI * 2;
    turn.spin += (home - turn.spin) * (moving ? 1 - Math.pow(0.3, seconds) : 1);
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
  revealWhenIn();
  const seconds = clock.getDelta();
  const time = clock.elapsedTime;
  const moving = !stillness.matches;
  const risen = moving ? easeOut(Math.min(1, time / ENTRANCE_S)) : 1;
  // The sway's clock pauses mid-swipe rather than the sway dropping to zero: a jump in the camera there
  // shifted every figure on screen at once.
  if (dragging === null) swayTime += seconds;
  const sway = moving ? 1 - focusAmount : 0;
  drift.x = Math.sin(swayTime * 0.09) * 0.55 * sway;
  drift.y = Math.sin(swayTime * 0.061 + 1) * 0.22 * sway;
  if (moving) placeCamera();
  village.position.y = aim.crewY - 0.45 * (1 - risen);
  ring.position.y = -0.3 * (1 - risen);
  turnRing(projectTurn, seconds, moving);
  turnBuilding(hallTurn, time, seconds, moving);
  turnBuilding(classroomTurn, time, seconds, moving);
  hallBuilding.rotation.y = hallTurn.spin;
  classroomBuilding.rotation.y = classroomTurn.spin;
  if (focused === null) {
    // Resting, the projects rock a little either way on their seats, never far enough to meet.
    // Three nearly in a row would rock into each other, so they barely stir.
    const rock = (moving ? 1 - focusAmount : 0) * Math.sin(time * 0.23) * (crewShape.tall && pieces.length <= 3 ? 0.025 : 0.09);
    for (const piece of pieces) seatOf(piece, projectTurn.spin + rock);
    for (let index = 0; index < members.length; index += 1) homeOf(members[index], index, time, moving);
  }
  scene.updateMatrixWorld();
  if (!stillness.matches) focusAmount += (focusTarget - focusAmount) * (1 - Math.pow(0.0025, seconds));
  const eased = easeInOut(focusAmount);
  if (focused?.kind === "project") frontSpot(ring, focused.looksTall ?? PIECE_HEIGHT);
  if (focused?.kind === "member") frontSpot(village, STANDEE_HEIGHT);
  if (focused === HALL) hallSpots();
  if (focused === CLASSROOM) classroomFront();
  // With the crew up front, the projects sink out of the way; glass ignores opacity, so dimming alone leaves it showing.
  const sink = focused !== null && focused.kind !== "project" ? 1.4 * focusAmount : 0;
  for (const piece of pieces) {
    // In someone's hands it holds still; its own clock, so it picks the sway up where it left off.
    if (!play.holding(piece)) piece.sway += seconds;
    // Each piece faces the camera and sways a little, so none is ever seen edge-on.
    piece.body.rotation.y = Math.atan2(camera.position.x - piece.group.position.x, camera.position.z - piece.group.position.z) + (moving ? Math.sin(piece.sway * 0.35 + piece.bob) * 0.45 : 0);
    // A small float only: much more and the piece leaves its base.
    const bob = moving ? Math.sin(time * 0.8 + piece.bob) * 0.035 : 0;
    if (piece === focused) {
      piece.group.position.lerpVectors(piece.home, front.spot, eased);
      piece.group.position.y += bob;
      piece.group.scale.setScalar(1 + (front.scale - 1) * eased);
      fadeBody(piece, 1);
    } else {
      piece.group.position.copy(piece.home).multiplyScalar(1 + 0.3 * focusAmount);
      piece.group.position.y = piece.restY + bob - 0.25 * focusAmount - sink;
      piece.group.scale.setScalar(1 - 0.18 * focusAmount);
      fadeBody(piece, 1 - 0.75 * focusAmount);
    }
    if (piece.light !== null) {
      // Opened, it's seen; the light stays for as long as you're looking.
      if (piece !== focused) piece.seenDone = null;
      piece.light.set(projectLightOf(piece.activity, piece.seenDone === piece.activity?.doneAt ? null : seenAtOf(piece.project)));
      piece.light.frame(seconds, moving);
    }
    piece.halo.visible = piece.waiting;
    piece.halo.material.opacity = (0.7 + (moving ? 0.25 * Math.sin(time * 2.4) : 0)) * (piece === focused ? 1 : 1 - 0.85 * focusAmount);
    piece.halo.material.color.setHex(0xffb35c);
    // The shadow stays on the floor and softens as the piece rises; it goes when anything comes forward.
    piece.shadow.position.x = piece.group.position.x;
    piece.shadow.position.z = piece.group.position.z;
    piece.shadow.position.y = piece.plinth.position.y + PLINTH.height + 0.004;
    piece.shadow.scale.setScalar(piece.reach * 1.7 - bob * 1.5);
    piece.shadow.material.opacity = (0.85 - bob * 2) * (1 - focusAmount);
    // The base stays on the floor where the project rests, and fades with everything else when one comes forward.
    piece.plinth.position.set(piece.home.x * (1 + 0.3 * focusAmount), PROJECT_FLOOR_Y - 0.25 * focusAmount - sink, piece.home.z * (1 + 0.3 * focusAmount));
    piece.plinth.userData.stone.opacity = 1 - focusAmount;
    piece.plinth.userData.edge.opacity = 0.42 * (1 - focusAmount);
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
      piece.group.scale.setScalar(look.crew + (front.scale - look.crew) * eased);
      dim = 1;
    } else if (focused === HALL) {
      piece.group.position.lerpVectors(piece.home, gathering[index], eased);
      piece.group.scale.setScalar(look.crew + (gatheringScale - look.crew) * eased);
      dim = 1;
    } else {
      piece.group.position.copy(piece.home).multiplyScalar(1 + 0.25 * focusAmount);
      piece.group.position.y = -0.35 * focusAmount;
      piece.group.scale.setScalar(look.crew * (1 - 0.18 * focusAmount));
    }
    animateMember(piece, time, moving, 0, dim, sharp);
    if (piece.light !== null) {
      piece.light.set(piece.busy);
      piece.light.frame(seconds, time, moving, dim);
    }
  }
  // With anything up close the Hall steps back and sinks away, so the crew in front of it read clean.
  hallBuilding.scale.setScalar(look.hall * (1 - 0.6 * focusAmount));
  hallBuilding.position.y = -0.6 * focusAmount;
  hallBuilding.visible = focusAmount < 0.9;
  hallBuilding.userData.shadow.material.opacity = 1 - focusAmount;
  if (focused === CLASSROOM) {
    // Shown only as its tag, the building grows out of nothing; otherwise it comes forward from where it stands.
    const resting = classroomSpot.pill ? 0 : look.hall;
    classroomBuilding.position.lerpVectors(classroomHome, front.spot, eased);
    classroomBuilding.scale.setScalar(Math.max(resting + (front.scale - resting) * eased, 0.001));
    classroomBuilding.rotation.y += (moving ? Math.sin(time * 0.4) * 0.16 : 0) * eased;
    classroomBuilding.visible = true;
  } else {
    classroomBuilding.position.set(classroomSpot.x, -0.6 * focusAmount, classroomSpot.z);
    classroomBuilding.scale.setScalar(look.hall * (1 - 0.6 * focusAmount));
    classroomBuilding.visible = !classroomSpot.pill && focusAmount < 0.9;
  }
  placeLabels();
  drawWires(focused?.kind === "member" && focusTarget === 1 ? focused.bodyBox : null, focusBody, focusAmount);
  play.frame(seconds, time, moving);
  air.frame({ camera, time, seconds, moving, away: focusAmount, ring, village, settled: !document.body.classList.contains("loading") });
  renderer.render(scene, camera);
  if (focusTarget === 0 && focusAmount < 0.002) {
    focusAmount = 0;
    if (focused?.kind === "member") backToIdle(focused);
    if (focused === HALL) members.forEach(backToIdle);
    focused = null;
    document.body.classList.remove("letting-go");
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
liftOverKeyboard(focusPanel);
const focusName = document.getElementById("focus-name");
const focusRole = document.getElementById("focus-role");
const focusBody = document.getElementById("focus-body");
const topButtons = document.querySelector("header.top");
const TOP_BUTTONS_GAP_PX = 6;
let focused = null;
let focusTarget = 0;
let focusAmount = 0;
let panelTimer = 0;

/** The room between the top buttons and the panel, in screen pixels. The buttons sit lower on a phone with a notch. */
const room = { top: 64, height: 0 };
function roomAbove() {
  room.top = topButtons.getBoundingClientRect().bottom + TOP_BUTTONS_GAP_PX;
  const bottom = focusPanel.hidden ? window.innerHeight * 0.55 : focusPanel.offsetTop - 12;
  room.height = Math.max(bottom - room.top, 80);
}

const ahead = new THREE.Vector3();
const front = { spot: new THREE.Vector3(), scale: 1 };
/** Where the chosen piece sits: in the room above its panel, as big as that room allows, in `holder`'s own space. */
function frontSpot(holder, height) {
  roomAbove();
  const screenHeight = window.innerHeight;
  const reach = camera.position.length() * 0.55;
  const standing = holder === village;
  // A project's object is there to be played with, so it gets nearly all the room there is.
  const fills = (room.height * (standing ? 0.78 : 0.9)) / screenHeight;
  front.scale = THREE.MathUtils.clamp((fills * 2 * reach * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height, 0.8, standing ? 4 : 3.2);
  // Glass is centered on its middle; a standee stands on its feet, so its feet go at the bottom of the space it fills.
  const middle = room.top + room.height / 2 + (standing ? (room.height * 0.78) / 2 : 0);
  ahead.set(0, 1 - (2 * middle) / screenHeight, 0.5).unproject(camera).sub(camera.position).normalize();
  front.spot.copy(camera.position).addScaledVector(ahead, reach);
  holder.worldToLocal(front.spot);
}

const classroomHome = new THREE.Vector3();
/** The Classroom up front like a person, but it's wider than tall, so a narrow screen's width limits it too. */
function classroomFront() {
  classroomHome.set(classroomSpot.x, 0, classroomSpot.z);
  frontSpot(village, classroomLook.top);
  const reach = camera.position.length() * 0.55;
  const visibleWidth = 2 * reach * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
  front.scale = Math.min(front.scale * 0.92, (visibleWidth * 0.7) / (classroomLook.maxX - classroomLook.minX));
  // Its steps reach out towards the camera, so they'd dip behind the panel with the walls on the floor line.
  front.spot.y += classroomLook.top * front.scale * 0.09;
}

/** Where everyone stands when the hall gathers: a row facing Keani (two on a narrow screen), in the crew ring's space. */
const gathering = [];
let gatheringScale = 1;
function hallSpots() {
  // With the keyboard up the panel covers the crew: they hold their places instead of climbing into the top buttons.
  if (!focusPanel.classList.contains("typing")) roomAbove();
  const screenHeight = window.innerHeight;
  // A tall sheet leaves a phone only a thin strip above it: two rows of names would climb into the top buttons there.
  const perRow = camera.aspect < 1 && room.height >= 180 ? 5 : members.length;
  // Ten names in one row across a phone don't fit side by side: every other one drops a line.
  hallStrip.stagger = perRow > 5 && (window.innerWidth / perRow) < 70;
  const { spots, rows } = hallRowsOf(members.length, perRow);
  const reach = camera.position.length() * 0.6;
  const visibleHeight = 2 * reach * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const visibleWidth = visibleHeight * camera.aspect;
  // Below the front row's feet: their names, on two lines when they take turns.
  const namesPx = hallStrip.stagger ? 60 : perRow > 5 && camera.aspect < 1 ? 44 : 30;
  const tallestPx = (room.height - namesPx - (rows - 1) * 40) / (1 + (rows - 1) * 0.8);
  const byHeight = (Math.min(room.height * (rows === 1 ? 0.72 : 0.42), Math.max(tallestPx, 16)) / screenHeight) * visibleHeight;
  const byWidth = ((visibleWidth * 0.94) / perRow) * 1.15;
  gatheringScale = Math.min(byHeight, byWidth) / STANDEE_HEIGHT;
  const standPixels = (gatheringScale * STANDEE_HEIGHT * screenHeight) / visibleHeight;
  const span = 1 - 1 / perRow;
  while (gathering.length < members.length) gathering.push(new THREE.Vector3());
  spots.forEach((seat, index) => {
    // Feet clear their names below; a back row stands a full head above the front one, like a team photo on risers.
    const feet = room.top + room.height - namesPx - seat.row * (standPixels * 0.8 + 40);
    ahead.set(seat.x * span * 0.94, 1 - (2 * feet) / screenHeight, 0.5).unproject(camera).sub(camera.position).normalize();
    gathering[index].copy(camera.position).addScaledVector(ahead, reach + seat.row * 0.25);
    village.worldToLocal(gathering[index]);
  });
}

/** Reduced motion: the stage fades between its two looks instead of flying. */
function fadeStage() {
  focusAmount = focusTarget;
  canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: "ease-out" });
}

/** Opening a project is how its finished work gets seen. One that was already seen isn't lit up again. */
function seeDone(piece) {
  if (piece.light === null || !projectLightOf(piece.activity, seenAtOf(piece.project)).done) return;
  piece.seenDone = piece.activity.doneAt;
  markSeen(piece.project, piece.seenDone);
}

function focusOn(piece, { byKeyboard = false, tab } = {}) {
  if (focused?.kind === "member" && focused !== piece) backToIdle(focused);
  if (focused === HALL && piece !== HALL) members.forEach((each) => each !== piece && backToIdle(each));
  if (focused?.kind === "project" && focused !== piece) play.letGo(focused);
  focused = piece;
  focusTarget = 1;
  projectTurn.speed = 0;
  hallTurn.speed = 0;
  classroomTurn.speed = 0;
  dragging = null;
  if (stillness.matches) fadeStage();
  hint.classList.add("gone");
  document.body.classList.add("focusing");
  document.body.classList.remove("letting-go");
  focusPanel.dataset.kind = piece.kind;
  focusName.textContent = piece.kind === "project" ? piece.project.replace(/-/g, " ") : piece.kind === "hall" ? "Hall" : piece.kind === "classroom" ? "Classroom" : nameOf(piece.agent);
  focusRole.textContent = piece.kind === "member" ? roleWordsOf(piece.agent) : piece.kind === "hall" ? "The whole crew" : piece.kind === "classroom" ? "How the crew is learning" : "";
  focusBody.replaceChildren();
  closeRoom();
  closeClassroom();
  clearTimeout(panelTimer);
  focusPanel.hidden = false;
  void focusPanel.offsetHeight;
  focusPanel.classList.add("shown");
  if (byKeyboard) document.getElementById("focus-close").focus({ preventScroll: true });
  const time = clock.elapsedTime;
  if (piece.kind === "project") {
    seeDone(piece);
    focusBody.append(make("div", "room-status"), make("div", "room"));
    loadDetail(piece.project);
  } else if (piece.kind === "member") {
    faceForward(piece, time, stillness.matches);
    showMember(focusBody, piece.agent, afterSend, tab);
  } else if (piece.kind === "classroom") {
    openClassroom(focusBody);
  } else {
    members.forEach((each) => faceForward(each, time, stillness.matches));
    showHall(focusBody, afterSend);
  }
}

function closeFocus() {
  if (focused === null || focusTarget === 0) return;
  if (focused.kind === "project") play.letGo(focused);
  const label = focused.label;
  focusTarget = 0;
  forget();
  closeRoom();
  closeClassroom();
  leavePosts();
  if (stillness.matches) fadeStage();
  document.body.classList.remove("focusing");
  // Names come back to life the moment the close starts, not once the stage has finished easing back.
  document.body.classList.add("letting-go");
  focusPanel.classList.remove("shown");
  panelTimer = setTimeout(() => {
    focusPanel.hidden = true;
  }, 320);
  if (focusPanel.contains(document.activeElement)) label.focus({ preventScroll: true });
}

/** The ring was laid out again under the panel: drop the focus at once, nothing to ease back to. */
function letGoOfFocus() {
  for (const piece of pieces) fadeBody(piece, 1);
  if (focused?.kind === "project") play.letGo(focused);
  closeRoom();
  closeClassroom();
  focused = null;
  focusTarget = 0;
  focusAmount = 0;
  document.body.classList.remove("focusing", "letting-go");
  focusPanel.classList.remove("shown");
  focusPanel.hidden = true;
}

async function loadDetail(project) {
  try {
    const detail = await get(`ring/${at(project)}`);
    if (focused?.project === project && focusTarget === 1) renderDetail(detail);
  } catch {
    const status = focusBody.querySelector(".room-status");
    if (focused?.project === project && status?.childElementCount === 0) status.replaceChildren(make("p", "focus-calm", "Couldn't reach the hub."));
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

const DAY_MS = 86_400_000;

/** When a step was finished, in the phone's own time: today, yesterday, a weekday within the week, then the date. */
function dayWordsOf(iso) {
  const day = new Date(iso);
  if (Number.isNaN(day.getTime())) return "";
  const now = new Date();
  const midnightOf = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const daysAgo = Math.round((midnightOf(now) - midnightOf(day)) / DAY_MS);
  if (daysAgo <= 0) return "today";
  if (daysAgo === 1) return "yesterday";
  if (daysAgo < 7) return day.toLocaleDateString("en-US", { weekday: "long" });
  const sameYear = day.getFullYear() === now.getFullYear();
  return day.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

function planLine(label, step, tail) {
  const line = make("p", "plan-line");
  const words = make("span", "plan-words");
  if (step !== "") words.append(make("span", "plan-step", step));
  if (tail !== "") words.append(make("span", "plan-tail", tail));
  line.append(make("span", "plan-label", label), words);
  return line;
}

/** Now, Next and Last done, over the project's chat (step 178). They fold while its box is typed in (stage.css). */
function planLinesOf(plan) {
  const lines = make("div", "plan-lines-inner");
  if (plan.none) {
    lines.append(make("p", "plan-line plan-none", "No plan written for this one yet."));
  } else {
    const { now, next, lastDone } = plan;
    const stepWords = ({ step, name }) => `Step ${step}, ${name}`;
    const ended = (words) => (/[.!?]$/.test(words) ? words : `${words}.`);
    lines.append(planLine("Now", now.step === null ? "" : ended(stepWords(now)), now.words));
    if (next !== null) lines.append(planLine("Next", stepWords(next), ""));
    if (lastDone !== null) {
      const day = lastDone.at === null ? "" : dayWordsOf(lastDone.at);
      const line = planLine("Last done", stepWords(lastDone) + (day === "" ? "" : ","), day);
      line.classList.add("plan-last");
      lines.append(line);
    }
  }
  const fold = make("div", "plan-lines");
  fold.append(lines);
  return fold;
}

/** The project's status, compact over its room: the room below keeps its chat across the ring's polls. */
function renderDetail(detail) {
  const status = focusBody.querySelector(".room-status");
  const room = focusBody.querySelector(".room");
  if (status === null || room === null) return;
  // With a chat here, its requests are answered in the room, not sent off to the old hub.
  const needs = detail.talk === false ? detail.needs : detail.needs.filter((need) => need.kind !== "permission");
  const parts = [];
  if (detail.plan) parts.push(planLinesOf(detail.plan));
  // Ahead of the rest, so what needs Keani is never the part that has to be scrolled to.
  if (needs.length > 0 || signedOut !== null) {
    const list = make("ul", "need-list");
    if (signedOut !== null) {
      const item = make("li", "need");
      const words = make("span", "need-words");
      words.append(...signedOutWords());
      item.append(make("span", "need-dot"), words);
      list.append(item);
    }
    for (const need of needs) {
      const link = make("a", "need");
      link.href = need.open;
      link.append(make("span", "need-dot"), make("span", "need-words", need.words), make("span", "need-go", "›"));
      const item = make("li");
      item.append(link);
      list.append(item);
    }
    parts.push(part("Needs you", list));
  }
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
  if (needs.length === 0 && signedOut === null) parts.push(make("p", "focus-calm", "Nothing needs you."));
  let earnings = null;
  if (detail.earnings !== null) {
    const earned = make("p", "earned");
    earned.append(make("span", "earned-big", dollars.format(detail.earnings.sales)), make("span", "earned-what", ` in sales${detail.earnings.profit === null ? "" : " ·"}`));
    // The space stands on its own, so a narrow phone has somewhere to break the line.
    if (detail.earnings.profit !== null) earned.append(" ", make("span", "earned-what", `${dollars.format(detail.earnings.profit)} profit`));
    earnings = make("div", "room-earned");
    earnings.append(earned);
  }
  status.replaceChildren(...parts);
  // Under the status, not in it: the status scrolls on a small phone and cut this line off.
  focusBody.querySelector(".room-earned")?.remove();
  if (earnings !== null) status.after(earnings);
  if (!roomOpenFor(detail.project)) openRoom(room, detail.project, detail.talk !== false);
}

document.getElementById("focus-close").addEventListener("click", closeFocus);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeFocus();
});

// Swipe the panel down to put the project back.
let pull = null;
let pulled = false;
focusPanel.addEventListener("pointerdown", (event) => {
  if (event.target.closest(".focus-head") === null) return;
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

// The sheet: what's on the stage and what can join it.
const sheet = document.getElementById("sheet");
const onList = document.getElementById("on");
const offList = document.getElementById("off");
const note = document.getElementById("note");

/** Where a project's own 3D object is, until it has one. */
const OBJECT_WORDS = {
  "needs-pitch": "No 3D object yet, it needs an idea first",
  "waiting-for-key": "Its 3D object is waiting on the Meshy key",
  queued: "Its 3D object is next in line",
  making: "Its 3D object is being made",
  cleaning: "Its 3D object is being cleaned up",
  failed: "Its 3D object didn't get made",
};

function row(project, words, className, onPress, about) {
  const item = make("li");
  const name = make("span", "row-name", project.replace(/-/g, " "));
  if (about !== undefined) name.append(make("small", "", about));
  item.append(name);
  item.append(button(className, words, onPress, `${words} ${project}`));
  return item;
}

/** The project whose Remove was tapped and waits for a second yes. Polls redraw the list, so it's kept here. */
let leaving = null;

function askToRemove(project) {
  leaving = project;
  renderSheet(lastRing);
  onList.querySelector(".keep")?.focus();
}

function leavingRow(project) {
  const item = make("li", "leaving");
  const name = project.replace(/-/g, " ");
  const answers = make("span", "leaving-answers");
  answers.append(
    button("keep", "Keep", () => {
      leaving = null;
      renderSheet(lastRing);
    }, `Keep ${name} on the stage`),
    button("out", "Take off", () => {
      leaving = null;
      change("remove", project);
    }, `Take ${name} off the stage`),
  );
  item.append(make("span", "", `Take ${name} off the stage? Its files stay.`), answers);
  return item;
}

let lastRing = { ring: [], candidates: [] };

function renderSheet(answer) {
  lastRing = answer;
  onList.replaceChildren(
    ...(answer.ring.length === 0 ? [make("li", "none", "Nothing yet.")] : answer.ring.map(({ project, object, build }) => (project === leaving ? leavingRow(project) : row(project, "Remove", "out", () => askToRemove(project), object ? undefined : OBJECT_WORDS[build])))),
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
  if (leaving === null) return;
  leaving = null;
  renderSheet(lastRing);
});

whenUnpaired((locked, reason) => {
  document.getElementById("gate-words").textContent = locked ? "The hub is locked. Unlock it with Face ID." : (reason ?? "This phone isn't paired yet.");
  document.getElementById("gate-go").textContent = locked ? "Unlock" : "Pair this phone";
  document.getElementById("gate").hidden = false;
});

startFixChat({
  openNow: () => (focused !== null && focusTarget === 1 ? { kind: focused.kind, name: focused.project ?? focused.agent ?? "" } : null),
  open({ kind, name }) {
    // The first ring lays the stage out and lets go of whatever is up close, so nothing opens before it.
    if (lastOrder === "") return false;
    const piece = kind === "hall" ? HALL : kind === "classroom" ? CLASSROOM : [...pieces, ...members].find((each) => each.kind === kind && (each.project ?? each.agent) === name);
    if (piece === undefined) return false;
    focusOn(piece);
    return true;
  },
});
startUsageRing();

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
