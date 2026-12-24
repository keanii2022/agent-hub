// The robot arm: its hand follows your finger, and a tap gets a wave and a snap of the fingers.

import * as THREE from "./three.js";
import { atRest, clamp, reachTwo, snapToRest, springOf, stepSpring } from "./play-springs.js";
import { tick } from "./play-tick.js";

const TURRET_LIMIT = 1.9;
const JOINT_LIMIT = 2.6;
/** The hand is led on a sheet this far in front of the shoulder, against the arm's length, so it reaches out to you. */
const IN_FRONT = 0.42;
const WAVE_S = 1.7;
const SNAPS_AT = [1.05, 1.3];
const LINGERS_S = 1.2;

export function armToy({ body, parts, view }) {
  const [turret, arm, forearm, hand] = ["turret", "arm", "forearm", "hand"].map((name) => parts.get(name));
  const rest = { turret: turret.rotation.y, arm: arm.rotation.x, forearm: forearm.rotation.x, hand: hand.rotation.x };
  const joints = {
    turret: springOf(0.42, 0.72, rest.turret),
    arm: springOf(0.34, 0.7, rest.arm),
    forearm: springOf(0.3, 0.66, rest.forearm),
    hand: springOf(0.24, 0.55, rest.hand),
  };
  const all = Object.values(joints);
  const fingers = ["finger-left", "finger-right"].flatMap((name) => {
    const part = parts.get(name);
    return part === undefined ? [] : [{ part, rest: part.position.x }];
  });
  const pinch = springOf(0.12, 0.42);

  // Each bone runs from its own joint to the next one; its lean from straight up when its joint reads zero.
  const bones = { first: Math.hypot(forearm.position.y, forearm.position.z), second: Math.hypot(hand.position.y, hand.position.z) };
  const leans = { first: Math.atan2(forearm.position.z, forearm.position.y), second: Math.atan2(hand.position.z, hand.position.y) };
  const length = bones.first + bones.second;
  const restFirst = leans.first + rest.arm;
  const restSecond = leans.second + rest.arm + rest.forearm;
  const elbowSide = Math.sin(restSecond - restFirst) >= 0 ? 1 : -1;
  const restHand = rest.arm + rest.forearm + rest.hand;
  // Its fingers all but touch the bench at rest, so the wrist never goes lower than that.
  const lowest = bones.first * Math.cos(restFirst) + bones.second * Math.cos(restSecond);
  const reached = { first: 0, second: 0 };

  const goal = new THREE.Vector3();
  const shoulder = new THREE.Vector3();
  const across = new THREE.Vector3();
  let led = null;
  let waving = Infinity;
  let snapped = SNAPS_AT.length;
  let lingers = 0;

  function restPose() {
    joints.turret.target = rest.turret;
    joints.arm.target = rest.arm;
    joints.forearm.target = rest.forearm;
    joints.hand.target = rest.hand;
    pinch.target = 0;
  }

  function pose(turretTo, outward, upward) {
    reachTwo(outward, upward, bones.first, bones.second, elbowSide, reached);
    joints.turret.target = clamp(turretTo, -TURRET_LIMIT, TURRET_LIMIT);
    joints.arm.target = clamp(reached.first - leans.first, -JOINT_LIMIT, JOINT_LIMIT);
    joints.forearm.target = clamp(reached.second - leans.second - (reached.first - leans.first), -JOINT_LIMIT, JOINT_LIMIT);
    // The wrist gives a little back, so the hand stays pointing the way it rests instead of flopping with the arm.
    joints.hand.target = clamp(restHand - joints.arm.target - joints.forearm.target, -1.5, 1.5) * 0.75 + rest.hand * 0.25;
  }

  function follow() {
    const base = turret.parent;
    base.updateWorldMatrix(true, false);
    shoulder.copy(arm.position).applyMatrix4(turret.matrix).applyMatrix4(base.matrixWorld);
    view.toYou(shoulder, across);
    base.getWorldScale(goal);
    shoulder.addScaledVector(across, length * IN_FRONT * goal.y);
    view.onSheet(led, shoulder, goal);
    base.worldToLocal(goal).sub(turret.position);
    const away = Math.hypot(goal.x, goal.z);
    const upward = clamp(goal.y - arm.position.y, lowest, length);
    pose(Math.atan2(goal.x, goal.z), Math.min(away - arm.position.z, Math.sqrt(length * length - upward * upward)), upward);
  }

  function wave() {
    waving = 0;
    snapped = 0;
    tick(6);
  }

  return {
    kind: "arm",
    take(finger) {
      if (led !== null || !view.near(turret, finger, 20)) return null;
      led = finger;
      waving = Infinity;
      return {
        move() {},
        end(tapped) {
          led = null;
          pinch.target = 0;
          lingers = LINGERS_S;
          if (tapped) wave();
        },
      };
    },
    tapped() {
      wave();
      return true;
    },
    frame() {
      if (led === null || !led.moved) return;
      pinch.target = 0.55;
      follow();
    },
    step(slice, calm) {
      if (waving < WAVE_S) {
        waving += slice;
        const swing = calm ? 0 : Math.sin(waving * 11) * clamp(waving * 4, 0, 1) * clamp((WAVE_S - waving) * 3, 0, 1);
        // Side on to you, so the bend of the elbow reads as a wave.
        pose(Math.sign(rest.turret || 1) * 1.45, length * 0.12, length * 0.9);
        joints.forearm.target += swing * 0.55;
        joints.hand.target = rest.hand * 0.2 + swing * 0.45;
        if (snapped < SNAPS_AT.length && waving >= SNAPS_AT[snapped]) {
          snapped += 1;
          pinch.target = 1;
          if (!calm) pinch.speed += 14;
          tick(10);
        } else if (snapped > 0 && waving >= SNAPS_AT[snapped - 1] + 0.1) pinch.target = 0;
        if (waving >= WAVE_S) {
          waving = Infinity;
          lingers = 0.01;
        }
      } else if (led === null && lingers > 0) {
        lingers -= slice;
        if (lingers <= 0) restPose();
      }
      for (const joint of all) stepSpring(joint, slice, calm);
      stepSpring(pinch, slice, calm);
      // What the arm throws its weight about with, the bench feels a little.
      if (!calm) body.tipZ.target = clamp(-joints.turret.speed * 0.006, -0.05, 0.05);
    },
    show() {
      turret.rotation.y = joints.turret.value;
      arm.rotation.x = joints.arm.value;
      forearm.rotation.x = joints.forearm.value;
      hand.rotation.x = joints.hand.value;
      for (const finger of fingers) finger.part.position.x = finger.rest * (1 - 0.7 * clamp(pinch.value, -0.35, 1.15));
    },
    goHome() {
      led = null;
      waving = Infinity;
      lingers = 0;
      restPose();
    },
    quiet: () => led === null && waving === Infinity && lingers <= 0 && all.every(jointStill) && atRest(pinch, 0.002),
    settle() {
      all.forEach(snapToRest);
      snapToRest(pinch);
      body.tipZ.target = 0;
    },
    look: () => ({ turret: joints.turret.value, arm: joints.arm.value, forearm: joints.forearm.value, hand: joints.hand.value, waving: waving < WAVE_S, pinch: pinch.value }),
  };
}

const jointStill = (joint) => atRest(joint, 0.002);
