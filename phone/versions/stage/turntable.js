// A test's two 3D answers on one turntable: turning either turns both, so they're always compared from the
// same side. One small renderer draws them all and copies each into its own canvas, since a phone allows
// only a few live 3D contexts and the stage already has one.

import * as THREE from "./three.js";
import { make } from "../home/api.js";

/** Where the hub's picture of the object was taken from, so the picture gives way to the same view. */
const START_TURN = -0.58;
const START_TILT = 0.4;
const TILT_LEAST = -0.25;
const TILT_MOST = 1.35;
const TURN_PER_PX = 0.011;
const TILT_PER_PX = 0.007;
const KEY_TURN = 0.26;
const IDLE_TURN_PER_MS = 0.00035;
const GLIDE_KEPT_PER_MS = 0.995;
const TAP_SLOP_PX = 7;
const FIELD_DEG = 28;
const ROOM_AROUND = 1.08;

/** Null where the browser has no 3D to give; the still pictures do then. */
export function openTurntable() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    return null;
  }
  const stillness = matchMedia("(prefers-reduced-motion: reduce)");
  const sharpness = Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(1);
  renderer.setScissorTest(true);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  // Lit like the stage, where these objects would end up.
  const scene = new THREE.Scene();
  const surroundings = new THREE.PMREMGenerator(renderer).fromScene(new THREE.RoomEnvironment(), 0.04).texture;
  scene.environment = surroundings;
  scene.environmentIntensity = 0.55;
  const key = new THREE.DirectionalLight(0xffe4c4, 2);
  key.position.set(-3.5, 6, 5);
  const rim = new THREE.DirectionalLight(0x9db6cf, 0.9);
  rim.position.set(-4, 3, -5);
  const side = new THREE.DirectionalLight(0xd8e2ea, 0.6);
  side.position.set(4, 3, 4);
  scene.add(key, rim, side, new THREE.HemisphereLight(0x8ea3b6, 0x1b1611, 0.5));
  const camera = new THREE.PerspectiveCamera(FIELD_DEG, 1, 0.01, 100);
  const loader = new THREE.GLTFLoader();

  const views = new Map();
  let turn = START_TURN;
  let tilt = START_TILT;
  let glide = 0;
  let idling = !stillness.matches;
  let frame = 0;
  let last = 0;
  let held = null;
  let closed = false;

  function wake() {
    if (frame === 0 && !closed) frame = requestAnimationFrame(tick);
  }

  function tick(at) {
    frame = 0;
    const passed = last === 0 ? 16 : Math.min(at - last, 50);
    last = at;
    if (idling) turn += IDLE_TURN_PER_MS * passed;
    if (held === null && glide !== 0) {
      turn += glide * passed;
      glide *= GLIDE_KEPT_PER_MS ** passed;
      if (Math.abs(glide) < 0.00005) glide = 0;
    }
    for (const view of views.values()) paint(view);
    if (idling || (held === null && glide !== 0)) wake();
    else last = 0;
  }

  function paint({ canvas, object, reach, height }) {
    if (object === null || !canvas.isConnected) return;
    const wide = Math.round(canvas.clientWidth * sharpness);
    const tall = Math.round(canvas.clientHeight * sharpness);
    if (wide === 0 || tall === 0) return;
    if (canvas.width !== wide || canvas.height !== tall) {
      canvas.width = wide;
      canvas.height = tall;
    }
    const room = renderer.domElement;
    if (room.width < wide || room.height < tall) renderer.setSize(Math.max(room.width, wide), Math.max(room.height, tall), false);
    renderer.setViewport(0, 0, wide, tall);
    renderer.setScissor(0, 0, wide, tall);
    camera.aspect = wide / tall;
    const upward = Math.tan((FIELD_DEG * Math.PI) / 360);
    camera.position.set(0, 0, Math.max(height / 2 / upward, reach / (upward * camera.aspect)) * ROOM_AROUND + reach);
    camera.updateProjectionMatrix();
    object.rotation.set(tilt, 0, 0);
    object.children[0].rotation.y = turn;
    scene.add(object);
    renderer.render(scene, camera);
    scene.remove(object);
    const brush = canvas.getContext("2d");
    brush.clearRect(0, 0, wide, tall);
    // The renderer draws from its bottom left corner.
    brush.drawImage(room, 0, room.height - tall, wide, tall, 0, 0, wide, tall);
  }

  function touched() {
    idling = false;
    glide = 0;
  }

  /** The object at `address`, ready to turn. Its still `picture` stands in until it has loaded, and stays if it can't. */
  function viewOf(address, picture, name, onTap) {
    const known = views.get(address);
    if (known !== undefined) return known.holder;
    const holder = make("button", "class-turn");
    holder.type = "button";
    holder.setAttribute("aria-label", `${name} in 3D. Arrow keys turn it, a tap makes it bigger.`);
    const canvas = make("canvas", "class-turn-object");
    if (picture !== null) {
      const still = make("img", "class-picture");
      still.src = picture;
      still.alt = "";
      still.draggable = false;
      holder.append(still);
    }
    holder.append(canvas);
    const view = { holder, canvas, object: null, reach: 1, height: 1 };
    views.set(address, view);
    const sizes = new ResizeObserver(wake);
    sizes.observe(canvas);
    view.stopWatching = () => sizes.disconnect();

    loader.load(
      address,
      ({ scene: model }) => {
        if (closed) return letGo(model);
        const box = new THREE.Box3().setFromObject(model, true);
        if (box.isEmpty()) return;
        const middle = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        model.position.sub(middle);
        const spun = new THREE.Group();
        spun.add(model);
        const reach = reachOf(model);
        view.object = new THREE.Group();
        view.object.add(spun);
        // Every object fills its frame the same, whatever size it was built at.
        const scale = 1 / Math.max(size.length(), 0.0001);
        view.object.scale.setScalar(scale);
        view.reach = reach * scale;
        view.height = size.y * scale;
        holder.classList.add("ready");
        wake();
      },
      undefined,
      () => holder.classList.add("only-picture"),
    );

    let moved = false;
    holder.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary) return;
      moved = false;
      touched();
      held = { id: event.pointerId, x: event.clientX, y: event.clientY, fromX: event.clientX, fromY: event.clientY, at: event.timeStamp };
    });
    holder.addEventListener("pointermove", (event) => {
      if (held === null || held.id !== event.pointerId) return;
      if (!moved) {
        if (Math.hypot(event.clientX - held.fromX, event.clientY - held.fromY) < TAP_SLOP_PX) return;
        moved = true;
        holder.setPointerCapture(event.pointerId);
      }
      const across = (event.clientX - held.x) * TURN_PER_PX;
      turn += across;
      tilt = Math.min(TILT_MOST, Math.max(TILT_LEAST, tilt + (event.clientY - held.y) * TILT_PER_PX));
      glide = across / Math.max(event.timeStamp - held.at, 8);
      held = { ...held, x: event.clientX, y: event.clientY, at: event.timeStamp };
      wake();
    });
    const release = (event) => {
      if (held === null || held.id !== event.pointerId) return;
      // A finger that stopped before lifting leaves the object where it is.
      if (stillness.matches || event.timeStamp - held.at > 80) glide = 0;
      held = null;
      wake();
    };
    holder.addEventListener("pointerup", release);
    holder.addEventListener("pointercancel", release);
    holder.addEventListener("click", (event) => {
      if (event.detail !== 0 && moved) return;
      onTap();
      wake();
    });
    holder.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: [-KEY_TURN, 0], ArrowRight: [KEY_TURN, 0], ArrowUp: [0, -KEY_TURN / 2], ArrowDown: [0, KEY_TURN / 2] }[event.key];
      if (step === undefined) return;
      event.preventDefault();
      touched();
      turn += step[0];
      tilt = Math.min(TILT_MOST, Math.max(TILT_LEAST, tilt + step[1]));
      wake();
    });
    if (idling) wake();
    return holder;
  }

  /** How far the object sticks out from the line it turns around; its box would count corners that aren't there. */
  function reachOf(model) {
    const point = new THREE.Vector3();
    let reach = 0;
    model.updateWorldMatrix(true, true);
    model.traverse((each) => {
      const points = each.isMesh ? each.geometry.attributes.position : null;
      for (let at = 0; at < (points?.count ?? 0); at++) {
        point.fromBufferAttribute(points, at).applyMatrix4(each.matrixWorld);
        reach = Math.max(reach, Math.hypot(point.x, point.z));
      }
    });
    return reach;
  }

  function letGo(model) {
    model.traverse((each) => {
      each.geometry?.dispose();
      for (const material of [each.material].flat().filter(Boolean)) {
        for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
        material.dispose();
      }
    });
  }

  function close() {
    closed = true;
    cancelAnimationFrame(frame);
    for (const view of views.values()) {
      view.stopWatching();
      if (view.object !== null) letGo(view.object);
    }
    views.clear();
    surroundings.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return { viewOf, close };
}
