import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Each ring project's 3D object, made hands-off: Meshy makes it, Blender cleans it (Stage 5, step 151). */
export const OBJECTS_FILE = "objects.json";
export const OBJECTS_FOLDER = "objects";
const LOCK_FILE = "objects.lock";

export const MESHY_API = "https://api.meshy.ai/openapi/v2";
export const MESHY_KEY_VARIABLE = "MESHY_API_KEY";

export const OBJECT_STATUSES = ["needs-pitch", "waiting-for-key", "queued", "making", "cleaning", "ready", "failed"] as const;
export type ObjectStatus = (typeof OBJECT_STATUSES)[number];
/** taskId is kept until the object is ready, so a restart picks the same Meshy task back up instead of paying for a new one. */
export type ObjectJob = { pitch: string | null; status: ObjectStatus; error?: string; updatedAt: string; taskId?: string };
export type ObjectJobs = Record<string, ObjectJob>;

/** Keani's approved pitches for the starting ring. */
export const APPROVED_PITCHES: Readonly<Record<string, string>> = {
  boxcutter: "a cardboard box, flap slightly open",
  "money-crew": "a small heavy steel safe, door cracked, warm light inside",
  "content-pipeline": "a film clapperboard",
};

const LOOK = "Matte, premium materials, realistic product render, no cartoon style, no glow.";
const MAX_WAIT_MS = 60 * 60_000;
const LONGEST_POLL_MS = 60_000;
const CLEAN_TIMEOUT_MS = 10 * 60_000;

/** Project names become file names, so only plain ones pass: no dots, slashes or spaces. */
export function isObjectName(project: string): boolean {
  return /^[A-Za-z0-9][\w-]{0,99}$/.test(project);
}

export function objectFileOf(dataFolder: string, project: string): string {
  return join(dataFolder, OBJECTS_FOLDER, `${project}.glb`);
}

function jobsFileOf(dataFolder: string): string {
  return join(dataFolder, OBJECTS_FILE);
}

function jobFrom(saved: unknown): ObjectJob | null {
  if (typeof saved !== "object" || saved === null) return null;
  const { pitch, status, error, updatedAt, taskId } = saved as Record<string, unknown>;
  if (!(OBJECT_STATUSES as readonly unknown[]).includes(status) || typeof updatedAt !== "string") return null;
  return {
    pitch: typeof pitch === "string" && pitch.trim() !== "" ? pitch : null,
    status: status as ObjectStatus,
    ...(typeof error === "string" ? { error } : {}),
    updatedAt,
    ...(typeof taskId === "string" ? { taskId } : {}),
  };
}

/** The saved jobs; before any are saved, the approved pitches wait in the queue. */
export function readObjectJobs(dataFolder: string, now: Date = new Date()): ObjectJobs {
  const file = jobsFileOf(dataFolder);
  if (!existsSync(file)) {
    return Object.fromEntries(Object.entries(APPROVED_PITCHES).map(([project, pitch]) => [project, { pitch, status: "queued", updatedAt: now.toISOString() }]));
  }
  try {
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof saved !== "object" || saved === null) return {};
    return Object.fromEntries(
      Object.entries(saved).flatMap(([project, entry]) => {
        const job = jobFrom(entry);
        return job !== null && isObjectName(project) ? [[project, job]] : [];
      }),
    );
  } catch {
    // A torn file starts over empty rather than rebuilding everything Keani already paid for.
    return {};
  }
}

function writeObjectJobs(dataFolder: string, jobs: ObjectJobs): void {
  mkdirSync(dataFolder, { recursive: true });
  const file = jobsFileOf(dataFolder);
  const fresh = `${file}.${process.pid}.tmp`;
  writeFileSync(fresh, `${JSON.stringify(jobs, null, 2)}\n`);
  renameSync(fresh, file);
}

