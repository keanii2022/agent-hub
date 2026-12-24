// The cardboard box: pull any spot and it stretches after your finger, let go and it wobbles back.
// The bend happens on the graphics chip, in the space of the turning group, so the flaps and the walls bend as one.
// The springs that drive it are here.

import * as THREE from "./three.js";
import { atRest, clamp, rubber, snapToRest, springOf, stepSpring } from "./play-springs.js";
import { tick } from "./play-tick.js";

/** How far a spot can be pulled, against the box's own size. */
const PULL_LIMIT = 0.9;
const STRETCH = { least: 0.58, most: 1.62 };
/** The grabbed spot does most of the reaching and the rest of the box leans after it. */
const NEAR_SHARE = 0.68;
const RIPPLE = { rate: 34, fade: 3.6 };
const FLAPS = {
  "flap-front": { axis: "x", way: 1, outX: 0, outZ: 1 },
  "flap-back": { axis: "x", way: -1, outX: 0, outZ: -1 },
  "flap-left": { axis: "z", way: 1, outX: -1, outZ: 0 },
  "flap-right": { axis: "z", way: -1, outX: 1, outZ: 0 },
};
const FLAP_SWING = 0.6;

const BEND = /* glsl */ `
uniform mat4 uFromView;
uniform mat4 uToView;
uniform vec3 uMiddle;
uniform vec3 uGrab;
uniform vec3 uNear;
uniform vec3 uFar;
uniform vec3 uAxis;
uniform vec3 uWay;
uniform float uStretch;
uniform float uSize;
uniform float uReach;
uniform float uNeck;
uniform float uRipple;
uniform float uPhase;

vec3 bent( vec3 p ) {
  vec3 r = p - uMiddle;
  float along = dot( r, uAxis );
  vec3 q = uMiddle + uAxis * along * uStretch + ( r - uAxis * along ) / sqrt( uStretch );
  vec3 g = p - uGrab;
  float d = length( g ) / uSize;
  float near = exp( - d * d / ( uReach * uReach ) );
  q += uNear * near + uFar / ( 1.0 + 2.6 * d * d );
  vec3 side = g - uWay * dot( g, uWay );
  q -= side * uNeck * exp( - d * d * 5.0 );
  float front = smoothstep( 0.0, 0.25, uPhase / 15.0 - d );
  q += uWay * uRipple * sin( d * 15.0 - uPhase ) * front * exp( - d * 1.3 );
  return q;
}
`;

const BEND_NORMAL = /* glsl */ `
#include <defaultnormal_vertex>
vec3 flatSpot = ( uFromView * modelViewMatrix * vec4( position, 1.0 ) ).xyz;
vec3 bentSpot = bent( flatSpot );
{
  float e = uSize * 0.004;
  vec3 alongX = bent( flatSpot + vec3( e, 0.0, 0.0 ) ) - bentSpot;
  vec3 alongY = bent( flatSpot + vec3( 0.0, e, 0.0 ) ) - bentSpot;
  vec3 alongZ = bent( flatSpot + vec3( 0.0, 0.0, e ) ) - bentSpot;
  vec3 n = transpose( mat3( uToView ) ) * transformedNormal;
  n = cross( alongY, alongZ ) * n.x + cross( alongZ, alongX ) * n.y + cross( alongX, alongY ) * n.z;
  transformedNormal = transpose( mat3( uFromView ) ) * n;
}
`;

const BEND_PLACE = /* glsl */ `
vec4 mvPosition = uToView * vec4( bentSpot, 1.0 );
gl_Position = projectionMatrix * mvPosition;
`;

