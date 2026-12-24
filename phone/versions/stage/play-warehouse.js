// The old warehouse: a heavy shutter that rattles and drops, eyes in the dark that watch your finger, and a lamp
// with a loose wire.

import * as THREE from "./three.js";
import { atRest, clamp, flickerAt, followFinger, snapToRest, springOf, stepSpring } from "./play-springs.js";
import { tick } from "./play-tick.js";
import { isPartOf, ownMaterials, ownOutline } from "./play-view.js";

const DROPS_UNDER = 0.4;
const FALL = 5.5;
const BOUNCE = 0.28;
const SLATS = 9;
const FLICKER_S = 1.1;
const LAMP_REACH_PX = 14;
const BLINK_S = 0.16;
const BLINKS_EVERY_S = [3.1, 5.3, 2.2, 4.6];

/** How much of the doorway the shutter can uncover: a little of it always shows. */
const OPENS = 0.86;

/** The ground right under a part, in the space it slides in, or null when there's nothing under it. */
function groundUnder(part, outline, turn) {
  turn.updateWorldMatrix(true, true);
  const from = part.localToWorld(outline.getCenter(new THREE.Vector3()));
  const down = new THREE.Vector3(0, -1, 0).transformDirection(part.parent.matrixWorld);
  const struck = new THREE.Raycaster(from, down).intersectObject(turn, true).find((each) => !isPartOf(each.object, part) && each.object.name !== "eyes");
  return struck === undefined ? null : part.parent.worldToLocal(struck.point).y;
}

/** Rolled up, the top of the shutter is wound away behind the lintel, so it's never drawn through the roof. */
function windAway(part, over) {
  for (const material of ownMaterials(part)) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.over = over;
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying float upTheShutter;").replace("#include <begin_vertex>", "#include <begin_vertex>\nupTheShutter = position.y;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform float over;\nvarying float upTheShutter;").replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nif (upTheShutter > over) discard;");
    };
    material.customProgramCacheKey = () => "winds away";
  }
}

