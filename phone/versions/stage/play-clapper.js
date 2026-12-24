// The clapperboard: lift the stick and let go, or just tap, and it claps shut hard enough to jolt the board.

import { atRest, clamp, followFinger, snapToRest, springOf, stepSpring } from "./play-springs.js";
import { tick } from "./play-tick.js";

const WIDEST = 1.05;
const OPEN_WHEN_SHIPPED_SHUT = 0.45;
const SNAP_PULL = 260;
const STAYS_SHUT_S = 0.16;

export function clapperToy({ body, parts, view }) {
  const stick = parts.get("stick");
  const shipped = stick.rotation.z;
  const open = Math.abs(shipped) > 0.08 ? shipped : OPEN_WHEN_SHIPPED_SHUT;
  const way = Math.sign(open);
  // Measured as how far open it is, whichever side the hinge is on.
  const lift = springOf(0.5, 0.34, Math.abs(shipped));
  const rest = Math.abs(shipped);
  let snapping = false;
  let held = false;
  let shutFor = 0;

  function clap() {
    snapping = true;
    shutFor = 0;
    lift.speed = Math.min(lift.speed, 0);
  }

  return {
    kind: "clapper",
    take(finger) {
      if (!view.near(stick, finger, 20)) return null;
      const shown = view.tryOut(stick, "rotation", "z", finger.held);
      return {
        move() {
          if (!finger.moved) return;
          held = true;
          snapping = false;
          lift.response = 0.12;
          lift.damping = 0.9;
          lift.target = clamp(way * followFinger(shown, way * lift.target, finger.x, finger.y, Math.min(0, way * WIDEST), Math.max(0, way * WIDEST), 0.02), 0, WIDEST);
        },
        end() {
          held = false;
          clap();
        },
      };
    },
    /** A tap anywhere on the board claps it too. */
    tapped() {
      clap();
      return true;
    },
    step(slice, calm) {
      if (snapping && !calm) {
        lift.speed -= SNAP_PULL * slice;
        lift.value += lift.speed * slice;
      } else if (snapping) {
        lift.target = 0;
        lift.response = 0.3;
        stepSpring(lift, slice, true);
        if (lift.value < 0.01) lift.value = 0;
      } else if (shutFor > 0) {
        shutFor -= slice;
        if (shutFor <= 0) {
          lift.target = rest;
          lift.response = 0.55;
          lift.damping = 0.32;
        }
      } else {
        stepSpring(lift, slice, calm);
      }
      if (lift.value > 0) return;
      const hard = -lift.speed;
      lift.value = 0;
      if (snapping) {
        snapping = false;
        shutFor = STAYS_SHUT_S;
        lift.speed = 0;
        body.kick(body.squash, -clamp(hard * 0.11, 0.8, 2.6));
        body.kick(body.tipZ, way * clamp(hard * 0.05, 0.3, 1.3));
        body.kick(body.tipX, 0.9);
        body.buzz(0.011, 170);
        body.jump(0.7);
        tick(20);
      } else if (hard > 0) {
        lift.speed = hard * 0.25;
      }
    },
    show() {
      stick.rotation.z = way * Math.min(lift.value, WIDEST + 0.1);
    },
    goHome() {
      held = false;
      snapping = false;
      shutFor = 0;
      lift.response = 0.5;
      lift.damping = 0.5;
      lift.target = rest;
    },
    quiet: () => !held && !snapping && shutFor <= 0 && atRest(lift),
    settle: () => snapToRest(lift),
    look: () => ({ stick: lift.value }),
  };
}