function changeJob(dataFolder: string, project: string, change: Partial<ObjectJob>, now: Date): ObjectJob {
  const jobs = readObjectJobs(dataFolder, now);
  const job: ObjectJob = { ...(jobs[project] ?? { pitch: null, status: "needs-pitch" }), ...change, updatedAt: now.toISOString() };
  writeObjectJobs(dataFolder, { ...jobs, [project]: job });
  return job;
}

export function objectBuildOf(dataFolder: string, project: string): ObjectStatus | null {
  return readObjectJobs(dataFolder)[project]?.status ?? null;
}

/** A new pitch means a new object: it goes back in the queue even if one was made before. */
export function pitchObject(dataFolder: string, project: string, pitch: string, now: Date = new Date()): ObjectJob {
  return changeJob(dataFolder, project, { pitch: pitch.trim(), status: "queued", error: undefined, taskId: undefined }, now);
}

/** Puts a project's object in the queue; one already made or underway is left alone. */
export function queueObjectBuild(dataFolder: string, project: string, now: Date = new Date()): ObjectJob {
  const job = readObjectJobs(dataFolder, now)[project];
  if (job?.pitch == null) return changeJob(dataFolder, project, { pitch: null, status: "needs-pitch" }, now);
  if (job.status === "failed") return changeJob(dataFolder, project, { status: "queued", error: undefined }, now);
  return job;
}

// ---- Meshy ----

export type Meshy = { key: string; fetch: typeof fetch; sleep: (ms: number) => Promise<void> };

/** A Meshy task that ended without a model: its id is dropped so a retry starts a fresh task. */
export class MeshyTaskFailed extends Error {}

type MeshyTask = { id?: unknown; status?: unknown; output?: { model_urls?: { glb?: unknown } } | null; task_error?: { message?: unknown } | null };

