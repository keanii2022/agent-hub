import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Each ring project's 3D object, made hands-off: Meshy makes it, Blender cleans it (Stage 5, step 151). */
export const OBJECTS_FILE = "objects.json";
export const OBJECTS_FOLDER = "objects";
export const LOCK_FILE = "objects.lock";


export const OBJECT_STATUSES = ["needs-pitch", "waiting-for-key", "queued", "making", "cleaning", "ready", "failed"] as const;
export type ObjectStatus = (typeof OBJECT_STATUSES)[number];
/**
 * taskId is kept until the object is ready, so a restart picks the same Meshy task back up instead of paying for a new one.
 * A job with an agent is that agent's body, made from its frame instead of a pitch; approved marks the one Keani checked.
 */
export type ObjectJob = { pitch: string | null; status: ObjectStatus; error?: string; updatedAt: string; taskId?: string; agent?: CrewAgent; approved?: true };
export type ObjectJobs = Record<string, ObjectJob>;

/** The hall's table in the middle of the crew ring: built like a ring project, but always there (step 163). */
export const HALL_OBJECT = "hall";

/** Keani's approved pitches for the starting ring, and the hall's table. */
export const APPROVED_PITCHES: Readonly<Record<string, string>> = {
  boxcutter: "a cardboard box, flap slightly open",
  "money-crew": "a small heavy steel safe, door cracked, warm light inside",
  "content-pipeline": "a film clapperboard",
  [HALL_OBJECT]: "a round meeting table, dark smoked glass top, single pedestal, modern",
};

export const CREW_AGENTS = ["benjamin", "big-bro", "carmina", "hexx", "jig", "mars", "maya", "mello", "neo", "sora"] as const;
export type CrewAgent = (typeof CREW_AGENTS)[number];
/** Sora's body is made and checked before the rest are allowed to go (step 152). */
export const FIRST_BODY: CrewAgent = "sora";
export const AGENT_FRAMES_FOLDER = join(import.meta.dirname, "..", "..", "art", "agent-frames");


/** Project names become file names, so only plain ones pass: no dots, slashes or spaces. */
export function isObjectName(project: string): boolean {
  return /^[A-Za-z0-9][\w-]{0,99}$/.test(project);
}

export function isCrewAgent(name: string): name is CrewAgent {
  return (CREW_AGENTS as readonly string[]).includes(name);
}

export function bodyNameOf(agent: CrewAgent): string {
  return `agent-${agent}`;
}

export function isBodyName(name: string): boolean {
  return name.startsWith("agent-") && isCrewAgent(name.slice("agent-".length));
}

export function frameFileOf(agent: CrewAgent): string {
  return join(AGENT_FRAMES_FOLDER, `${agent}.png`);
}

export function objectFileOf(dataFolder: string, project: string): string {
  return join(dataFolder, OBJECTS_FOLDER, `${project}.glb`);
}

export function jobsFileOf(dataFolder: string): string {
  return join(dataFolder, OBJECTS_FILE);
}

function jobFrom(saved: unknown): ObjectJob | null {
  if (typeof saved !== "object" || saved === null) return null;
  const { pitch, status, error, updatedAt, taskId, agent, approved } = saved as Record<string, unknown>;
  if (!(OBJECT_STATUSES as readonly unknown[]).includes(status) || typeof updatedAt !== "string") return null;
  return {
    pitch: typeof pitch === "string" && pitch.trim() !== "" ? pitch : null,
    status: status as ObjectStatus,
    ...(typeof error === "string" ? { error } : {}),
    updatedAt,
    ...(typeof taskId === "string" ? { taskId } : {}),
    ...(typeof agent === "string" && isCrewAgent(agent) ? { agent } : {}),
    ...(approved === true ? { approved } : {}),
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
    const jobs: ObjectJobs = Object.fromEntries(
      Object.entries(saved).flatMap(([project, entry]) => {
        const job = jobFrom(entry);
        return job !== null && isObjectName(project) ? [[project, job]] : [];
      }),
    );
    return withHallTable(dataFolder, jobs, now);
  } catch {
    // A torn file starts over empty rather than rebuilding everything Keani already paid for.
    return {};
  }
}

/** A jobs file from before the hall had a table still gets one queued; a table already made counts as ready. */
function withHallTable(dataFolder: string, jobs: ObjectJobs, now: Date): ObjectJobs {
  if (jobs[HALL_OBJECT] !== undefined) return jobs;
  const status: ObjectStatus = existsSync(objectFileOf(dataFolder, HALL_OBJECT)) ? "ready" : "queued";
  return { ...jobs, [HALL_OBJECT]: { pitch: APPROVED_PITCHES[HALL_OBJECT] ?? null, status, updatedAt: now.toISOString() } };
}

