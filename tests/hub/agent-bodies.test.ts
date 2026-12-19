import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CREW_AGENTS, approveAgentBody, bodyNameOf, crewBodiesOf, objectFileOf, pitchObject, queueAgentBody, queueAllAgentBodies, queueObjectBuild, readObjectJobs } from "../../lib/hub/object-build";
import { MESHY_API, runObjectBuilds, type BuildDoors, type CleanShape } from "../../scripts/hub/object-builder";
import { cropToFigure, decodePng, encodePng, isolateFigure, pickFrame, type Picture } from "../../scripts/hub/agent-frames";

const NOW = new Date("2026-12-18T12:00:00Z");

let data: string;
let calls: Array<{ url: string; body: unknown }>;
let cleaned: CleanShape[];

/** A pretend Meshy that makes every task straight away; no test ever reaches the real API. */
const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  calls.push({ url: String(url), body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
  if (init?.method === "POST") return new Response(JSON.stringify({ id: `task-${calls.length}` }), { status: 202 });
  if (String(url).startsWith(MESHY_API)) return new Response(JSON.stringify({ status: "SUCCEEDED", output: { model_urls: { glb: "https://assets.example/model.glb" } } }));
  return new Response("raw glb");
}) as typeof fetch;

const doors: BuildDoors = {
  fetch: fakeFetch,
  environment: { MESHY_API_KEY: "msy_test_key" },
  clean: async (_rawFile, cleanFile, shape) => {
    cleaned.push(shape);
    writeFileSync(cleanFile, "clean glb");
  },
  sleep: async () => {},
  now: () => NOW,
  isAlive: () => false,
};

beforeEach(() => {
  data = join(mkdtempSync(join(tmpdir(), "bodies-")), "data");
  calls = [];
  cleaned = [];
});

afterEach(() => rmSync(join(data, ".."), { recursive: true, force: true }));

describe("agent bodies", () => {
  it("never build on their own, even with the key there", async () => {
    await runObjectBuilds(data, doors);
    const jobs = readObjectJobs(data, NOW);
    expect(Object.keys(jobs).some((name) => name.startsWith("agent-"))).toBe(false);
    expect(calls.some((call) => call.url.endsWith("/image-to-3d"))).toBe(false);
    expect(cleaned).not.toContain("body");
  });

  it("a ring add or a pitch can't start one", () => {
    expect(queueObjectBuild(data, "agent-sora", NOW).status).toBe("needs-pitch");
    expect(readObjectJobs(data, NOW)["agent-sora"]).toBeUndefined();
    expect(() => pitchObject(data, "agent-sora", "a statue", NOW)).toThrow(/agent body/);
  });

  it("refuses --all until Sora's body is made and approved", () => {
    expect(queueAllAgentBodies(data, NOW)).toEqual({ refused: expect.stringMatching(/sora goes first/) });
    expect(approveAgentBody(data, "sora", NOW)).toEqual({ refused: expect.stringMatching(/isn't made yet/) });
    expect(Object.keys(readObjectJobs(data, NOW)).some((name) => name.startsWith("agent-"))).toBe(false);
  });

  it("makes Sora from her frame, then lets the rest go once she's approved", async () => {
    expect(queueAgentBody(data, "sora", false, NOW)).toEqual({ queued: ["agent-sora"] });
    await runObjectBuilds(data, doors);

    const start = calls.find((call) => call.url === `${MESHY_API}/image-to-3d`);
    expect(start?.body).toMatchObject({ ai_model: "meshy-t2.5", target_polycount: 30000, pose_mode: "a-pose", texture_prompt: expect.stringMatching(/matte premium clay/i) });
    expect((start?.body as { image_url: string }).image_url).toMatch(/^data:image\/png;base64,iVBOR/);
    expect(cleaned).toContain("body");
    expect(readFileSync(objectFileOf(data, "agent-sora"), "utf8")).toBe("clean glb");
    expect(queueAgentBody(data, "sora", false, NOW)).toEqual({ refused: expect.stringMatching(/--again/) });

    expect(approveAgentBody(data, "sora", NOW)).toEqual({ approved: "agent-sora" });
    expect(queueAllAgentBodies(data, NOW)).toEqual({ queued: CREW_AGENTS.filter((agent) => agent !== "sora").map(bodyNameOf) });
    expect(readObjectJobs(data, NOW)["agent-sora"]).toMatchObject({ status: "ready", approved: true });
  });

  it("lists the crew with a frame each and a body once it's made", async () => {
    queueAgentBody(data, "sora", false, NOW);
    await runObjectBuilds(data, doors);
    const crew = crewBodiesOf(data);
    expect(crew).toHaveLength(10);
    expect(crew.find((entry) => entry.agent === "sora")).toEqual({ agent: "sora", body: "/api/objects/agent-sora.glb", frame: "/api/crew-bodies/sora.png" });
    expect(crew.find((entry) => entry.agent === "jig")?.body).toBeNull();
  });
});

/** A sheet of 6x8 frames: a lopsided one, a full symmetric one, and a symmetric one blurred see-through. */
function syntheticSheet(): Picture {
  const frameWidth = 6;
  const height = 8;
  const width = frameWidth * 3;
  const pixels = new Uint8Array(width * height * 4);
  const paint = (x: number, y: number, alpha: number) => pixels.set([200, 120, 90, alpha], (y * width + x) * 4);
  for (let y = 1; y < 7; y++) {
    for (let x = 1; x < 5; x++) {
      if (x <= 2 || y < 3) paint(x, y, 255);
      paint(frameWidth + x, y, 255);
      paint(frameWidth * 2 + x, y, 120);
    }
  }
  return { width, height, pixels };
}

describe("the frame picker", () => {
  it("picks the solid, mirror-like frame", () => {
    expect(pickFrame(syntheticSheet(), 6)).toBe(1);
  });

  it("drops the see-through backdrop and crops to the figure", () => {
    const picture: Picture = { width: 10, height: 10, pixels: new Uint8Array(400) };
    for (let at = 0; at < 100; at++) picture.pixels[at * 4 + 3] = 40;
    for (let y = 3; y < 7; y++) for (let x = 4; x < 6; x++) picture.pixels[(y * 10 + x) * 4 + 3] = 255;
    const figure = cropToFigure(isolateFigure(picture), 0);
    expect([figure.width, figure.height]).toEqual([4, 6]);
  });

  it("round-trips a PNG", () => {
    const sheet = syntheticSheet();
    expect(decodePng(encodePng(sheet))).toEqual(sheet);
  });
});