export function warehouseToy({ turn, body, bounds, parts, view }) {
  const shutter = parts.get("shutter");
  const eyes = parts.get("eyes") ?? null;
  const lamp = parts.get("lamp") ?? null;
  const shipped = shutter.position.y;
  const across = shutter.position.x;
  const panel = ownOutline(shutter);
  const tall = Math.max(panel.max.y - panel.min.y, 0.01);
  const floor = groundUnder(shutter, panel, turn) ?? shutter.parent.worldToLocal(turn.localToWorld(bounds.min.clone())).y;
  // Shut is where the shutter's lower edge meets the floor.
  const shut = Math.min(shipped, floor - panel.min.y);
  const top = Math.max(shipped, shut + tall * OPENS);
  const over = { value: shut + panel.max.y - shipped };
  windAway(shutter, over);
  const range = Math.max(top - shut, 0.001);
  const lift = springOf(0.2, 0.75, shipped);
  const slide = { held: false, falling: false, slat: 0, rattle: 0, phase: 0 };

  const eyeRest = eyes?.position.clone();
  const eyeScale = eyes?.scale.clone();
  const lookX = springOf(0.28, 0.8);
  const lookY = springOf(0.28, 0.8);
  const eyeMiddle = eyes === null ? null : ownOutline(eyes).getCenter(eyes.position.clone());
  let blink = 1;
  let blinkAt = 2;
  let blinked = 0;

  const lampLooks = lamp === null ? [] : ownMaterials(lamp).map((material) => ({ material, glow: material.emissiveIntensity ?? 1, colour: material.color?.clone() }));
  let flickering = FLICKER_S;
  let watching = null;
  const eyeSpot = { x: 0, y: 0 };
  const world = shutter.position.clone();

  function flicker() {
    flickering = 0;
    tick([4, 40, 4, 60, 8]);
  }

  /** Rolled right up there's no shutter left to hold, so anywhere through the open door counts as its handle. */
  function inDoorway(hit) {
    if (view.facesYou(shutter) <= 0) return false;
    shutter.parent.worldToLocal(world.copy(hit.point));
    const side = world.x - across;
    return side > panel.min.x && side < panel.max.x && world.y < shut + panel.max.y && world.z < shutter.position.z + panel.min.z;
  }

  function drop() {
    slide.falling = true;
    lift.speed = Math.min(lift.speed, 0);
  }

  return {
    kind: "warehouse",
    take(finger, hit) {
      watching = finger;
      const onDoor = hit !== null && (isPartOf(hit.object, shutter) || inDoorway(hit));
      if (lamp !== null && !onDoor && view.near(lamp, finger, LAMP_REACH_PX)) {
        return { move() {}, end: (tapped) => tapped && flicker() };
      }
      if (!onDoor) return null;
      const shown = view.tryOut(shutter, "position", "y", finger.held);
      return {
        move() {
          if (!finger.moved) return;
          slide.held = true;
          slide.falling = false;
          lift.response = 0.2;
          lift.target = clamp(followFinger(shown, lift.target, finger.x, finger.y, shut, top, 0.01), shut, top);
        },
        end(tapped) {
          if (slide.held && (lift.value - shut) / range < DROPS_UNDER) drop();
          else lift.target = clamp(lift.value, shut, top);
          slide.held = false;
          if (!tapped) return;
          // Knock on it and it jumps on its rails.
          if (!slide.falling) lift.speed += 0.9 * tall;
          slide.rattle = 1;
          tick([6, 30, 6]);
        },
      };
    },
    always(time, calm) {
      if (eyes === null) return;
      if (calm) {
        blink = 1;
      } else {
        if (time > blinkAt + BLINK_S) {
          blinkAt = time + BLINKS_EVERY_S[blinked % BLINKS_EVERY_S.length];
          blinked += 1;
        }
        blink = time < blinkAt ? 1 : 1 - Math.sin((Math.PI * (time - blinkAt)) / BLINK_S) * 0.94;
      }
      eyes.scale.y = eyeScale.y * blink;
      eyes.position.set(eyeRest.x + lookX.value, eyeRest.y + lookY.value + eyeMiddle.y * eyeScale.y * (1 - blink), eyeRest.z);
    },
    frame() {
      if (watching?.lifted === true) watching = null;
      if (eyes === null) return;
      if (watching === null) {
        lookX.target = lookY.target = 0;
        return;
      }
      eyes.updateWorldMatrix(true, false);
      view.shownAt(world.copy(eyeMiddle).applyMatrix4(eyes.matrixWorld), eyeSpot);
      lookX.target = clamp((watching.x - eyeSpot.x) / 90, -1, 1) * 0.028 * body.size;
      lookY.target = clamp((eyeSpot.y - watching.y) / 90, -1, 1) * 0.016 * body.size;
    },
    step(slice, calm) {
      const before = lift.value;
      if (slide.falling && !calm) {
        lift.speed -= FALL * tall * 2 * slice;
        lift.value += lift.speed * slice;
      } else {
        if (slide.falling) lift.target = shut;
        lift.damping = slide.held ? 0.85 : 0.5;
        stepSpring(lift, slice, calm);
      }
      if (lift.value <= shut) {
        const hard = -lift.speed / tall;
        lift.value = shut;
        lift.speed = 0;
        if (slide.falling) {
          if (hard > 0.7 && !calm) {
            lift.speed = hard * BOUNCE * tall;
            body.kick(body.squash, -hard * 0.32);
            body.buzz(Math.min(0.01, hard * 0.003), 130);
            tick(hard > 1.5 ? 22 : 8);
          } else {
            slide.falling = false;
            lift.target = shut;
          }
        }
      }
      if (lift.value > top) {
        lift.value = top;
        lift.speed = Math.min(lift.speed, 0);
      }
      const slat = Math.floor(((lift.value - shut) / range) * SLATS);
      if (slat !== slide.slat) {
        slide.slat = slat;
        slide.rattle = Math.min(1, slide.rattle + 0.35);
        if (slide.held) tick(4);
      }
      const rush = Math.abs(lift.value - before) / Math.max(slice, 1e-5) / tall;
      slide.rattle = calm ? 0 : Math.max(slide.rattle * Math.exp(-9 * slice), Math.min(0.7, rush * 0.14));
      slide.phase += 170 * slice;
      stepSpring(lookX, slice, calm);
      stepSpring(lookY, slice, calm);
      if (flickering < FLICKER_S) flickering += slice;
    },
    show(calm) {
      shutter.position.y = lift.value;
      over.value = shut + panel.max.y - lift.value;
      shutter.position.x = across + Math.sin(slide.phase) * slide.rattle * 0.0045 * body.size;
      const bright = calm ? 1 : flickerAt(flickering, FLICKER_S);
      for (const look of lampLooks) {
        look.material.emissiveIntensity = look.glow * bright;
        if (look.colour !== undefined) look.material.color.copy(look.colour).multiplyScalar(0.3 + 0.7 * bright);
      }
    },
    goHome() {
      slide.held = slide.falling = false;
      lift.response = 0.6;
      lift.target = shipped;
    },
    quiet: () => !slide.held && !slide.falling && slide.rattle < 0.01 && flickering >= FLICKER_S && atRest(lift) && atRest(lookX) && atRest(lookY),
    settle() {
      slide.rattle = 0;
      snapToRest(lift);
      snapToRest(lookX);
      snapToRest(lookY);
    },
    look: () => ({ shutter: (lift.value - shut) / range, falling: slide.falling, blink, looking: lookX.value, lamp: flickerAt(flickering, FLICKER_S) }),
  };
}
