import { spawn } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { APPROVED_PITCHES, approveAgentBody, changeJob, isCrewAgent, isObjectName, objectFileOf, pitchObject, queueAgentBody, queueAllAgentBodies, queueObjectBuild, readObjectJobs, type BodyAnswer } from "../../lib/hub/object-build";
import { runObjectBuilds } from "./object-builder";
import { hubDatabasePath } from "../../lib/hub/running";

// npm run hub:object -- pitch <project> "<text>" | build <project> | body <agent> [--again] | body --all | approve <agent> | model <project> | model --all | status
const dataFolder = dirname(hubDatabasePath());
const [command = "", project = "", ...words] = process.argv.slice(2);
const USAGE = 'Use: hub:object -- pitch <project> "<text>" | build <project> | body <agent> [--again] | body --all | approve <agent> | model <project> | model --all | status';

/** The objects scripts/blender/model-object.py knows how to make, with words for any that has no approved pitch yet. */
const MODELLED: Readonly<Record<string, string>> = {
  hall: "a round meeting table",
  classroom: "a one-room schoolhouse with a bell cupola and a chalk board by the door",
  boxcutter: "a cardboard box, flap slightly open",
  "money-crew": "a small heavy steel safe, door cracked, warm light inside",
  "content-pipeline": "a film clapperboard",
};
const MODEL_SCRIPT = join(import.meta.dirname, "..", "blender", "model-object.py");
const MODEL_TIMEOUT_MS = 5 * 60_000;

function blenderProgram(): string {
  const homebrew = "/opt/homebrew/bin/blender";
  return process.env.BLENDER ?? (existsSync(homebrew) ? homebrew : "blender");
}

function runModelScript(name: string, out: string): Promise<void> {
  return new Promise((done, fail) => {
    const blender = spawn(blenderProgram(), ["--background", "--factory-startup", "--python-exit-code", "1", "--python", MODEL_SCRIPT, "--", name, out], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: MODEL_TIMEOUT_MS,
    });
    let said = "";
    blender.stderr.on("data", (part: Buffer) => (said = `${said}${part.toString()}`.slice(-600)));
    blender.on("error", fail);
    blender.on("close", (code) => (code === 0 && existsSync(out) ? done() : fail(new Error(`Blender couldn't model ${name} (${code ?? "timed out"}): ${said.trim().split("\n").at(-1) ?? ""}`))));
  });
}

/** Models the object in Blender, swaps it in whole (the stage never sees half a file), and marks its job ready. */
async function modelObject(name: string): Promise<void> {
  const file = objectFileOf(dataFolder, name);
  const fresh = join(dirname(file), `${name}.${process.pid}.model.glb`);
  mkdirSync(dirname(file), { recursive: true });
  try {
    await runModelScript(name, fresh);
    renameSync(fresh, file);
  } finally {
    rmSync(fresh, { force: true });
  }
  const pitch = readObjectJobs(dataFolder)[name]?.pitch ?? APPROVED_PITCHES[name] ?? MODELLED[name] ?? null;
  changeJob(dataFolder, name, { pitch, status: "ready", error: undefined, taskId: undefined }, new Date());
}

async function model(name: string): Promise<string> {
  const names = name === "--all" ? Object.keys(MODELLED) : [name];
  if (!names.every((each) => Object.hasOwn(MODELLED, each))) return `${name || "That"} isn't one Blender can model; it knows ${Object.keys(MODELLED).join(", ")}.`;
  for (const each of names) await modelObject(each);
  return statusLines().join("\n");
}

function statusLines(): string[] {
  return Object.entries(readObjectJobs(dataFolder)).map(([name, job]) => {
    const source = job.agent !== undefined ? ` | from ${job.agent}'s frame${job.approved ? ", approved" : ""}` : job.pitch === null ? "" : ` | ${job.pitch}`;
    return `${name}: ${job.status}${job.error === undefined ? "" : ` (${job.error})`}${source}`;
  });
}

async function bodies(answer: BodyAnswer): Promise<string> {
  if ("refused" in answer) return answer.refused;
  if ("approved" in answer) return `${answer.approved} is approved. Make the rest with: npm run hub:object -- body --all`;
  if (answer.queued.length === 0) return "Every body is already made.";
  await runObjectBuilds(dataFolder);
  return statusLines().join("\n");
}

async function main(): Promise<string> {
  if (command === "status") return statusLines().join("\n") || "No objects yet.";
  if (command === "model") return model(project);
  if (command === "body" && project === "--all") return bodies(queueAllAgentBodies(dataFolder));
  if (command === "body" || command === "approve") {
    if (!isCrewAgent(project)) return `${project || "That"} isn't one of the crew. ${USAGE}`;
    return bodies(command === "body" ? queueAgentBody(dataFolder, project, words.includes("--again")) : approveAgentBody(dataFolder, project));
  }
  if ((command !== "pitch" && command !== "build") || !isObjectName(project)) return USAGE;
  if (command === "pitch") {
    const pitch = words.join(" ").trim();
    if (pitch === "") return "The pitch is empty.";
    pitchObject(dataFolder, project, pitch);
    return `${project} is pitched. Make it with: npm run hub:object -- build ${project}`;
  }
  const job = queueObjectBuild(dataFolder, project);
  if (job.agent !== undefined) return `${project} is an agent body: npm run hub:object -- body ${job.agent}`;
  if (job.status === "needs-pitch") return `${project} needs a pitch first: npm run hub:object -- pitch ${project} "<text>"`;
  if (job.status === "ready") return `${project} is already made (${objectFileOf(dataFolder, project)}). Pitch it again to remake it.`;
  await runObjectBuilds(dataFolder);
  return statusLines().join("\n");
}

main().then(
  (said) => console.log(said),
  (problem: unknown) => {
    console.error(problem instanceof Error ? problem.message : String(problem));
    process.exitCode = 1;
  },
);
