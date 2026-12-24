// Fingers to 3D and back: what a finger is on, where it is in a toy's own space, and where a part shows on screen.

import * as THREE from "./three.js";
import { clamp } from "./play-springs.js";

/** A fingertip is wide, and the panel covers the lower part of the screen, so a near miss still counts. */
const NEAR_MISS_PX = 24;
const EDGE_PX = 10;
const RINGS = [12, NEAR_MISS_PX];
const AROUND = 8;

export function viewOf({ camera, canvas }) {
  const middle = new THREE.Vector3();
  const middleSpot = { x: 0, y: 0 };
  const raycaster = new THREE.Raycaster();
  const spot = new THREE.Vector2();
  const facing = new THREE.Vector3();
  const plane = new THREE.Plane();
  const toLocal = new THREE.Matrix4();
  const scratch = new THREE.Vector3();
  const back = new THREE.Vector3();
  const spare = new THREE.Vector3();
  const hits = [];
  const screen = { left: 0, top: 0, width: 1, height: 1, floor: 1 };

  function aim(x, y) {
    spot.set(((x - screen.left) / screen.width) * 2 - 1, 1 - ((y - screen.top) / screen.height) * 2);
    raycaster.setFromCamera(spot, camera);
  }

  function strike(root, x, y) {
    aim(x, y);
    hits.length = 0;
    raycaster.intersectObject(root, true, hits);
    return hits.find((hit) => hit.object.userData.untouchable !== true && hit.object.material?.visible !== false) ?? null;
  }

  return {
    screen,
    measure() {
      const box = canvas.getBoundingClientRect();
      screen.left = box.left;
      screen.top = box.top;
      screen.width = box.width || window.innerWidth;
      screen.height = box.height || window.innerHeight;
      const panel = document.getElementById("focus");
      screen.floor = panel === null || panel.hidden ? screen.top + screen.height : panel.getBoundingClientRect().top;
    },
    /** What the finger is on: straight on it first, then the closest part within a fingertip. */
    under(root, x, y) {
      camera.updateWorldMatrix(true, false);
      root.updateWorldMatrix(true, true);
      const straight = strike(root, x, y);
      if (straight !== null) return { near: false, hit: straight };
      for (const ring of RINGS) {
        for (let step = 0; step < AROUND; step += 1) {
          const angle = (step / AROUND) * 2 * Math.PI;
          const hit = strike(root, x + Math.cos(angle) * ring, y + Math.sin(angle) * ring);
          if (hit !== null) return { near: true, hit };
        }
      }
      return null;
    },
    /** Whether the finger is on this one part or close by it: a thin part is hard to hit dead on with the body right behind. */
    near(part, finger, within = 16) {
      if (strike(part, finger.x, finger.y) !== null) return true;
      // Rings of rays can slip past something as small as a lamp, so its middle is measured too.
      this.shownAt(part.localToWorld(ownOutline(part).getCenter(middle)), middleSpot);
      if (Math.hypot(finger.x - middleSpot.x, finger.y - middleSpot.y) < within) return true;
      for (let step = 0; step < AROUND * 2; step += 1) {
        const angle = (step / AROUND) * 2 * Math.PI;
        const ring = step < AROUND ? within : within / 2;
        if (strike(part, finger.x + Math.cos(angle) * ring, finger.y + Math.sin(angle) * ring) !== null) return true;
      }
      return false;
    },
    /** Where the finger is, on the screen-facing sheet through the world point `through`. Kept off the edges and the panel. */
    onSheet(finger, through, out) {
      aim(clamp(finger.x, screen.left + EDGE_PX, screen.left + screen.width - EDGE_PX), clamp(finger.y, screen.top + EDGE_PX, screen.floor - EDGE_PX));
      camera.getWorldDirection(facing);
      plane.setFromNormalAndCoplanarPoint(facing, through);
      if (raycaster.ray.intersectPlane(plane, out) === null) out.copy(through);
      return out;
    },
    /** The same, in the finger's own toy's space: the space its bend and its springs work in. */
    spotOf(finger, out) {
      this.onSheet(finger, finger.held, out);
      finger.toy.turn.updateWorldMatrix(true, false);
      return out.applyMatrix4(toLocal.copy(finger.toy.turn.matrixWorld).invert());
    },
    /** Straight into the screen under the finger, in its toy's space. */
    away(finger, out) {
      aim(finger.x, finger.y);
      finger.toy.turn.updateWorldMatrix(true, false);
      return out.copy(raycaster.ray.direction).transformDirection(toLocal.copy(finger.toy.turn.matrixWorld).invert());
    },
    /** Whether a part's front (its own Z) is turned to you: above 0 it is, below it's facing away. */
    facesYou(part) {
      part.updateWorldMatrix(true, false);
      facing.setFromMatrixColumn(part.matrixWorld, 2).normalize();
      scratch.setFromMatrixPosition(part.matrixWorld);
      return facing.dot(this.toYou(scratch, back));
    },
    /** The straight line from a world point back to you. */
    toYou(world, out) {
      return out.setFromMatrixPosition(camera.matrixWorld).sub(world).normalize();
    },
    /** Tries a part at any value of one of its own moves, and says where the held spot would show. Puts it back after. */
    tryOut(part, move, axis, world) {
      const held = part.worldToLocal(world.clone());
      return (value, out) => {
        const before = part[move][axis];
        part[move][axis] = value;
        part.updateWorldMatrix(true, false);
        this.shownAt(spare.copy(held).applyMatrix4(part.matrixWorld), out);
        part[move][axis] = before;
      };
    },
    /** Where a world point shows, in screen pixels. */
    shownAt(world, out) {
      scratch.copy(world).project(camera);
      out.x = screen.left + ((scratch.x + 1) / 2) * screen.width;
      out.y = screen.top + ((1 - scratch.y) / 2) * screen.height;
      return out;
    },
  };
}

export function isPartOf(node, part) {
  for (let at = node; at !== null; at = at.parent) if (at === part) return true;
  return false;
}

/** A part's own outline, in its own space, its children included. */
export function ownOutline(part) {
  const bounds = new THREE.Box3();
  const own = new THREE.Box3();
  const place = new THREE.Matrix4();
  part.updateWorldMatrix(true, true);
  const back = part.matrixWorld.clone().invert();
  part.traverse((mesh) => {
    if (!mesh.isMesh) return;
    if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox();
    bounds.union(own.copy(mesh.geometry.boundingBox).applyMatrix4(place.multiplyMatrices(back, mesh.matrixWorld)));
  });
  if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));
  return bounds;
}

/** A part's materials, made its own first, so lighting it up doesn't light everything that shares its paint. */
export function ownMaterials(part) {
  const mine = [];
  part.traverse((mesh) => {
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map((each) => each.clone()) : mesh.material.clone();
    mine.push(...[mesh.material].flat());
  });
  return mine;
}
