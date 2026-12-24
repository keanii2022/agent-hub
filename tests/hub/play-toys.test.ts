import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as bundledThree from "../../phone/versions/stage/three.js";
import { startPlay } from "../../phone/versions/stage/play.js";

// The fidget toys, driven by made-up fingers on small stand-in objects with the same part names as the real ones.
// No page and no graphics: a screen of 400 by 800 with a camera straight in front.

// The page's three.js is one squeezed file with no types of its own.
const THREE = bundledThree as any;
type Thing = any;

const WIDE = 400;
const TALL = 800;
const FRAME_S = 1 / 60;
let now = 0;

const pen = new Proxy({}, { get: () => () => {}, set: () => true });
beforeAll(() => {
  const canvasOf = () => ({ width: 0, height: 0, getContext: () => pen });
  vi.stubGlobal("window", { innerWidth: WIDE, innerHeight: TALL, addEventListener: () => {} });
  vi.stubGlobal("document", { getElementById: () => null, createElement: canvasOf });
  vi.stubGlobal("navigator", { vibrate: () => true, maxTouchPoints: 0 });
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Toy = { project: string; kind: string; awake: boolean; fingers: number; yaw: number } & Record<string, number | string | boolean | number[]>;

const block = (name: string, wide: number, tall: number, deep: number, at: [number, number, number] = [0, 0, 0], middle: [number, number, number] = [0, 0, 0]) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(wide, tall, deep).translate(...middle), new THREE.MeshStandardMaterial());
  mesh.name = name;
  mesh.position.set(...at);
  return mesh;
};

const MODELS: Record<string, () => Thing> = {
  boxcutter: () => {
    const box = block("boxcutter", 1, 0.8, 0.8);
    box.add(block("flap-front", 1, 0.3, 0.02, [0, 0.4, 0.4], [0, 0.15, 0]), block("flap-left", 0.02, 0.3, 0.8, [-0.5, 0.4, 0], [0, 0.15, 0]));
    return box;
  },
  "money-crew": () => {
    const safe = block("money-crew", 0.8, 0.8, 0.6, [0, 0, -0.3]);
    const door = block("door", 0.7, 0.7, 0.06, [-0.35, 0, 0.34], [0.35, 0, 0]);
    door.add(block("dial", 0.16, 0.16, 0.05, [0.35, 0.12, 0.05]), block("handle", 0.2, 0.05, 0.05, [0.35, -0.16, 0.05]));
    door.rotation.y = -0.5;
    safe.add(door);
    return safe;
  },
  "content-pipeline": () => {
    const board = block("content-pipeline", 1, 0.6, 0.05);
    const stick = block("stick", 1, 0.08, 0.05, [-0.5, 0.36, 0], [0.5, 0, 0]);
    stick.rotation.z = 0.4;
    board.add(stick);
    return board;
  },
  "approval-desk": () => {
    const desk = block("approval-desk", 1, 0.1, 0.8, [0, -0.3, 0]);
    const paper = new THREE.Object3D();
    paper.name = "paper";
    paper.position.set(0.25, 0.06, 0.1);
    desk.add(block("stamp", 0.2, 0.4, 0.2, [-0.25, 0.06, 0.1], [0, 0.2, 0]), paper);
    return desk;
  },
  "big-bro-pager": () => {
    const pager = block("big-bro-pager", 1, 0.6, 0.3);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.2), new THREE.MeshStandardMaterial());
    face.name = "screen";
    face.position.set(0, 0.1, 0.151);
    pager.add(face, block("button-left", 0.15, 0.08, 0.04, [-0.25, -0.18, 0.15], [0, 0, 0.02]));
    return pager;
  },
  "demo-day": () => {
    const bench = block("demo-day", 1, 0.2, 0.6, [0, -0.4, 0]);
    const turret = block("turret", 0.25, 0.1, 0.25, [0, 0.15, 0]);
    const arm = block("arm", 0.1, 0.4, 0.1, [0, 0.05, 0], [0, 0.2, 0]);
    const forearm = block("forearm", 0.08, 0.35, 0.08, [0, 0.4, 0], [0, 0.17, 0]);
    const hand = block("hand", 0.14, 0.08, 0.08, [0, 0.35, 0], [0, 0.04, 0]);
    arm.rotation.x = -0.3;
    forearm.rotation.x = 1;
    hand.add(block("finger-left", 0.02, 0.1, 0.04, [-0.05, 0.1, 0]), block("finger-right", 0.02, 0.1, 0.04, [0.05, 0.1, 0]));
    forearm.add(hand);
    arm.add(forearm);
    turret.add(arm);
    bench.add(turret);
    return bench;
  },
  "year-2029": () => {
    const house = block("year-2029", 1, 0.8, 0.5);
    house.add(block("shutter", 0.6, 0.5, 0.03, [0, 0.1, 0.27]), block("eyes", 0.2, 0.05, 0.02, [0, -0.25, 0.26]), block("lamp", 0.08, 0.08, 0.08, [0, 0.38, 0.3]));
    return house;
  },
};

