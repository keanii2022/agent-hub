import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APPROVED_PITCHES, HALL_OBJECT, OBJECTS_FILE, isObjectName, objectFileOf, pitchObject, queueObjectBuild, readObjectJobs, type ObjectJobs } from "../../lib/hub/object-build";
import { MESHY_API, meshyKeyOf, runObjectBuilds, startImageTo3d, waitForModel, type BuildDoors } from "../../scripts/hub/object-builder";

const KEY = "msy_test_key";
const NOW = new Date("2026-12-18T12:00:00Z");

type Call = { url: string; method: string; auth: string | null; body: unknown };

/** A pretend Meshy: every answer is scripted, so no test ever reaches the real API. */
function fakeMeshy(answers: Array<{ status?: number; body: unknown; retryAfter?: string } | { bytes: string }>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const scripted = (async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(url), method: init?.method ?? "GET", auth: headers.get("authorization"), body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const answer = answers.shift();
    if (answer === undefined) throw new Error(`no scripted answer for ${String(url)}`);
    if ("bytes" in answer) return new Response(answer.bytes);
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: answer.retryAfter === undefined ? {} : { "retry-after": answer.retryAfter } });
  }) as typeof fetch;
  return { fetch: scripted, calls };
}

let data: string;
let slept: number[];

function doors(scripted: typeof fetch, environment: Record<string, string | undefined> = { MESHY_API_KEY: KEY }, cleaned: string[] = []): BuildDoors {
  return {
    fetch: scripted,
    environment,
    clean: async (rawFile, cleanFile) => {
      cleaned.push(readFileSync(rawFile, "utf8"));
      writeFileSync(cleanFile, "clean glb");
    },
    sleep: async (ms) => void slept.push(ms),
    now: () => NOW,
    isAlive: () => false,
  };
}

const HALL_MADE: ObjectJobs = { [HALL_OBJECT]: { pitch: "a table", status: "ready", updatedAt: "x" } };

/** Saves jobs as given; the hall's table counts as made unless a test says otherwise, so only the named jobs build. */
function saveJobs(jobs: ObjectJobs, withHall: ObjectJobs = HALL_MADE): void {
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, OBJECTS_FILE), JSON.stringify({ ...withHall, ...jobs }));
}

beforeEach(() => {
  data = join(mkdtempSync(join(tmpdir(), "objects-")), "data");
  slept = [];
});

afterEach(() => rmSync(join(data, ".."), { recursive: true, force: true }));

describe("object jobs", () => {
  it("starts with Keani's three approved pitches and the hall's table waiting in the queue", () => {
    const jobs = readObjectJobs(data, NOW);
    expect(Object.keys(jobs)).toEqual(["boxcutter", "money-crew", "content-pipeline", HALL_OBJECT]);
    expect(jobs[HALL_OBJECT]).toEqual({ pitch: "a round meeting table, dark smoked glass top, single pedestal, modern", status: "queued", updatedAt: NOW.toISOString() });
    expect(jobs["money-crew"]).toEqual({ pitch: APPROVED_PITCHES["money-crew"], status: "queued", updatedAt: NOW.toISOString() });
  });

  it("asks for a pitch when a project with none is queued", () => {
    expect(queueObjectBuild(data, "demo-day", NOW)).toEqual({ pitch: null, status: "needs-pitch", updatedAt: NOW.toISOString() });
    expect(readObjectJobs(data)["demo-day"]?.status).toBe("needs-pitch");
  });

  it("queues a pitched project, and a new pitch remakes even a finished one", () => {
    saveJobs({ "demo-day": { pitch: "old", status: "ready", updatedAt: "x" } });
    expect(queueObjectBuild(data, "demo-day", NOW).status).toBe("ready");
    expect(pitchObject(data, "demo-day", " a brass bell ", NOW)).toEqual({ pitch: "a brass bell", status: "queued", updatedAt: NOW.toISOString() });
  });

  it("only takes plain project names, so a name can't reach outside the objects folder", () => {
    for (const name of ["boxcutter", "money-crew", "a_b2"]) expect(isObjectName(name)).toBe(true);
    for (const name of ["", "..", "../x", "a/b", "a.glb", ".hidden", "a b", "%2e%2e"]) expect(isObjectName(name)).toBe(false);
  });

  it("drops broken entries but keeps the good ones", () => {
    saveJobs({ good: { pitch: "a", status: "ready", updatedAt: "x" }, bad: { status: "dancing", updatedAt: "x" } as never, "../evil": { pitch: "a", status: "queued", updatedAt: "x" } });
    expect(Object.keys(readObjectJobs(data))).toEqual([HALL_OBJECT, "good"]);
  });

  it("queues the hall's table in a jobs file saved before it existed, but never remakes one already made", () => {
    saveJobs({ boxcutter: { pitch: "a box", status: "ready", updatedAt: "x" } }, {});
    expect(readObjectJobs(data, NOW)[HALL_OBJECT]).toEqual({ pitch: APPROVED_PITCHES[HALL_OBJECT], status: "queued", updatedAt: NOW.toISOString() });
    mkdirSync(join(data, "objects"), { recursive: true });
    writeFileSync(objectFileOf(data, HALL_OBJECT), "made glb");
    expect(readObjectJobs(data, NOW)[HALL_OBJECT]?.status).toBe("ready");
  });
});

