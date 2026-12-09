// A stand-in for a project's `hub:decide` command: the first argument picks
// what it does, and the owner's pick comes as one JSON line on its input.
import { readFileSync } from "node:fs";

const mode = process.argv[2];
const pick = JSON.parse(readFileSync(0, "utf8"));
if (mode === "args") {
  console.log(JSON.stringify({ accepted: false, reason: `Arguments: ${JSON.stringify(process.argv.slice(3))}` }));
  process.exit(0);
}
if (mode === "env") {
  console.log(JSON.stringify({ accepted: false, reason: `Settings: ${Object.keys(process.env).sort().join(",")}` }));
  process.exit(0);
}
const answers = {
  yes: { accepted: true, reason: "Moved to To apply" },
  no: { accepted: false, reason: `Can't take ${pick.choice} on ${pick.id} with note ${JSON.stringify(pick.note)}` },
  junk: "Done!",
};
if (mode === "fail") process.exit(1);
if (mode === "sleep") setTimeout(() => {}, 10_000);
else console.log(typeof answers[mode] === "string" ? answers[mode] : JSON.stringify(answers[mode]));