function setUp(project: string, model: Thing = MODELS[project]()) {
  const camera = new THREE.PerspectiveCamera(30, WIDE / TALL, 0.1, 50);
  camera.position.set(0, 0, 7);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: WIDE, height: TALL }) };
  const play = startPlay({ camera, canvas } as never);
  const holder = new THREE.Group();
  const turn = new THREE.Group();
  turn.add(model);
  holder.add(turn);
  holder.userData.turn = turn;
  const group = new THREE.Group();
  group.add(holder);
  new THREE.Scene().add(group);
  const piece = { project, group, body: holder };
  play.adopt(piece as never);

  const state = () => (window as unknown as { __play: { state: () => Toy[] } }).__play.state()[0];
  const event = (x: number, y: number, pointerId = 1) => ({ clientX: x, clientY: y, pointerId }) as never;
  let time = 0;
  const wait = (seconds: number, moving = true, each?: () => void) => {
    for (let gone = 0; gone < seconds; gone += FRAME_S) {
      now += FRAME_S * 1000;
      time += FRAME_S;
      play.frame(FRAME_S, time, moving);
      each?.();
    }
  };
  /** Where the middle of a part itself, not what hangs off it, shows on the screen. */
  const spotOf = (name: string): [number, number] => {
    const part = holder.getObjectByName(name) as Thing;
    part.updateWorldMatrix(true, false);
    part.geometry.computeBoundingBox();
    const at = part.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(part.matrixWorld).project(camera);
    return [((at.x + 1) / 2) * WIDE, ((1 - at.y) / 2) * TALL];
  };
  const drag = (from: [number, number], to: [number, number], moving = true, steps = 12) => {
    const taken = play.down(event(...from), piece as never);
    for (let step = 1; step <= steps; step += 1) {
      play.move(event(from[0] + ((to[0] - from[0]) * step) / steps, from[1] + ((to[1] - from[1]) * step) / steps));
      wait(FRAME_S, moving);
    }
    return taken;
  };
  const tap = (at: [number, number], moving = true) => {
    const taken = play.down(event(...at), piece as never);
    wait(0.06, moving);
    return taken && play.up(event(...at));
  };
  const lift = (at: [number, number] = [0, 0], pointerId = 1) => play.up(event(...at, pointerId));
  return { play, piece, holder, turn, state, event, wait, spotOf, drag, tap, lift };
}

const MIDDLE: [number, number] = [WIDE / 2, TALL / 2];
const everyNumber = (state: Toy) => Object.values(state).flat().filter((value): value is number => typeof value === "number");

beforeEach(() => {
  now = 1000;
});