describe("building objects", () => {
  it("waits for a key without calling Meshy or throwing", async () => {
    const meshy = fakeMeshy([]);
    await runObjectBuilds(data, doors(meshy.fetch, {}));
    expect(meshy.calls).toEqual([]);
    expect(Object.values(readObjectJobs(data)).map((job) => job.status)).toEqual(["waiting-for-key", "waiting-for-key", "waiting-for-key", "waiting-for-key"]);
  });

  it("makes, downloads and cleans each object one at a time, then marks it ready", async () => {
    saveJobs({ boxcutter: { pitch: "a cardboard box", status: "queued", updatedAt: "x" }, "money-crew": { pitch: "a safe", status: "waiting-for-key", updatedAt: "x" } });
    const meshy = fakeMeshy([
      { status: 202, body: { id: "task-1", status: "PENDING" } },
      { body: { id: "task-1", status: "IN_PROGRESS" }, retryAfter: "12" },
      { body: { id: "task-1", status: "SUCCEEDED", output: { model_urls: { glb: "https://assets.meshy.ai/one.glb?signed" } } } },
      { bytes: "raw box" },
      { status: 202, body: { id: "task-2", status: "PENDING" } },
      { body: { id: "task-2", status: "SUCCEEDED", output: { model_urls: { glb: "https://assets.meshy.ai/two.glb?signed" } } } },
      { bytes: "raw safe" },
    ]);
    const cleaned: string[] = [];
    await runObjectBuilds(data, doors(meshy.fetch, { MESHY_API_KEY: KEY }, cleaned));

    expect(meshy.calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `POST ${MESHY_API}/text-to-3d`,
      `GET ${MESHY_API}/tasks/task-1`,
      `GET ${MESHY_API}/tasks/task-1`,
      "GET https://assets.meshy.ai/one.glb?signed",
      `POST ${MESHY_API}/text-to-3d`,
      `GET ${MESHY_API}/tasks/task-2`,
      "GET https://assets.meshy.ai/two.glb?signed",
    ]);
    const create = meshy.calls[0];
    expect(create?.auth).toBe(`Bearer ${KEY}`);
    expect(create?.body).toMatchObject({ texture_model: "meshy-7", enable_pbr: true });
    expect(String((create?.body as { prompt: string }).prompt)).toMatch(/^a cardboard box\. Matte, premium/);
    expect(meshy.calls[3]?.auth).toBeNull();
    expect(slept).toEqual([12_000]);
    expect(cleaned).toEqual(["raw box", "raw safe"]);
    expect(readFileSync(objectFileOf(data, "boxcutter"), "utf8")).toBe("clean glb");
    expect(existsSync(join(data, "objects", "boxcutter.raw.glb"))).toBe(false);
    expect(readObjectJobs(data)).toEqual({
      ...HALL_MADE,
      boxcutter: { pitch: "a cardboard box", status: "ready", updatedAt: NOW.toISOString() },
      "money-crew": { pitch: "a safe", status: "ready", updatedAt: NOW.toISOString() },
    });
    expect(existsSync(join(data, "objects.lock"))).toBe(false);
  });

  it("picks a saved Meshy task back up after a restart instead of paying for a new one", async () => {
    saveJobs({ boxcutter: { pitch: "a box", status: "making", updatedAt: "x", taskId: "task-9" } });
    const meshy = fakeMeshy([{ body: { id: "task-9", status: "SUCCEEDED", output: { model_urls: { glb: "https://assets.meshy.ai/9.glb" } } } }, { bytes: "raw" }]);
    await runObjectBuilds(data, doors(meshy.fetch));
    expect(meshy.calls.map(({ method }) => method)).toEqual(["GET", "GET"]);
    expect(readObjectJobs(data).boxcutter?.status).toBe("ready");
  });

  it("finishes a cleanup that a restart cut short without calling Meshy", async () => {
    saveJobs({ boxcutter: { pitch: "a box", status: "cleaning", updatedAt: "x", taskId: "task-9" } });
    mkdirSync(join(data, "objects"));
    writeFileSync(join(data, "objects", "boxcutter.raw.glb"), "raw");
    const meshy = fakeMeshy([]);
    await runObjectBuilds(data, doors(meshy.fetch));
    expect(meshy.calls).toEqual([]);
    expect(readObjectJobs(data).boxcutter?.status).toBe("ready");
  });

  it("marks a failed Meshy task failed with its reason, and forgets the task so a retry starts fresh", async () => {
    saveJobs({ boxcutter: { pitch: "a box", status: "queued", updatedAt: "x" } });
    const meshy = fakeMeshy([{ status: 202, body: { id: "task-1" } }, { body: { id: "task-1", status: "FAILED", task_error: { message: "prompt blocked" } } }]);
    await runObjectBuilds(data, doors(meshy.fetch));
    expect(readObjectJobs(data).boxcutter).toEqual({ pitch: "a box", status: "failed", error: "Meshy failed the task: prompt blocked", updatedAt: NOW.toISOString() });
    expect(queueObjectBuild(data, "boxcutter", NOW).status).toBe("queued");
  });

  it("keeps a refused request's reason without the key in it", async () => {
    saveJobs({ boxcutter: { pitch: "a box", status: "queued", updatedAt: "x" } });
    const meshy = fakeMeshy([{ status: 402, body: { type: "payment_required", code: "insufficient_credits", message: "Not enough credits." } }]);
    await runObjectBuilds(data, doors(meshy.fetch));
    const job = readObjectJobs(data).boxcutter;
    expect(job?.error).toBe("Meshy answered 402 insufficient_credits: Not enough credits.");
    expect(readFileSync(join(data, OBJECTS_FILE), "utf8")).not.toContain(KEY);
  });

  it("keeps the task when the cleanup fails, so a retry only cleans again", async () => {
    saveJobs({ boxcutter: { pitch: "a box", status: "queued", updatedAt: "x" } });
    const meshy = fakeMeshy([{ status: 202, body: { id: "task-1" } }, { body: { id: "task-1", status: "SUCCEEDED", output: { model_urls: { glb: "https://a/1.glb" } } } }, { bytes: "raw" }]);
    const broken = { ...doors(meshy.fetch), clean: async () => Promise.reject(new Error("Blender's cleanup stopped (1)")) };
    await runObjectBuilds(data, broken);
    expect(readObjectJobs(data).boxcutter).toMatchObject({ status: "failed", taskId: "task-1", error: "Blender's cleanup stopped (1)" });
  });

  it("leaves the queue alone while another live process is building", async () => {
    saveJobs({ boxcutter: { pitch: "a box", status: "queued", updatedAt: "x" } });
    writeFileSync(join(data, "objects.lock"), "999999");
    const meshy = fakeMeshy([]);
    await runObjectBuilds(data, { ...doors(meshy.fetch), isAlive: () => true });
    expect(meshy.calls).toEqual([]);
    expect(readObjectJobs(data).boxcutter?.status).toBe("queued");
  });

  it("runs one build at a time even when asked twice at once", async () => {
    saveJobs({ boxcutter: { pitch: "a box", status: "queued", updatedAt: "x" } });
    const meshy = fakeMeshy([{ status: 202, body: { id: "task-1" } }, { body: { id: "task-1", status: "SUCCEEDED", output: { model_urls: { glb: "https://a/1.glb" } } } }, { bytes: "raw" }]);
    await Promise.all([runObjectBuilds(data, doors(meshy.fetch)), runObjectBuilds(data, doors(meshy.fetch))]);
    expect(meshy.calls.filter(({ method }) => method === "POST")).toHaveLength(1);
  });
});