async function meshyCall(meshy: Meshy, method: "GET" | "POST", path: string, body?: unknown): Promise<{ task: MeshyTask; retryAfterMs: number | null }> {
  const response = await meshy.fetch(`${MESHY_API}${path}`, {
    method,
    headers: { authorization: `Bearer ${meshy.key}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const read: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { code, message } = (read ?? {}) as { code?: unknown; message?: unknown };
    throw new Error(`Meshy answered ${response.status}${typeof code === "string" ? ` ${code}` : ""}${typeof message === "string" ? `: ${message}` : ""}`);
  }
  const seconds = Number(response.headers.get("retry-after"));
  return { task: (read ?? {}) as MeshyTask, retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null };
}

function taskIdOf(task: MeshyTask): string {
  if (typeof task.id !== "string" || task.id === "") throw new Error("Meshy made a task without an id.");
  return task.id;
}

/** Text to 3D in one task: the mesh, then PBR textures. Meshy's older preview-then-refine pair stops working March 2027. */
export async function startTextTo3d(meshy: Meshy, pitch: string): Promise<string> {
  const { task } = await meshyCall(meshy, "POST", "/text-to-3d", {
    prompt: `${pitch}. ${LOOK}`.slice(0, 800),
    texture_model: "meshy-7",
    enable_pbr: true,
    texture_prompt: LOOK,
    should_remesh: true,
    topology: "triangle",
    target_polycount: 30000,
  });
  return taskIdOf(task);
}

/** Image to 3D (for agent bodies later): `imageUrl` is a public URL or a data: URI. */
export async function startImageTo3d(meshy: Meshy, imageUrl: string): Promise<string> {
  const { task } = await meshyCall(meshy, "POST", "/image-to-3d", { image_url: imageUrl, texture_model: "meshy-7", enable_pbr: true });
  return taskIdOf(task);
}

/** Polls the task until it ends, honoring Retry-After and backing off; answers the GLB's download link. */
export async function waitForModel(meshy: Meshy, taskId: string, maxWaitMs: number = MAX_WAIT_MS): Promise<string> {
  let waited = 0;
  let pause = 5_000;
  for (;;) {
    const { task, retryAfterMs } = await meshyCall(meshy, "GET", `/tasks/${encodeURIComponent(taskId)}`);
    if (task.status === "SUCCEEDED") {
      const glb = task.output?.model_urls?.glb;
      if (typeof glb !== "string") throw new MeshyTaskFailed("Meshy finished without a GLB.");
      return glb;
    }
    if (task.status === "FAILED" || task.status === "CANCELED") {
      const message = task.task_error?.message;
      throw new MeshyTaskFailed(`Meshy ${String(task.status).toLowerCase()} the task${typeof message === "string" ? `: ${message}` : "."}`);
    }
    if (waited >= maxWaitMs) throw new Error("Meshy is still making it after an hour; building again picks the same task back up.");
    pause = Math.max(retryAfterMs ?? 0, Math.min(pause * 1.5, LONGEST_POLL_MS));
    await meshy.sleep(pause);
    waited += pause;
  }
}

/** The link is signed, so the key never goes with it. */
export async function downloadModel(meshy: Pick<Meshy, "fetch">, url: string, file: string): Promise<void> {
  const response = await meshy.fetch(url);
  if (!response.ok) throw new Error(`The model download answered ${response.status}.`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}

// ---- The queue ----

export type BuildDoors = {
  fetch: typeof fetch;
  environment: Record<string, string | undefined>;
  /** Turns Meshy's raw GLB into the cleaned one (scripts/blender/clean-object.py). */
  clean: (rawFile: string, cleanFile: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  isAlive: (pid: number) => boolean;
};

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (problem) {
    return (problem as NodeJS.ErrnoException).code === "EPERM";
  }
}

function blenderProgram(environment: Record<string, string | undefined>): string {
  const homebrew = "/opt/homebrew/bin/blender";
  return environment.BLENDER ?? (existsSync(homebrew) ? homebrew : "blender");
}

export const CLEAN_SCRIPT = join(import.meta.dirname, "..", "..", "scripts", "blender", "clean-object.py");

export function blenderClean(environment: Record<string, string | undefined> = process.env): BuildDoors["clean"] {
  return (rawFile, cleanFile) =>
    new Promise((done, fail) => {
      const blender = spawn(blenderProgram(environment), ["--background", "--factory-startup", "--python-exit-code", "1", "--python", CLEAN_SCRIPT, "--", rawFile, cleanFile], {
        stdio: ["ignore", "ignore", "pipe"],
        timeout: CLEAN_TIMEOUT_MS,
      });
      let said = "";
      blender.stderr.on("data", (part: Buffer) => (said = `${said}${part.toString()}`.slice(-600)));
      blender.on("error", fail);
      blender.on("close", (code) => (code === 0 && existsSync(cleanFile) ? done() : fail(new Error(`Blender's cleanup stopped (${code ?? "timed out"}): ${said.trim().split("\n").at(-1) ?? ""}`))));
    });
}

export function hubBuildDoors(environment: Record<string, string | undefined> = process.env): BuildDoors {
  return { fetch, environment, clean: blenderClean(environment), sleep: (ms) => new Promise((done) => setTimeout(done, ms)), now: () => new Date(), isAlive: processIsAlive };
}

/** launchd hands the hub only PATH, so the installed hub points HUB_ENV_FILE at the repo's .env and only the Meshy key is taken from it. */
export function meshyKeyOf(environment: Record<string, string | undefined>): string | null {
  const key = environment[MESHY_KEY_VARIABLE]?.trim() || meshyKeyInFile(environment.HUB_ENV_FILE);
  return key === undefined || key === "" ? null : key;
}

function meshyKeyInFile(file: string | undefined): string | undefined {
  if (file === undefined || file === "") return undefined;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  for (const line of text.split(/\r?\n/)) {
    const found = new RegExp(`^\\s*(?:export\\s+)?${MESHY_KEY_VARIABLE}\\s*=\\s*(.*?)\\s*$`).exec(line);
    if (found !== null) return found[1].replace(/^(["'])(.*)\1$/, "$2").trim();
  }
  return undefined;
}

/** One builder per data folder across processes, so the hub and the CLI never make the same object twice. */
function takeLock(dataFolder: string, isAlive: (pid: number) => boolean): boolean {
  mkdirSync(dataFolder, { recursive: true });
  const lock = join(dataFolder, LOCK_FILE);
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
    return true;
  } catch {
    const holder = Number(readFileSync(lock, "utf8"));
    if (holder !== process.pid && Number.isInteger(holder) && holder > 0 && isAlive(holder)) return false;
    writeFileSync(lock, String(process.pid));
    return true;
  }
}

function releaseLock(dataFolder: string): void {
  const lock = join(dataFolder, LOCK_FILE);
  if (existsSync(lock) && readFileSync(lock, "utf8") === String(process.pid)) rmSync(lock);
}

const RUNNABLE: ReadonlySet<ObjectStatus> = new Set(["queued", "making", "cleaning"]);
const buildingIn = new Set<string>();

async function buildOne(dataFolder: string, project: string, job: ObjectJob, doors: BuildDoors): Promise<void> {
  const change = (update: Partial<ObjectJob>) => changeJob(dataFolder, project, update, doors.now());
  const rawFile = join(dataFolder, OBJECTS_FOLDER, `${project}.raw.glb`);
  try {
    if (job.status !== "cleaning" || !existsSync(rawFile)) {
      if (job.pitch === null) return void change({ status: "needs-pitch" });
      const key = meshyKeyOf(doors.environment);
      if (key === null) return void change({ status: "waiting-for-key" });
      const meshy: Meshy = { key, fetch: doors.fetch, sleep: doors.sleep };
      change({ status: "making", error: undefined });
      const taskId = job.taskId ?? (await startTextTo3d(meshy, job.pitch));
      change({ taskId });
      await downloadModel(meshy, await waitForModel(meshy, taskId), rawFile);
    }
    change({ status: "cleaning" });
    const cleanFile = objectFileOf(dataFolder, project);
    const fresh = `${cleanFile}.${process.pid}.tmp.glb`;
    await doors.clean(rawFile, fresh);
    renameSync(fresh, cleanFile);
    rmSync(rawFile, { force: true });
    change({ status: "ready", taskId: undefined, error: undefined });
  } catch (problem) {
    const error = problem instanceof Error ? problem.message : String(problem);
    change({ status: "failed", error, ...(problem instanceof MeshyTaskFailed ? { taskId: undefined } : {}) });
  }
}

/** Builds every queued object, one at a time. Safe to call often: a second call while one runs does nothing. */
export async function runObjectBuilds(dataFolder: string, doors: BuildDoors = hubBuildDoors()): Promise<void> {
  if (buildingIn.has(dataFolder) || !takeLock(dataFolder, doors.isAlive)) return;
  buildingIn.add(dataFolder);
  try {
    if (meshyKeyOf(doors.environment) !== null) {
      for (const [project, job] of Object.entries(readObjectJobs(dataFolder, doors.now()))) {
        if (job.status === "waiting-for-key") changeJob(dataFolder, project, { status: "queued" }, doors.now());
      }
    }
    for (;;) {
      const next = Object.entries(readObjectJobs(dataFolder, doors.now())).find(([, job]) => RUNNABLE.has(job.status));
      if (next === undefined) break;
      await buildOne(dataFolder, next[0], next[1], doors);
    }
  } finally {
    buildingIn.delete(dataFolder);
    releaseLock(dataFolder);
  }
}

/** Starts the queue in the background; a request never waits on it. */
export function startObjectBuilds(dataFolder: string, doors?: BuildDoors): void {
  runObjectBuilds(dataFolder, doors).catch((problem: unknown) => console.error(`object builds: ${problem instanceof Error ? problem.message : String(problem)}`));
}