function bendable(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${BEND}`)
      .replace("#include <defaultnormal_vertex>", BEND_NORMAL)
      .replace("#include <project_vertex>", BEND_PLACE);
  };
  material.customProgramCacheKey = () => "bends";
  material.needsUpdate = true;
}

const vectorSpring = (response, damping) => ({ x: springOf(response, damping), y: springOf(response, damping), z: springOf(response, damping) });
function feel(springs, response, damping) {
  for (const spring of [springs.x, springs.y, springs.z]) {
    spring.response = response;
    spring.damping = damping;
  }
}
function aimAt(springs, vector, share) {
  springs.x.target = vector.x * share;
  springs.y.target = vector.y * share;
  springs.z.target = vector.z * share;
}
function stepAll(springs, slice, calm) {
  stepSpring(springs.x, slice, calm);
  stepSpring(springs.y, slice, calm);
  stepSpring(springs.z, slice, calm);
}
const still = (springs) => atRest(springs.x) && atRest(springs.y) && atRest(springs.z);

export function boxToy({ turn, bounds, body, parts, view }) {
  const { size } = body;
  const middle = bounds.getCenter(new THREE.Vector3());
  const near = vectorSpring(0.3, 0.16);
  const far = vectorSpring(0.44, 0.2);
  const stretch = springOf(0.36, 0.18, 1);
  const uniforms = {
    uFromView: { value: new THREE.Matrix4() },
    uToView: { value: new THREE.Matrix4() },
    uMiddle: { value: middle },
    uGrab: { value: middle.clone() },
    uNear: { value: new THREE.Vector3() },
    uFar: { value: new THREE.Vector3() },
    uAxis: { value: new THREE.Vector3(0, 1, 0) },
    uWay: { value: new THREE.Vector3(0, 0, 1) },
    uStretch: { value: 1 },
    uSize: { value: size },
    uReach: { value: 0.34 },
    uNeck: { value: 0 },
    uRipple: { value: 0 },
    uPhase: { value: 0 },
  };
  const grab = uniforms.uGrab.value;
  const way = uniforms.uWay.value;
  const axis = uniforms.uAxis.value;

  const seen = new Set();
  turn.traverse((mesh) => {
    if (!mesh.isMesh) return;
    // A stretched wall can reach past its own resting outline, which is what the renderer would cull by.
    mesh.frustumCulled = false;
    for (const material of [mesh.material].flat()) {
      if (seen.has(material) || material.isMeshStandardMaterial !== true) continue;
      seen.add(material);
      bendable(material, uniforms);
    }
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      uniforms.uToView.value.multiplyMatrices(camera.matrixWorldInverse, turn.matrixWorld);
      uniforms.uFromView.value.copy(uniforms.uToView.value).invert();
    };
  });

  const flaps = Object.entries(FLAPS).flatMap(([name, look], index) => {
    const node = parts.get(name);
    return node === undefined ? [] : [{ node, look, rest: node.rotation[look.axis], swing: springOf(0.2 + index * 0.017, 0.13) }];
  });

  const fingers = [];
  const pull = new THREE.Vector3();
  const other = new THREE.Vector3();
  const between = new THREE.Vector3();
  const last = { x: 0, y: 0, z: 0, up: 0 };
  let apart = 0;
  let slant = 0;
  let ripple = 0;

  function startSqueeze() {
    view.spotOf(fingers[0], pull);
    view.spotOf(fingers[1], other);
    apart = Math.max(pull.distanceTo(other), size * 0.12);
    slant = Math.atan2(fingers[1].y - fingers[0].y, fingers[1].x - fingers[0].x);
    aimAt(near, pull.set(0, 0, 0), 0);
    aimAt(far, pull, 0);
  }

  function whileSqueezed() {
    view.spotOf(fingers[0], pull);
    view.spotOf(fingers[1], other);
    between.subVectors(other, pull);
    const now = between.length();
    if (now > size * 0.02) axis.copy(between.divideScalar(now));
    const pulled = now / apart - 1;
    stretch.target = clamp(1 + rubber(pulled, pulled > 0 ? 0.85 : 0.6), STRETCH.least, STRETCH.most);
    let twist = Math.atan2(fingers[1].y - fingers[0].y, fingers[1].x - fingers[0].x) - slant;
    // Two fingers on a line look the same either way round, so crossing them isn't half a turn.
    twist -= Math.round(twist / Math.PI) * Math.PI;
    if (now > apart * 0.35) body.tipZ.target = clamp(-twist * 0.7, -0.7, 0.7);
  }

  function whilePulled() {
    view.spotOf(fingers[0], pull).sub(grab);
    const long = pull.length();
    if (long < 1e-5) return;
    const given = rubber(long, PULL_LIMIT * size);
    pull.multiplyScalar(given / long);
    aimAt(near, pull, NEAR_SHARE);
    aimAt(far, pull, 1 - NEAR_SHARE);
    const strain = given / size;
    way.copy(pull).divideScalar(given);
    axis.copy(way);
    stretch.target = 1 + 0.42 * strain;
    // Pulling a corner tips the whole box round its middle, as a real one would.
    between.subVectors(grab, middle).divideScalar(size);
    other.crossVectors(between, pull).divideScalar(size);
    body.tipX.target = clamp(other.x * 0.75, -0.35, 0.35);
    body.tipY.target = clamp(other.y * 0.9, -0.45, 0.45);
    body.tipZ.target = clamp(other.z * 0.75, -0.35, 0.35);
    other.copy(pull).applyQuaternion(turn.quaternion);
    body.slideX.target = other.x * 0.2;
    body.slideY.target = other.y * 0.2;
    body.slideZ.target = other.z * 0.1;
  }

  function springBack() {
    feel(near, 0.3, 0.15);
    feel(far, 0.45, 0.19);
    aimAt(near, pull.set(0, 0, 0), 0);
    aimAt(far, pull, 0);
    stretch.target = 1;
    stretch.damping = 0.17;
    for (const spring of [body.tipX, body.tipY, body.tipZ, body.slideX, body.slideY, body.slideZ]) spring.target = 0;
  }

  return {
    kind: "box",
    take(finger, hit) {
      if (hit === null && fingers.length === 0) return null;
      if (fingers.length >= 2) return null;
      fingers.push(finger);
      stretch.damping = 0.6;
      feel(near, 0.1, 0.72);
      feel(far, 0.3, 0.5);
      if (fingers.length === 1) {
        grab.copy(view.spotOf(finger, pull));
        way.copy(view.away(finger, pull));
      } else {
        startSqueeze();
      }
      tick(4);
      return {
        move() {},
        end(tapped, flicked) {
          const strain = Math.hypot(near.x.value, near.y.value, near.z.value) / size;
          fingers.splice(fingers.indexOf(finger), 1);
          if (fingers.length === 1) {
            // The finger still down takes hold again from where it is, so the box doesn't jump to it.
            stretch.target = 1;
            body.tipZ.target = 0;
            grab.copy(view.spotOf(fingers[0], pull));
            grab.clamp(bounds.min, bounds.max);
            return;
          }
          springBack();
          if (tapped) {
            way.copy(view.away(finger, pull));
            axis.copy(way);
            body.kick(near.x, way.x * 5.6 * size);
            body.kick(near.y, way.y * 5.6 * size);
            body.kick(near.z, way.z * 5.6 * size);
            body.kick(stretch, -3.6);
            between.subVectors(grab, middle).divideScalar(size);
            other.crossVectors(between, way);
            body.kick(body.tipX, other.x * 3.2);
            body.kick(body.tipY, other.y * 4.5);
            ripple = 0.03;
            uniforms.uPhase.value = 0;
            tick(8);
          } else {
            ripple = Math.max(ripple, Math.min(0.045, strain * 0.11));
            uniforms.uPhase.value = 0;
            if (strain > 0.12) tick(8);
          }
          if (flicked) {
            for (const springs of [near, far]) for (const spring of [springs.x, springs.y, springs.z]) spring.value *= 0.35;
          }
        },
      };
    },
    frame() {
      if (fingers.length === 1) whilePulled();
      else if (fingers.length === 2) whileSqueezed();
      else return;
      // Under a finger the box only presses in as far as the finger does.
      stretch.target = clamp(stretch.target, STRETCH.least, STRETCH.most);
    },
    step(slice, calm) {
      stepAll(near, slice, calm);
      stepAll(far, slice, calm);
      stepSpring(stretch, slice, calm);
      ripple = calm ? 0 : ripple * Math.exp(-RIPPLE.fade * slice);
      if (ripple < 0.0002) ripple = 0;
      uniforms.uPhase.value += RIPPLE.rate * slice;
      // Each flap is loose on its crease, so it trails whatever the box under it just did.
      const x = far.x.speed + near.x.speed * 0.25 + body.slideX.speed;
      const y = far.y.speed + near.y.speed * 0.25 + body.slideY.speed + stretch.speed * size * 0.5;
      const z = far.z.speed + near.z.speed * 0.25 + body.slideZ.speed;
      const lift = body.hop.speed;
      for (const flap of flaps) {
        if (!calm) flap.swing.speed += (((y - last.y + lift - last.up) * 2.2 - ((x - last.x) * flap.look.outX + (z - last.z) * flap.look.outZ) * 2.6) / size) * 1.4;
        flap.swing.target = calm ? 0 : Math.min(0.4, body.yaw.speed * body.yaw.speed * 0.004);
        stepSpring(flap.swing, slice, calm);
        if (Math.abs(flap.swing.value) > FLAP_SWING) {
          flap.swing.value = Math.sign(flap.swing.value) * FLAP_SWING;
          flap.swing.speed *= -0.2;
        }
      }
      last.x = x;
      last.y = y;
      last.z = z;
      last.up = lift;
    },
    show() {
      const reach = Math.hypot(near.x.value, near.y.value, near.z.value) / size;
      uniforms.uNear.value.set(near.x.value, near.y.value, near.z.value);
      uniforms.uFar.value.set(far.x.value, far.y.value, far.z.value);
      uniforms.uStretch.value = clamp(stretch.value, STRETCH.least - 0.08, STRETCH.most + 0.08);
      // A long pull draws from a wider patch, so the cardboard stretches instead of folding over itself.
      uniforms.uReach.value = 0.32 + 0.4 * reach;
      uniforms.uNeck.value = clamp(reach * 0.5, 0, 0.22);
      uniforms.uRipple.value = ripple * size;
      for (const flap of flaps) flap.node.rotation[flap.look.axis] = flap.rest + flap.swing.value * flap.look.way;
    },
    goHome() {
      fingers.length = 0;
      springBack();
    },
    quiet: () => fingers.length === 0 && ripple === 0 && still(near) && still(far) && atRest(stretch) && flaps.every(flapStill),
    settle() {
      for (const springs of [near, far]) for (const spring of [springs.x, springs.y, springs.z]) snapToRest(spring);
      snapToRest(stretch);
      for (const flap of flaps) snapToRest(flap.swing);
    },
    look: () => ({ pull: Math.hypot(near.x.value + far.x.value, near.y.value + far.y.value, near.z.value + far.z.value) / size, stretch: stretch.value }),
  };
}

const flapStill = (flap) => atRest(flap.swing, 0.002);
