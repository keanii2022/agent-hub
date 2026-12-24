// The fidget toys: a project's object, up close, is yours to pull, spin and poke. This hands each finger to the toy it
// landed on and keeps every toy's clock. A toy that has stopped moving is asleep and costs nothing.
// Nothing here talks to the hub, opens anything or closes anything.

import { armToy } from "./play-arm.js";
import { bodyOf } from "./play-body.js";
import { boxToy } from "./play-box.js";
import { clapperToy } from "./play-clapper.js";
import { pagerToy } from "./play-pager.js";
import { safeToy } from "./play-safe.js";
import { isFlick, sliceOf, slicesIn } from "./play-springs.js";
import { stampToy } from "./play-stamp.js";
import { tick } from "./play-tick.js";
import { ownOutline, viewOf } from "./play-view.js";
import { warehouseToy } from "./play-warehouse.js";
import * as THREE from "./three.js";

const TAP_PX = 8;
const TAP_MS = 500;
const MOST_FINGERS = 2;
const YAW_PER_PX = 0.011;
const PITCH_PER_PX = 0.006;
const FLICK_SPIN = 9;

/** The toy each project's object is, and the parts it can't do without. Anything else still turns, hops and squashes. */
const TOYS = {
  boxcutter: { make: boxToy, needs: [] },
  "money-crew": { make: safeToy, needs: ["door"] },
  "content-pipeline": { make: clapperToy, needs: ["stick"] },
  "approval-desk": { make: stampToy, needs: ["stamp", "paper"] },
  "big-bro-pager": { make: pagerToy, needs: ["screen"] },
  "demo-day": { make: armToy, needs: ["turret", "arm", "forearm", "hand"] },
  "year-2029": { make: warehouseToy, needs: ["shutter"] },
};

function partsOf(turn) {
  const parts = new Map();
  turn.traverse((node) => {
    if (node.name !== "" && !parts.has(node.name)) parts.set(node.name, node);
  });
  return parts;
}

/** An object that came without a turning group (the letter block) gets one of its own. */
function turnOf(holder) {
  if (holder.userData.turn !== undefined) return holder.userData.turn;
  const turn = new THREE.Group();
  turn.add(...holder.children);
  holder.add(turn);
  holder.userData.turn = turn;
  return turn;
}

function toyOf(piece, view) {
  const turn = turnOf(piece.body);
  const bounds = ownOutline(turn);
  const body = bodyOf(turn, bounds);
  const parts = partsOf(turn);
  // The glass letter block stands in for any project without a model, and glass doesn't stretch.
  const known = piece.body.userData.glow === undefined ? TOYS[piece.project] : undefined;
  const special = known !== undefined && known.needs.every((name) => parts.has(name)) ? known.make({ turn, bounds, body, parts, view }) : null;
  return { piece, holder: piece.body, turn, bounds, body, special, awake: false, fingers: 0 };
}