describe("every toy", () => {
  it.each(Object.keys(MODELS))("%s takes a finger, moves, and goes back to sleep where it began", (project) => {
    const toy = setUp(project);
    expect(toy.state()).toMatchObject({ awake: false });
    expect(toy.state().kind).not.toBe("plain");
    for (const name of [project, "door", "dial", "stick", "stamp", "button-left", "hand", "shutter", "lamp"]) {
      if (toy.holder.getObjectByName(name) === undefined) continue;
      const at = toy.spotOf(name);
      expect(toy.tap(at)).toBe(true);
      toy.wait(0.4);
      toy.drag(at, [at[0] + 70, at[1] - 50]);
      expect(toy.play.holding(toy.piece as never)).toBe(true);
      toy.lift();
      toy.wait(0.5, true, () => expect(everyNumber(toy.state()).every(Number.isFinite)).toBe(true));
    }
    toy.play.letGo(toy.piece as never);
    toy.wait(16);
    expect(toy.state()).toMatchObject({ awake: false, fingers: 0 });
    expect(toy.turn.rotation.y).toBeCloseTo(0, 2);
    expect(toy.turn.scale.y).toBeCloseTo(1, 2);
    expect(toy.turn.position.length()).toBeCloseTo(0, 2);
  });

  it.each(Object.keys(MODELS))("%s leaves a press on empty space alone, so a tap there still closes the room", (project) => {
    const toy = setUp(project);
    expect(toy.play.down(toy.event(12, 40), toy.piece as never)).toBe(false);
    expect(toy.play.up(toy.event(12, 40))).toBe(false);
    expect(toy.state().awake).toBe(false);
  });

  it.each(Object.keys(MODELS))("%s without its parts still turns, hops and squashes", (project) => {
    const toy = setUp(project, block("old", 1, 0.8, 0.6));
    expect(toy.tap(MIDDLE)).toBe(true);
    let least = 1;
    // The box bends itself rather than being squashed whole, parts or no parts.
    toy.wait(0.6, true, () => (least = Math.min(least, toy.turn.scale.y, (toy.state().stretch as number | undefined) ?? 1)));
    expect(least).toBeLessThan(0.97);
    toy.wait(12);
    expect(toy.state().awake).toBe(false);
  });

  it("turns with a drag that starts just off it, coasts, and eases home a few seconds later", () => {
    const toy = setUp("boxcutter");
    const edge = toy.spotOf("flap-left");
    const from: [number, number] = [edge[0] - 14, MIDDLE[1]];
    expect(toy.drag(from, [from[0] - 40, from[1]], true, 30)).toBe(true);
    toy.lift();
    const letGoAt = toy.state().yaw;
    expect(letGoAt).toBeLessThan(-0.2);
    toy.wait(0.3);
    expect(toy.state().yaw).toBeLessThan(letGoAt);
    toy.wait(12);
    expect(toy.state()).toMatchObject({ awake: false, yaw: 0 });
  });

  it("lets go of everything when the room closes mid-drag", () => {
    const toy = setUp("boxcutter");
    toy.drag(MIDDLE, [MIDDLE[0] + 80, MIDDLE[1]]);
    toy.play.letGo(toy.piece as never);
    expect(toy.state().fingers).toBe(0);
    expect(toy.lift()).toBe(false);
    toy.wait(8);
    expect(toy.state().awake).toBe(false);
  });

  it("counts a third finger as the toy's, never as a tap beside it", () => {
    const toy = setUp("boxcutter");
    const down = (id: number, x: number) => toy.play.down(toy.event(x, MIDDLE[1], id), toy.piece as never);
    expect([down(1, 180), down(2, 220), down(3, 20)]).toEqual([true, true, true]);
    expect([toy.lift([20, 0], 3), toy.lift([180, 0], 1), toy.lift([220, 0], 2)]).toEqual([true, true, true]);
  });

  it("gives the letter block, which has no turning group, one of its own", () => {
    const camera = new THREE.PerspectiveCamera(30, WIDE / TALL, 0.1, 50);
    camera.position.z = 7;
    const play = startPlay({ camera, canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: WIDE, height: TALL }) } } as never);
    const holder = new THREE.Group();
    holder.add(block("slab", 1, 1, 0.3));
    const group = new THREE.Group();
    group.add(holder);
    new THREE.Scene().add(group);
    expect(play.down({ clientX: MIDDLE[0], clientY: MIDDLE[1], pointerId: 1 } as never, { project: "new-one", group, body: holder } as never)).toBe(true);
    play.frame(FRAME_S, 0, true);
    expect(holder.userData.turn.children).toHaveLength(1);
  });
});

describe("the box", () => {
  it("stretches after the finger, then swings past where it rests before it settles", () => {
    const toy = setUp("boxcutter");
    toy.drag(MIDDLE, [MIDDLE[0] + 60, MIDDLE[1] - 40]);
    toy.wait(0.4);
    expect(toy.state().pull).toBeGreaterThan(0.12);
    expect(toy.state().stretch).toBeGreaterThan(1.03);
    toy.lift();
    let least = 1;
    toy.wait(0.6, true, () => (least = Math.min(least, toy.state().stretch as number)));
    expect(least).toBeLessThan(0.99);
  });

  it("never stretches without end, wherever the finger goes", () => {
    const toy = setUp("boxcutter");
    toy.drag(MIDDLE, [9000, -9000]);
    toy.wait(1);
    expect(toy.state().pull).toBeLessThan(1);
  });

  it("widens and squeezes between two fingers, and springs back after both", () => {
    const toy = setUp("boxcutter");
    const [x, y] = MIDDLE;
    toy.play.down(toy.event(x - 25, y, 1), toy.piece as never);
    toy.play.down(toy.event(x + 25, y, 2), toy.piece as never);
    toy.play.move(toy.event(x - 70, y, 1));
    toy.play.move(toy.event(x + 70, y, 2));
    toy.wait(0.6);
    expect(toy.state().stretch).toBeGreaterThan(1.3);
    toy.play.move(toy.event(x - 6, y, 1));
    toy.play.move(toy.event(x + 6, y, 2));
    toy.wait(0.6);
    expect(toy.state().stretch).toBeLessThan(0.8);
    toy.lift([0, 0], 1);
    toy.lift([0, 0], 2);
    toy.wait(6);
    expect(toy.state()).toMatchObject({ awake: false, stretch: 1 });
  });

  it("spins when it's flicked by its edge", () => {
    const toy = setUp("boxcutter");
    const from: [number, number] = [toy.spotOf("flap-left")[0] + 4, MIDDLE[1]];
    toy.drag(from, [from[0] + 90, from[1]], true, 5);
    toy.lift();
    toy.wait(0.5);
    expect(toy.state().yaw).toBeGreaterThan(2);
  });
});