describe("the Meshy client", () => {
  it("starts image to 3D with the image and PBR textures", async () => {
    const meshy = fakeMeshy([{ status: 202, body: { id: "img-1", status: "PENDING" } }]);
    expect(await startImageTo3d({ key: KEY, fetch: meshy.fetch, sleep: async () => {} }, "data:image/png;base64,AAAA")).toBe("img-1");
    expect(meshy.calls[0]).toMatchObject({ url: `${MESHY_API}/image-to-3d`, method: "POST", body: { image_url: "data:image/png;base64,AAAA", enable_pbr: true } });
  });

  it("backs off between polls and gives up after the longest wait", async () => {
    const pending = { body: { id: "t", status: "IN_PROGRESS" } };
    const meshy = fakeMeshy([pending, pending, pending, pending]);
    const waits: number[] = [];
    await expect(waitForModel({ key: KEY, fetch: meshy.fetch, sleep: async (ms) => void waits.push(ms) }, "t", 20_000)).rejects.toThrow(/still making it/);
    expect(waits).toEqual([7_500, 11_250, 16_875]);
  });
});

describe("the Meshy key", () => {
  it("comes from the environment first, else only the Meshy line of the hub's .env, else nothing", () => {
    const folder = mkdtempSync(join(tmpdir(), "meshy-key-"));
    const file = join(folder, ".env");
    writeFileSync(file, 'OTHER_SECRET=nope\nexport MESHY_API_KEY="msy_from_file"\n');
    expect(meshyKeyOf({ MESHY_API_KEY: "msy_from_env", HUB_ENV_FILE: file })).toBe("msy_from_env");
    expect(meshyKeyOf({ HUB_ENV_FILE: file })).toBe("msy_from_file");
    expect(meshyKeyOf({ HUB_ENV_FILE: join(folder, "missing") })).toBeNull();
    writeFileSync(file, "OTHER_SECRET=nope\n");
    expect(meshyKeyOf({ HUB_ENV_FILE: file })).toBeNull();
    rmSync(folder, { recursive: true, force: true });
  });
});