export function writeObjectJobs(dataFolder: string, jobs: ObjectJobs): void {
  mkdirSync(dataFolder, { recursive: true });
  const file = jobsFileOf(dataFolder);
  const fresh = `${file}.${process.pid}.tmp`;
  writeFileSync(fresh, `${JSON.stringify(jobs, null, 2)}\n`);
  renameSync(fresh, file);
}

export function changeJob(dataFolder: string, project: string, change: Partial<ObjectJob>, now: Date): ObjectJob {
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
  if (isBodyName(project)) throw new Error(`${project} is an agent body; it's made from its frame with: hub:object -- body ${project.slice("agent-".length)}`);
  return changeJob(dataFolder, project, { pitch: pitch.trim(), status: "queued", error: undefined, taskId: undefined }, now);
}

/** Puts a project's object in the queue; one already made or underway is left alone, and so is every agent body. */
export function queueObjectBuild(dataFolder: string, project: string, now: Date = new Date()): ObjectJob {
  const job = readObjectJobs(dataFolder, now)[project];
  if (isBodyName(project)) return job ?? { pitch: null, status: "needs-pitch", updatedAt: now.toISOString() };
  if (job?.pitch == null) return changeJob(dataFolder, project, { pitch: null, status: "needs-pitch" }, now);
  if (job.status === "failed") return changeJob(dataFolder, project, { status: "queued", error: undefined }, now);
  return job;
}

// ---- Agent bodies: only ever queued by hand, Sora first ----

export type BodyAnswer = { queued: string[] } | { approved: string } | { refused: string };

const IN_LINE: ReadonlySet<ObjectStatus> = new Set(["queued", "making", "cleaning", "waiting-for-key"]);

/** Queues one agent's body. A made one is only remade when asked again, since each costs Meshy credits. */
export function queueAgentBody(dataFolder: string, agent: CrewAgent, again: boolean = false, now: Date = new Date()): BodyAnswer {
  const name = bodyNameOf(agent);
  const job = readObjectJobs(dataFolder, now)[name];
  if (job !== undefined && IN_LINE.has(job.status)) return { queued: [name] };
  if (job?.status === "ready" && !again) return { refused: `${name} is already made. Remake it with: hub:object -- body ${agent} --again` };
  changeJob(dataFolder, name, { agent, pitch: null, status: "queued", error: undefined, approved: undefined, ...(again ? { taskId: undefined } : {}) }, now);
  return { queued: [name] };
}

/** Queues every body still to make, but only once Keani has checked Sora's and approved it. */
export function queueAllAgentBodies(dataFolder: string, now: Date = new Date()): BodyAnswer {
  const jobs = readObjectJobs(dataFolder, now);
  if (jobs[bodyNameOf(FIRST_BODY)]?.approved !== true) {
    return { refused: `${FIRST_BODY} goes first: hub:object -- body ${FIRST_BODY}, check it, then hub:object -- approve ${FIRST_BODY}.` };
  }
  const queued = CREW_AGENTS.filter((agent) => jobs[bodyNameOf(agent)]?.status !== "ready").flatMap((agent) => {
    const answer = queueAgentBody(dataFolder, agent, false, now);
    return "queued" in answer ? answer.queued : [];
  });
  return { queued };
}

export function approveAgentBody(dataFolder: string, agent: CrewAgent, now: Date = new Date()): BodyAnswer {
  const name = bodyNameOf(agent);
  if (readObjectJobs(dataFolder, now)[name]?.status !== "ready") return { refused: `${name} isn't made yet, so there's nothing to approve.` };
  changeJob(dataFolder, name, { approved: true }, now);
  return { approved: name };
}

export type CrewBody = { agent: CrewAgent; body: string | null; frame: string };

/** Each agent's body address (null until made) and its frame picture, for the stage's crew ring. */
export function crewBodiesOf(dataFolder: string): CrewBody[] {
  return CREW_AGENTS.map((agent) => {
    const name = bodyNameOf(agent);
    return { agent, body: existsSync(objectFileOf(dataFolder, name)) ? `/api/objects/${name}.glb` : null, frame: `/api/crew-bodies/${agent}.png` };
  });
}

export function frameDataUriOf(agent: CrewAgent): string {
  const file = frameFileOf(agent);
  if (!existsSync(file)) throw new Error(`${agent} has no frame yet: npm run hub:agent-frames`);
  return `data:image/png;base64,${readFileSync(file).toString("base64")}`;
}