describe("the safe", () => {
  it("turns its dial with the finger and always comes to rest on a notch", () => {
    const toy = setUp("money-crew");
    const [x, y] = toy.spotOf("dial");
    toy.play.down(toy.event(x + 9, y), toy.piece as never);
    for (let step = 1; step <= 30; step += 1) {
      toy.play.move(toy.event(x + Math.cos(step / 12) * 12, y + Math.sin(step / 12) * 12));
      toy.wait(FRAME_S);
    }
    toy.lift();
    expect(toy.state().dial).toBeLessThan(-1.5);
    toy.wait(6);
    const notch = (toy.state().dial as number) / (Math.PI / 20);
    expect(notch).toBeCloseTo(Math.round(notch), 2);
    expect(toy.state().door).toBeCloseTo(-0.5, 2);
  });

  it("swings shut on a poke, stops dead at the frame, and opens on the next", () => {
    const toy = setUp("money-crew");
    const [x, y] = toy.spotOf("door");
    const at: [number, number] = [x - 45, y + 20];
    toy.tap(at);
    let furthest = -1;
    toy.wait(5, true, () => (furthest = Math.max(furthest, toy.state().door as number)));
    expect(furthest).toBe(0);
    expect(toy.state().door).toBeCloseTo(0, 3);
    toy.tap(at);
    toy.wait(5);
    expect(toy.state().door).toBeCloseTo(-0.5, 2);
  });
});

describe("the clapperboard", () => {
  it("follows the finger up, claps shut when let go, and opens again", () => {
    const toy = setUp("content-pipeline");
    const from = toy.spotOf("stick");
    toy.drag(from, [from[0], from[1] - 45]);
    toy.wait(0.3);
    expect(toy.state().stick).toBeGreaterThan(0.6);
    toy.lift();
    let least = 1;
    toy.wait(0.3, true, () => (least = Math.min(least, toy.state().stick as number)));
    expect(least).toBe(0);
    toy.wait(5);
    expect(toy.state().stick).toBeCloseTo(0.4, 2);
  });
});

describe("the stamp", () => {
  it("hops over, leaves one mark a tap, and the ink is gone some seconds later", () => {
    const toy = setUp("approval-desk");
    toy.tap(toy.spotOf("stamp"));
    toy.wait(0.4);
    expect(toy.state()).toMatchObject({ stamp: "pressing", marks: 1 });
    toy.wait(1);
    expect(toy.state()).toMatchObject({ stamp: "resting", marks: 1 });
    toy.tap(toy.spotOf("stamp"));
    toy.wait(1.5);
    expect(toy.state().marks).toBe(2);
    toy.wait(9);
    expect(toy.state()).toMatchObject({ marks: 0, awake: false });
  });

  it("keeps pressing for as long as it's held", () => {
    const toy = setUp("approval-desk");
    const at = toy.spotOf("stamp");
    toy.play.down(toy.event(...at), toy.piece as never);
    toy.wait(2);
    expect(toy.state()).toMatchObject({ stamp: "pressing", marks: 1 });
    toy.lift(at);
    toy.wait(1);
    expect(toy.state()).toMatchObject({ stamp: "resting", marks: 1 });
  });
});

describe("the pager", () => {
  it("H10: shows this phone's own time and nothing else", () => {
    const toy = setUp("big-bro-pager");
    toy.wait(FRAME_S);
    expect(toy.state().words).toMatch(/^\d{1,2}:\d\d$/);
    expect(Number(String(toy.state().words).slice(-2))).toBe(new Date().getMinutes());
  });

  it("lights up and settles, and its button goes in and comes back", () => {
    const toy = setUp("big-bro-pager");
    toy.wait(FRAME_S);
    const dim = toy.state().glow as number;
    toy.play.down(toy.event(...toy.spotOf("button-left")), toy.piece as never);
    toy.wait(0.25);
    expect((toy.state().pressed as number[])[0]).toBeGreaterThan(0.01);
    toy.lift();
    expect(toy.state().glow).toBeGreaterThan(dim);
    toy.wait(8);
    expect(toy.state()).toMatchObject({ glow: dim, awake: false });
    expect((toy.state().pressed as number[])[0]).toBe(0);
  });
});

