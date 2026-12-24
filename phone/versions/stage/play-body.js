// What every toy can do whatever it is: turn, hop, squash without losing volume, tip, follow a pull and shake.
// It moves the group the stage hands over (`holder.userData.turn`), never the holder, which the stage moves itself.

import { atRest, clamp, rubber, snapToRest, springOf, stepSpring } from "./play-springs.js";

const HOME_AFTER_S = 2.6;
const GRAVITY = 9;
const PITCH_LIMIT = 0.55;
const SHAKE_FADE = 7;
const FULL_TURN = 2 * Math.PI;

export function bodyOf(turn, bounds) {
  const place = turn.position.clone();
  turn.rotation.order = "ZXY";
  const size = Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, bounds.max.z - bounds.min.z, 0.001);
  const foot = bounds.min.y;

  const yaw = { angle: 0, speed: 0, held: false, idle: 0, goingHome: false };
  const homeward = springOf(0.95, 0.82);
  const pitch = springOf(0.6, 0.6);
  const squash = springOf(0.34, 0.2);
  const tipX = springOf(0.5, 0.3);
  const tipY = springOf(0.5, 0.3);
  const tipZ = springOf(0.5, 0.3);
  const slideX = springOf(0.42, 0.34);
  const slideY = springOf(0.42, 0.34);
  const slideZ = springOf(0.42, 0.5);
  const springs = [pitch, squash, tipX, tipY, tipZ, slideX, slideY, slideZ];
  const hop = { up: 0, speed: 0 };
  const shake = { size: 0, phase: 0, rate: 150 };
  let calm = false;
  let pitched = 0;

  const body = {
    size,
    yaw,
    pitch,
    squash,
    tipX,
    tipY,
    tipZ,
    slideX,
    slideY,
    slideZ,
    hop,
    /** Finger on: the turn stops where it is. */
    hold() {
      yaw.held = true;
      yaw.speed = 0;
      yaw.goingHome = false;
      pitched = pitch.value;
    },
    turnBy(sideways, down) {
      yaw.angle += sideways;
      pitched += down;
      pitch.target = clamp(rubber(pitched, PITCH_LIMIT * 1.6), -PITCH_LIMIT, PITCH_LIMIT);
      pitch.value += (pitch.target - pitch.value) * 0.6;
      pitch.speed = 0;
    },
    release(speed) {
      yaw.held = false;
      yaw.goingHome = false;
      yaw.idle = 0;
      yaw.speed = calm ? 0 : clamp(speed, -26, 26);
    },
    /** Everything back where it rests, now rather than in a few seconds. */
    goHome() {
      yaw.held = false;
      yaw.idle = HOME_AFTER_S;
      for (const spring of springs) spring.target = 0;
    },
    kick(spring, speed) {
      if (!calm) spring.speed += speed;
    },
    jump(speed) {
      if (!calm) hop.speed = Math.max(hop.speed, speed * size);
    },
    buzz(amount, rate = 150) {
      if (calm) return;
      shake.size = Math.max(shake.size, amount * size);
      shake.rate = rate;
    },
    step(slice, isCalm) {
      calm = isCalm;
      if (!yaw.held) {
        yaw.idle += slice;
        if (!yaw.goingHome && (yaw.idle < HOME_AFTER_S || Math.abs(yaw.speed) > 1.2)) {
          yaw.angle += yaw.speed * slice;
          yaw.speed *= Math.exp(-1.5 * slice);
        } else {
          if (!yaw.goingHome) {
            yaw.goingHome = true;
            homeward.value = yaw.angle;
            homeward.speed = yaw.speed;
            homeward.target = Math.round(yaw.angle / FULL_TURN) * FULL_TURN;
            pitch.target = 0;
          }
          stepSpring(homeward, slice, calm);
          yaw.angle = homeward.value;
          yaw.speed = homeward.speed;
        }
      }
      for (const spring of springs) stepSpring(spring, slice, calm);
      if (hop.up > 0 || hop.speed > 0) {
        hop.up += hop.speed * slice;
        hop.speed -= GRAVITY * size * slice;
        if (hop.up <= 0) {
          hop.up = 0;
          const landed = -hop.speed / size;
          squash.speed -= landed * 1.6;
          hop.speed = landed > 0.7 ? landed * 0.32 * size : 0;
        }
      }
      if (shake.size > 0) {
        shake.phase += shake.rate * slice;
        shake.size *= Math.exp(-SHAKE_FADE * slice);
        if (shake.size < 0.0004 * size || calm) shake.size = 0;
      }
    },
    show() {
      const tall = clamp(1 + squash.value, 0.6, 1.5);
      const wide = 1 / Math.sqrt(tall);
      turn.scale.set(wide, tall, wide);
      turn.rotation.set(pitch.value + tipX.value, yaw.angle + tipY.value, tipZ.value + Math.sin(shake.phase * 0.83) * shake.size * 0.6);
      turn.position.set(
        place.x + slideX.value + Math.sin(shake.phase) * shake.size,
        place.y + slideY.value + hop.up + foot * (1 - tall) + Math.sin(shake.phase * 1.37 + 1) * shake.size * 0.4,
        place.z + slideZ.value,
      );
    },
    quiet() {
      if (yaw.held || shake.size > 0 || hop.up > 0 || hop.speed > 0) return false;
      if (!yaw.goingHome || !atRest(homeward, 0.002)) return false;
      return springs.every(isStill);
    },
    settle() {
      yaw.angle = 0;
      yaw.speed = 0;
      yaw.goingHome = false;
      springs.forEach(snapToRest);
      body.show();
    },
  };
  return body;
}

const isStill = (spring) => atRest(spring, 0.001);
