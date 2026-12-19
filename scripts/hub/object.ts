import { dirname } from "node:path";
import { isObjectName, objectFileOf, pitchObject, queueObjectBuild, readObjectJobs, runObjectBuilds } from "../../lib/hub/object-build";
import { hubDatabasePath } from "../../lib/hub/running";

// npm run hub:object -- pitch <project> "<text>" | build <project> | status
const dataFolder = dirname(hubDatabasePath());
const [command = "", project = "", ...words] = process.argv.slice(2);

function statusLines(): string[] {
  return Object.entries(readObjectJobs(dataFolder)).map(([name, job]) => `${name}: ${job.status}${job.error === undefined ? "" : ` (${job.error})`}${job.pitch === null ? "" : ` | ${job.pitch}`}`);
}

async function main(): Promise<string> {
  if (command === "status") return statusLines().join("\n") || "No objects yet.";
  if ((command !== "pitch" && command !== "build") || !isObjectName(project)) return 'Use: hub:object -- pitch <project> "<text>" | build <project> | status';
  if (command === "pitch") {
    const pitch = words.join(" ").trim();
    if (pitch === "") return "The pitch is empty.";
    pitchObject(dataFolder, project, pitch);
    return `${project} is pitched. Make it with: npm run hub:object -- build ${project}`;
  }
  const job = queueObjectBuild(dataFolder, project);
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
