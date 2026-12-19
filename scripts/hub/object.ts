import { dirname } from "node:path";
import { approveAgentBody, isCrewAgent, isObjectName, objectFileOf, pitchObject, queueAgentBody, queueAllAgentBodies, queueObjectBuild, readObjectJobs, type BodyAnswer } from "../../lib/hub/object-build";
import { runObjectBuilds } from "./object-builder";
import { hubDatabasePath } from "../../lib/hub/running";

// npm run hub:object -- pitch <project> "<text>" | build <project> | body <agent> [--again] | body --all | approve <agent> | status
const dataFolder = dirname(hubDatabasePath());
const [command = "", project = "", ...words] = process.argv.slice(2);
const USAGE = 'Use: hub:object -- pitch <project> "<text>" | build <project> | body <agent> [--again] | body --all | approve <agent> | status';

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
