// The crew ring's bodies: each member as a standee cut from their clay sprite sheet
// (or their 3D body, once one is made), with a contact shadow, a warm glow when they
// wait on Keani, and the hall's soft disc in the middle.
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
  if (piece.arrive === null) piece.arrive = sheetTexture(sheetOf("arrive", piece.agent), SHEETS.arrive.frames);
  piece.look.map = piece.arrive;
  piece.arrivedAt = still ? -Infinity : time;
}

export function backToIdle(piece) {
  if (piece.model !== null) return;
  piece.look.map = piece.idle;
  piece.arrivedAt = -1;
}

/** One frame of a member: the sheet frame, the float, the glow, the dim. `ringTurn` keeps them facing the camera. */
export function animateMember(piece, time, moving, ringTurn, dim) {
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

/** Whether a ray hit landed on a member's body, not the clear edge of their frame. */
export function onBody(hit) {
  if (hit.object.userData.standee !== true) return false;
  if (hit.uv === undefined || !hit.object.geometry.parameters?.width) return true;
  return hit.uv.x > BODY_SPAN[0] && hit.uv.x < BODY_SPAN[1] && hit.uv.y < 0.95;
}

/** The hall: a small glass disc glowing softly, floating over the ring's middle (the stage sets its height). */
export function hallDiscOf(glass) {
  const group = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.05, 48), glass);
  disc.position.y = 0.03;
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: softDisc("rgba(190,220,235,0.4)", "rgba(190,220,235,0)"), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  glow.position.y = 0.06;
  glow.raycast = () => {};
  group.add(glow, disc);
  group.userData.glow = glow;
  return group;
}