describe("the robot arm", () => {
  it("brings its hand to the finger, either side", () => {
    for (const side of [-60, 60]) {
      const toy = setUp("demo-day");
      const from = toy.spotOf("hand");
      const to: [number, number] = [MIDDLE[0] + side, from[1] + 10];
      toy.drag(from, to);
      toy.wait(1.5);
      const hand = toy.spotOf("hand");
      expect(Math.hypot(hand[0] - to[0], hand[1] - to[1])).toBeLessThan(25);
    }
  });

  it("waves at a tap and goes back to its rest", () => {
    const toy = setUp("demo-day");
    toy.tap(toy.spotOf("hand"));
    toy.wait(0.4);
    expect(toy.state().waving).toBe(true);
    toy.wait(8);
    expect(toy.state()).toMatchObject({ waving: false, awake: false });
    expect(toy.state().arm).toBeCloseTo(-0.3, 2);
  });
});

describe("the warehouse", () => {
  it("drops shut when it's let go low, and stays where it's left when it's high", () => {
    const toy = setUp("year-2029");
    const from = toy.spotOf("shutter");
    toy.drag(from, [from[0], from[1] + 26]);
    toy.wait(0.3);
    toy.lift();
    toy.wait(3);
    expect(toy.state().shutter).toBeCloseTo(0, 2);
    const low = toy.spotOf("shutter");
    toy.drag(low, [low[0], low[1] - 60]);
    toy.wait(0.3);
    toy.lift();
    const left = toy.state().shutter as number;
    expect(left).toBeGreaterThan(0.5);
    toy.wait(3);
    expect(toy.state().shutter).toBeCloseTo(left, 1);
  });

  it("can be pulled down again by the open doorway once it's rolled right up", () => {
    const house = new THREE.Group();
    house.name = "year-2029";
    const wall = MODELS["year-2029"]();
    wall.name = "year-2029-back";
    house.add(...[...wall.children], wall);
    const toy = setUp("year-2029", house);
    const from = toy.spotOf("shutter");
    toy.drag(from, [from[0], from[1] - 90]);
    toy.wait(0.4);
    toy.lift();
    toy.wait(1);
    expect(toy.state().shutter).toBeGreaterThan(0.9);
    toy.drag([from[0], from[1] + 14], [from[0], from[1] + 90]);
    toy.wait(0.4);
    toy.lift();
    toy.wait(3);
    expect(toy.state().shutter).toBeCloseTo(0, 2);
  });

  it("flickers its lamp at a tap, then burns as before", () => {
    const toy = setUp("year-2029");
    toy.tap(toy.spotOf("lamp"));
    let least = 1;
    toy.wait(1, true, () => (least = Math.min(least, toy.state().lamp as number)));
    expect(least).toBeLessThan(0.4);
    toy.wait(6);
    expect(toy.state()).toMatchObject({ lamp: 1, awake: false });
  });
});

describe("reduced motion", () => {
  it.each(Object.keys(MODELS))("%s doesn't bounce, shake, hop or spin", (project) => {
    const toy = setUp(project);
    toy.wait(FRAME_S, false);
    toy.tap(MIDDLE, false);
    toy.tap(toy.spotOf(project), false);
    let hopped = 0;
    let squashed = 0;
    toy.wait(2, false, () => {
      hopped = Math.max(hopped, Math.abs(toy.turn.position.y), Math.abs(toy.turn.position.x));
      squashed = Math.max(squashed, Math.abs(toy.turn.scale.y - 1));
    });
    expect(hopped).toBeLessThan(0.001);
    expect(squashed).toBeLessThan(0.001);
    expect(Math.abs(toy.state().yaw)).toBeLessThan(0.001);
  });

  it("still lets the box be pulled, and it goes straight back", () => {
    const toy = setUp("boxcutter");
    toy.drag(MIDDLE, [MIDDLE[0] + 60, MIDDLE[1]], false);
    toy.wait(0.4, false);
    expect(toy.state().pull).toBeGreaterThan(0.1);
    toy.lift();
    let least = 2;
    toy.wait(2, false, () => (least = Math.min(least, toy.state().stretch as number)));
    expect(least).toBeGreaterThan(0.999);
    expect(toy.state().pull).toBeCloseTo(0, 3);
  });
});
