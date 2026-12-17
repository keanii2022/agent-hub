// Reads the corner tag colors from the recorded screen (10 frames a second, one RGB pixel
// each on stdin) and prints each scene's start in ms, in scene order, as JSON.
import { readFileSync } from "node:fs";
const pixels = readFileSync(0);
const ids = JSON.parse(readFileSync(process.argv[2], "utf8")).map((scene) => scene.id);
const starts = [];
let expected = 0;
for (let frame = 0; frame * 3 + 2 < pixels.length && starts.length < ids.length; frame += 1) {
  const [r, g, b] = pixels.subarray(frame * 3, frame * 3 + 3);
  const strongest = Math.max(r, g, b);
  if (strongest < 140) continue;
  const color = strongest === r ? 0 : strongest === g ? 1 : 2;
  if (color === expected % 3 && [r, g, b].filter((value) => value > 110).length === 1) {
    starts.push({ id: ids[starts.length], at: frame * 100 });
    expected += 1;
  }
}
if (starts.length !== ids.length) {
  console.error(`found ${starts.length} of ${ids.length} scenes in the video`);
  process.exit(1);
}
console.log(JSON.stringify(starts));