export function startPlay({ camera, canvas }) {
  const view = viewOf({ camera, canvas });
  const toys = new Map();
  /** The same toys as a plain list, so walking them every frame makes nothing. */
  let shelf = [];
  const fingers = new Map();
  /** Fingers past the second while a toy is held: they do nothing, but they're still not a tap on empty space. */
  const spare = new Set();

  function adopt(piece) {
    const before = toys.get(piece);
    if (before?.holder === piece.body) return before;
    if (before !== undefined) {
      drop(before);
      before.special?.dispose?.();
    }
    for (const [old, toy] of toys) {
      // A piece the stage has taken off the ring is gone for good.
      if (old.group === undefined || old.group.parent !== null) continue;
      toy.special?.dispose?.();
      toys.delete(old);
    }
    const toy = toyOf(piece, view);
    toys.set(piece, toy);
    shelf = [...toys.values()];
    return toy;
  }

  /** Every finger off this toy, as if they'd never come down. */
  function drop(toy) {
    for (const [id, finger] of fingers) {
      if (finger.toy !== toy) continue;
      finger.lifted = true;
      finger.grip?.end(false, false);
      fingers.delete(id);
    }
    toy.fingers = 0;
  }

  function turning(finger) {
    const { body } = finger.toy;
    body.hold();
    return {
      move(movedX, movedY) {
        body.turnBy(movedX * YAW_PER_PX, movedY * PITCH_PER_PX);
      },
      end(tapped, flicked) {
        body.release(flicked || tapped ? 0 : finger.speedX * 1000 * YAW_PER_PX);
        if (!tapped || finger.toy.special?.tapped?.(finger) === true) return;
        body.kick(body.squash, -3.2);
        body.kick(body.tipZ, ((finger.startX - finger.middle.x) / Math.max(finger.middle.half, 1)) * -2.4);
        body.jump(1.1);
        tick(8);
      },
    };
  }

  const corner = new THREE.Vector3();
  const shown = { x: 0, y: 0 };
  function outlineOnScreen(toy) {
    let left = Infinity;
    let right = -Infinity;
    for (let index = 0; index < 8; index += 1) {
      corner.set(index & 1 ? toy.bounds.max.x : toy.bounds.min.x, index & 2 ? toy.bounds.max.y : toy.bounds.min.y, index & 4 ? toy.bounds.max.z : toy.bounds.min.z);
      view.shownAt(corner.applyMatrix4(toy.turn.matrixWorld), shown);
      left = Math.min(left, shown.x);
      right = Math.max(right, shown.x);
    }
    return { x: (left + right) / 2, half: (right - left) / 2 };
  }

  function lift(event, cancelled) {
    if (spare.delete(event.pointerId)) return true;
    const finger = fingers.get(event.pointerId);
    if (finger === undefined) return false;
    fingers.delete(event.pointerId);
    const { toy } = finger;
    finger.lifted = true;
    toy.fingers -= 1;
    const now = performance.now();
    // A finger that stopped before it lifted throws nothing.
    if (now - finger.movedAt > 70) finger.speedX = finger.speedY = 0;
    const heldMs = now - finger.at;
    const tapped = !cancelled && !finger.moved && heldMs < TAP_MS;
    const flicked = !cancelled && finger.moved && isFlick(heldMs, finger.speedX, finger.speedY, Math.abs(finger.startX - finger.middle.x) / Math.max(finger.middle.half, 1));
    finger.grip.end(tapped, flicked);
    if (flicked) {
      toy.body.release(Math.sign(finger.speedX) * Math.min(24, FLICK_SPIN + Math.abs(finger.speedX) * 5));
      toy.body.kick(toy.body.squash, 1.6);
      tick(10);
    }
    return true;
  }

  const play = {
    adopt(piece) {
      adopt(piece);
    },
    down(event, piece) {
      if (piece?.body === undefined) return false;
      if (fingers.size >= MOST_FINGERS) {
        spare.add(event.pointerId);
        return true;
      }
      const toy = adopt(piece);
      view.measure();
      const found = view.under(toy.turn, event.clientX, event.clientY);
      // With one finger already on it, the second may land anywhere: a thumb and finger rarely both fit on it.
      if (found === null && toy.fingers === 0) return false;
      const held = found !== null ? found.hit.point.clone() : toy.bounds.getCenter(new THREE.Vector3()).applyMatrix4(toy.turn.matrixWorld);
      const now = performance.now();
      const finger = { toy, held, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, at: now, movedAt: now, speedX: 0, speedY: 0, moved: false, lifted: false, middle: outlineOnScreen(toy), grip: null };
      const hit = found === null || found.near ? null : found.hit;
      toy.awake = true;
      toy.body.yaw.idle = 0;
      toy.body.yaw.goingHome = false;
      finger.grip = toy.special?.take(finger, hit) ?? turning(finger);
      toy.fingers += 1;
      fingers.set(event.pointerId, finger);
      return true;
    },
    move(event) {
      const finger = fingers.get(event.pointerId);
      if (finger === undefined) return;
      const now = performance.now();
      const movedX = event.clientX - finger.x;
      const movedY = event.clientY - finger.y;
      const lasted = Math.max(now - finger.movedAt, 4);
      finger.speedX += (movedX / lasted - finger.speedX) * 0.55;
      finger.speedY += (movedY / lasted - finger.speedY) * 0.55;
      finger.x = event.clientX;
      finger.y = event.clientY;
      finger.movedAt = now;
      if (!finger.moved && Math.hypot(finger.x - finger.startX, finger.y - finger.startY) > TAP_PX) finger.moved = true;
      finger.grip.move(movedX, movedY);
    },
    up: (event) => lift(event, false),
    cancel(event) {
      lift(event, true);
    },
    letGo(piece) {
      const toy = toys.get(piece);
      if (toy === undefined) return;
      drop(toy);
      toy.special?.goHome();
      toy.body.goHome();
    },
    holding: (piece) => toys.get(piece)?.awake === true,
    frame(seconds, time, moving) {
      const calm = !moving;
      for (let place = 0; place < shelf.length; place += 1) {
        const toy = shelf[place];
        toy.special?.always?.(time, calm);
        if (!toy.awake) continue;
        toy.special?.frame?.(calm);
        const slices = slicesIn(seconds);
        const slice = sliceOf(seconds, slices);
        for (let index = 0; index < slices; index += 1) {
          toy.body.step(slice, calm);
          toy.special?.step(slice, calm);
        }
        if (toy.fingers === 0 && toy.body.quiet() && (toy.special?.quiet() ?? true)) {
          toy.special?.settle();
          toy.body.settle();
          toy.awake = false;
        }
        toy.body.show();
        toy.special?.show(calm);
      }
    },
  };

  // A finger the stage has stopped following still lets go here, after the stage has had its own turn at the event.
  window.addEventListener("pointerup", (event) => lift(event, true));
  window.addEventListener("pointercancel", (event) => lift(event, true));

  // Test hook: what each toy is doing, to read only.
  window.__play = {
    state: () => [...toys].map(([piece, toy]) => ({ project: piece.project, kind: toy.special?.kind ?? "plain", awake: toy.awake, fingers: toy.fingers, yaw: toy.body.yaw.angle, ...toy.special?.look() })),
  };
  return play;
}
