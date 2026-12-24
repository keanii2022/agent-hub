// The rubber stamp: it hops from its pad to the paper, thunks, leaves a small drawn star or smile in ink that fades,
// and hops home. Never a word: this app has real approvals, and a toy must not look like one.

import * as THREE from "./three.js";
import { clamp } from "./play-springs.js";
import { tick } from "./play-tick.js";
import { ownOutline } from "./play-view.js";

const HOP_S = 0.34;
const LIFTS_AFTER_S = 0.12;
const HOLD_STARTS_S = 0.22;
/** How long a mark lasts before it's gone, and how long it takes to press as dark as it goes. */
const MARK_FADES_S = 7;
const DARKEST_AFTER_S = 1.1;
const MARKS = 5;
const INK = "#2b3f9e";
const DRAWN_PX = 128;
/** Where each mark lands next to the last, in stamp widths, so a few overlap like real ones. */
const SPOTS = [[0, 0, 0.12], [0.34, -0.2, -0.3], [-0.3, 0.18, 0.4], [0.16, 0.3, -0.12], [-0.22, -0.28, 0.26]];

function drawing(kind) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = DRAWN_PX;
  const pen = canvas.getContext("2d");
  if (pen === null) return null;
  pen.strokeStyle = pen.fillStyle = INK;
  pen.lineWidth = 9;
  pen.lineCap = pen.lineJoin = "round";
  pen.translate(DRAWN_PX / 2, DRAWN_PX / 2);
  if (kind === "star") {
    pen.beginPath();
    for (let point = 0; point < 10; point += 1) {
      const far = point % 2 === 0 ? 52 : 23;
      const angle = (point / 10) * 2 * Math.PI - Math.PI / 2;
      pen.lineTo(Math.cos(angle) * far, Math.sin(angle) * far);
    }
    pen.closePath();
    pen.fill();
    pen.stroke();
  } else {
    pen.beginPath();
    pen.arc(0, 0, 50, 0, 2 * Math.PI);
    pen.stroke();
    pen.beginPath();
    pen.arc(0, 4, 27, 0.25, Math.PI - 0.25);
    pen.stroke();
    for (const side of [-1, 1]) {
      pen.beginPath();
      pen.arc(side * 18, -14, 7, 0, 2 * Math.PI);
      pen.fill();
    }
  }
  // Rubber never prints solid: a few bare flecks make it ink rather than a sticker.
  pen.globalCompositeOperation = "destination-out";
  for (let fleck = 0; fleck < 60; fleck += 1) {
    const angle = fleck * 2.4;
    const far = Math.sqrt(fleck / 60) * 58;
    pen.globalAlpha = 0.25 + 0.5 * ((fleck * 7) % 5) * 0.2;
    pen.beginPath();
    pen.arc(Math.cos(angle) * far, Math.sin(angle) * far, 1.2 + ((fleck * 3) % 4) * 0.6, 0, 2 * Math.PI);
    pen.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function stampToy({ body, parts, view }) {
  const stamp = parts.get("stamp");
  const paper = parts.get("paper");
  const home = stamp.position.clone();
  const homeTurn = stamp.quaternion.clone();
  const homeScale = stamp.scale.clone();
  const outline = ownOutline(stamp);
  const tall = outline.max.y - outline.min.y;
  const wide = Math.min(outline.max.x - outline.min.x, outline.max.z - outline.min.z);

  // The paper's spot, in the space the stamp itself moves in.
  stamp.parent.updateWorldMatrix(true, true);
  paper.updateWorldMatrix(true, false);
  const landing = new THREE.Matrix4().copy(stamp.parent.matrixWorld).invert().multiply(paper.matrixWorld);
  const target = new THREE.Vector3();
  const paperTurn = new THREE.Quaternion();
  landing.decompose(target, paperTurn, new THREE.Vector3());

  const drawings = [drawing("star"), drawing("smile")];
  const shape = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const marks = Array.from({ length: MARKS }, (_, index) => {
    const ink = new THREE.MeshBasicMaterial({ map: drawings[index % 2], transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 - index, polygonOffsetUnits: -2 - index });
    const mesh = new THREE.Mesh(shape, ink);
    mesh.visible = false;
    mesh.userData.untouchable = true;
    mesh.raycast = () => {};
    const mark = { mesh, dark: 0, age: 0, pressed: false };
    // The stage sets every material's opacity each frame, so a mark's own is set last, as it's drawn.
    mesh.onBeforeRender = () => {
      ink.opacity = mark.dark * (1 - clamp(mark.age / MARK_FADES_S, 0, 1) ** 2);
    };
    stamp.parent.add(mesh);
    return mark;
  });

  const from = home.clone();
  const to = home.clone();
  const spotTurn = new THREE.Quaternion();
  const lean = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const across = new THREE.Vector3(0, 0, 1);
  // resting, down (to the paper), pressing, back
  const run = { phase: "resting", time: 0, pressed: 0, again: false };
  const flat = { value: 0, speed: 0 };
  let finger = null;
  let heldFor = 0;
  let count = 0;
  let mark = null;

  function hop() {
    if (run.phase === "pressing") return;
    if (run.phase !== "resting") {
      run.again = true;
      return;
    }
    const [x, z, twist] = SPOTS[count % SPOTS.length];
    from.copy(home);
    to.set(x * wide * 0.8, 0, z * wide * 0.8).applyQuaternion(paperTurn).add(target);
    spotTurn.copy(paperTurn).multiply(lean.setFromAxisAngle(up, twist));
    run.phase = "down";
    run.time = 0;
    body.pitch.target = 0.24;
    tick(5);
  }

  function land(calm) {
    run.phase = "pressing";
    run.time = 0;
    run.pressed = 0;
    mark = marks[count % MARKS];
    count += 1;
    mark.mesh.position.copy(to);
    mark.mesh.position.y += tall * 0.004;
    mark.mesh.quaternion.copy(spotTurn);
    mark.mesh.scale.setScalar(wide * 0.86);
    mark.mesh.renderOrder = count;
    mark.mesh.visible = true;
    mark.age = 0;
    mark.dark = 0.5;
    mark.pressed = true;
    if (!calm) {
      flat.speed = -5.5;
      body.buzz(0.012, 130);
      body.kick(body.squash, -1.5);
    }
    tick(22);
  }

  /** `along` 0 to 1 through the hop: up and over, tipping into it. */
  function carry(along, calm) {
    const eased = along * along * (3 - 2 * along);
    stamp.position.lerpVectors(from, to, eased);
    stamp.position.y += Math.sin(Math.PI * along) * tall * (calm ? 0.35 : 0.75);
    if (!calm) stamp.quaternion.multiply(lean.setFromAxisAngle(across, Math.sin(2 * Math.PI * along) * 0.22 * Math.sign(from.x - to.x || 1)));
  }

  return {
    kind: "stamp",
    take(held) {
      if (finger !== null || !view.near(stamp, held)) return null;
      finger = held;
      heldFor = 0;
      let turning = false;
      return {
        move(movedX, movedY) {
          if (!held.moved || run.phase !== "resting") return;
          // A drag that began on the stamp turns the desk, the same as anywhere else on it.
          if (!turning) body.hold();
          turning = true;
          finger = null;
          body.turnBy(movedX * 0.011, movedY * 0.006);
        },
        end(tapped) {
          finger = null;
          if (turning) body.release(held.speedX * 11);
          else if (tapped && run.phase !== "pressing" && heldFor < HOLD_STARTS_S) hop();
        },
      };
    },
    tapped() {
      hop();
      return true;
    },
    step(slice, calm) {
      run.time += slice;
      if (finger !== null) {
        heldFor += slice;
        if (heldFor > HOLD_STARTS_S && heldFor - slice <= HOLD_STARTS_S) hop();
      }
      if (run.phase === "down" && run.time >= HOP_S) land(calm);
      else if (run.phase === "pressing") {
        run.pressed += slice;
        const deep = clamp(run.pressed / DARKEST_AFTER_S, 0, 1);
        mark.dark = 0.5 + 0.5 * deep;
        if (finger === null && run.time > LIFTS_AFTER_S) {
          run.phase = "back";
          run.time = 0;
          mark.pressed = false;
          from.copy(to);
          to.copy(home);
        }
      } else if (run.phase === "back" && run.time >= HOP_S) {
        run.phase = "resting";
        body.pitch.target = 0;
        if (!calm) flat.speed = -2.6;
        tick(6);
        if (run.again) {
          run.again = false;
          hop();
        }
      }
      const press = run.phase === "pressing" && finger !== null ? -0.13 * clamp(run.pressed / DARKEST_AFTER_S, 0, 1) - 0.03 : 0;
      const swing = (2 * Math.PI) / 0.2;
      flat.speed += (swing * swing * (press - flat.value) - 2 * (calm ? 1 : 0.3) * swing * flat.speed) * slice;
      flat.value += flat.speed * slice;
      for (const each of marks) {
        if (!each.mesh.visible || each.pressed) continue;
        each.age += slice;
        if (each.age >= MARK_FADES_S) each.mesh.visible = false;
      }
    },
    show(calm) {
      const airborne = run.phase === "down" || run.phase === "back";
      const along = airborne ? clamp(run.time / HOP_S, 0, 1) : 0;
      if (run.phase === "resting") {
        stamp.position.copy(home);
        stamp.quaternion.copy(homeTurn);
      } else if (run.phase === "pressing") {
        stamp.position.copy(to);
        stamp.quaternion.copy(spotTurn);
      } else {
        stamp.quaternion.slerpQuaternions(run.phase === "down" ? homeTurn : spotTurn, run.phase === "down" ? spotTurn : homeTurn, along);
        carry(along, calm);
      }
      const squash = clamp(1 + flat.value, 0.72, 1.2);
      stamp.scale.set(homeScale.x / Math.sqrt(squash), homeScale.y * squash, homeScale.z / Math.sqrt(squash));
    },
    goHome() {
      finger = null;
      run.again = false;
      body.pitch.target = 0;
    },
    quiet: () => finger === null && run.phase === "resting" && Math.abs(flat.value) < 0.001 && Math.abs(flat.speed) < 0.02 && !marks.some((each) => each.mesh.visible),
    settle() {
      flat.value = flat.speed = 0;
    },
    dispose() {
      shape.dispose();
      for (const texture of drawings) texture?.dispose();
      for (const each of marks) each.mesh.material.dispose();
    },
    look: () => ({ stamp: run.phase, marks: marks.filter((each) => each.mesh.visible).length }),
  };
}
