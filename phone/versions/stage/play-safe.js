// The safe: a dial that clicks round notch by notch and coasts, and a heavy door that thuds shut.

import * as THREE from "./three.js";
import { atRest, clamp, followFinger, inNotch, notchOf, snapToRest, springOf, stepSpring, unwrap } from "./play-springs.js";
import { tick } from "./play-tick.js";
import { isPartOf, ownOutline } from "./play-view.js";

const FULL_TURN = 2 * Math.PI;
const NOTCH = FULL_TURN / 40;
/** Slower than this and the dial drops into the notch it's over. */
const NOTCH_CATCH = 1.4;
const COAST = 1.9;
const OPEN_WHEN_SHIPPED_SHUT = 1.75;
const DIAL_REACH_PX = 10;

export function safeToy({ body, parts, view }) {
  const door = parts.get("door");
  const dial = parts.get("dial") ?? null;
  const handle = parts.get("handle") ?? null;
  const shipped = door.rotation.y;
  const open = Math.abs(shipped) > 0.2 ? shipped : -OPEN_WHEN_SHIPPED_SHUT;
  const outward = Math.sign(open);
  const swing = springOf(1.05, 0.62, shipped);
  const spin = springOf(0.9, 0.7);
  const click = springOf(0.13, 0.5);
  const dialRest = dial?.rotation.z ?? 0;
  const handleRest = handle?.rotation.z ?? 0;
  const turned = { angle: 0, speed: 0, held: false, notch: 0 };
  let doorHeld = false;

  const world = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const middle = { x: 0, y: 0 };
  const rim = { x: 0, y: 0 };
  const dialRadius = dial === null ? 0 : Math.max(0.02, ownOutline(dial).max.y);

  function crossNotches(felt) {
    const now = notchOf(turned.angle, NOTCH);
    if (now === turned.notch) return;
    turned.notch = now;
    if (felt) tick(4);
  }

  function dialOnScreen() {
    dial.getWorldScale(scale);
    view.shownAt(dial.getWorldPosition(world), middle);
    world.y += dialRadius * scale.y;
    view.shownAt(world, rim);
    return Math.hypot(rim.x - middle.x, rim.y - middle.y);
  }

  function gripDial(finger) {
    dialOnScreen();
    // Clockwise on the glass is backwards round the dial's own axis when it faces you, and forwards when it faces away.
    const way = view.facesYou(dial) < 0 ? 1 : -1;
    turned.held = true;
    turned.speed = 0;
    let before = Math.atan2(finger.y - middle.y, finger.x - middle.x);
    let at = performance.now();
    return {
      move() {
        const angle = unwrap(Math.atan2(finger.y - middle.y, finger.x - middle.x), before);
        // Right on the middle the angle jumps about, so nothing turns there.
        if (Math.hypot(finger.x - middle.x, finger.y - middle.y) < 6) {
          before = angle;
          return;
        }
        const by = way * (angle - before);
        const now = performance.now();
        turned.angle += by;
        turned.speed += (by / Math.max((now - at) / 1000, 0.004) - turned.speed) * 0.4;
        before = angle;
        at = now;
        crossNotches(true);
      },
      end(tapped) {
        turned.held = false;
        turned.speed = tapped || performance.now() - at > 70 ? 0 : clamp(turned.speed, -22, 22);
        if (tapped) {
          // The dial is most of the door on a small screen, so a tap on it is a push on the door too.
          turned.speed = 7;
          push();
        }
      },
    };
  }

  function push() {
    const shut = Math.abs(swing.target) < 0.2 || swing.target * outward < 0;
    // Shutting aims a little past the frame, so the door arrives with weight behind it.
    swing.target = shut ? open : -0.22 * outward;
    spin.target += FULL_TURN * outward * (shut ? 1 : -1);
    tick(10);
  }

  function gripDoor(finger, spot) {
    const shown = view.tryOut(door, "rotation", "y", spot);
    const widest = outward * Math.max(Math.abs(open), 1.9);
    let moved = false;
    return {
      move() {
        if (!finger.moved) return;
        moved = true;
        doorHeld = true;
        swing.response = 0.28;
        const before = swing.target;
        swing.target = followFinger(shown, clamp(swing.target, Math.min(0, widest), Math.max(0, widest)), finger.x, finger.y, Math.min(0, widest), Math.max(0, widest), 0.02);
        spin.target += (swing.target - before) * 1.5;
      },
      end(tapped) {
        doorHeld = false;
        swing.response = 1.05;
        if (tapped) push();
        else if (moved) swing.target = Math.abs(swing.target) < Math.abs(open) * 0.45 ? -0.22 * outward : open;
      },
    };
  }

  return {
    kind: "safe",
    take(finger, hit) {
      const spot = finger.held;
      if (dial !== null) {
        const reach = dialOnScreen();
        if (hit !== null && isPartOf(hit.object, dial)) return gripDial(finger);
        if (hit !== null && isPartOf(hit.object, door) && !(handle !== null && isPartOf(hit.object, handle)) && Math.hypot(finger.x - middle.x, finger.y - middle.y) < reach + DIAL_REACH_PX) return gripDial(finger);
      }
      if (hit !== null && isPartOf(hit.object, door)) return gripDoor(finger, spot);
      return null;
    },
    step(slice, calm) {
      stepSpring(swing, slice, calm);
      if (swing.value * outward < 0) {
        const hard = Math.abs(swing.speed);
        swing.value = 0;
        swing.speed *= -0.16;
        if (hard > 0.6 && !doorHeld) {
          body.buzz(Math.min(0.012, hard * 0.0028), 120);
          body.kick(body.tipY, -outward * hard * 0.12);
          body.kick(body.squash, -hard * 0.18);
          tick(18);
        }
        if (hard < 0.4 && !doorHeld) {
          swing.speed = 0;
          swing.target = 0;
        }
      }
      stepSpring(spin, slice, calm);
      if (!turned.held) {
        if (calm) turned.speed = 0;
        turned.angle += turned.speed * slice;
        turned.speed *= Math.exp(-COAST * slice);
        crossNotches(true);
        if (Math.abs(turned.speed) < NOTCH_CATCH) {
          turned.speed = 0;
          turned.angle += (turned.notch * NOTCH - turned.angle) * Math.min(1, 22 * slice);
        }
      }
      click.target = inNotch(turned.angle, NOTCH);
      stepSpring(click, slice, calm);
    },
    show() {
      door.rotation.y = swing.value;
      if (dial !== null) dial.rotation.z = dialRest + click.value;
      if (handle !== null) handle.rotation.z = handleRest + spin.value;
    },
    goHome() {
      doorHeld = false;
      turned.held = false;
      swing.response = 1.05;
      swing.target = shipped;
    },
    quiet: () => !doorHeld && !turned.held && turned.speed === 0 && Math.abs(turned.notch * NOTCH - turned.angle) < 0.001 && atRest(swing, 0.001) && atRest(spin, 0.002) && atRest(click, 0.002),
    settle() {
      turned.angle = (turned.notch % 40) * NOTCH;
      turned.notch %= 40;
      click.target = turned.angle;
      spin.target = 0;
      snapToRest(click);
      snapToRest(spin);
      snapToRest(swing);
    },
    look: () => ({ door: swing.value, dial: turned.angle, notch: turned.notch, handle: spin.value }),
  };
}
