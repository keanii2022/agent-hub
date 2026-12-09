// Adds a house to the village: asks for the project's folder, its name, its
// sign style and any more folders that count as it, then writes that one
// entry into config/houses.ts. Run it with `npm run house:add`. The project's
// folders are only named in the list, never opened or written (H3).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { houses } from "../../config/houses";
import { fullFolder } from "../../lib/feed/translators/house-folders";
import { signStyleNames } from "../../lib/village/houses/signs";
import { HouseListError, projectNameOf, signStyleOf, withHouseAdded, type NewHouse } from "./list-entry";

// Another list file can be named after the command; the tests use a copy.
const HOUSE_LIST = process.argv[2] ?? fileURLToPath(new URL("../../config/houses.ts", import.meta.url));

// Read through one line queue rather than `question()`, which drops answers
// that arrive before it is asked, as piped answers do.
const typed = createInterface({ input: process.stdin });
const answers = typed[Symbol.asyncIterator]();

async function ask(question: string): Promise<string> {
  process.stdout.write(question);
  const next = await answers.next();
  if (next.done) throw new HouseListError("The questions ended before every answer was given. Nothing was written.");
  return next.value;
}

async function askUntil<T>(question: string, read: (answer: string) => T | null, why: string): Promise<T> {
  for (;;) {
    const chosen = read(await ask(question));
    if (chosen !== null) return chosen;
    console.log(why);
  }
}

async function askNewHouse(): Promise<NewHouse> {
  const folder = await askUntil(
    "The project's folder: ",
    (answer) => {
      const folder = answer.trim();
      return folder !== "" && existsSync(fullFolder(folder)) ? folder : null;
    },
    "That folder isn't there. Type the full path, or start it with ~/.",
  );
  const folderName = projectNameOf({ folder, project: "" });
  const project = projectNameOf({ folder, project: await ask(`Its name (Enter for ${folderName}): `) });
  console.log(signStyleNames.map((name, index) => `  ${index + 1}. ${name}`).join("\n"));
  const sign = await askUntil("Its sign style (number or name): ", signStyleOf, "Pick one of the sign styles above.");
  const extra = await ask("More folders that count as it, split by commas (Enter for none): ");
  const extraFolders = extra.split(",").map((folder) => folder.trim()).filter((folder) => folder !== "");
  return { folder, project, sign, extraFolders };
}

try {
  const house = await askNewHouse();
  const taken = houses.flatMap((entry) => ("forSale" in entry ? [] : [entry.project]));
  writeFileSync(HOUSE_LIST, withHouseAdded(readFileSync(HOUSE_LIST, "utf8"), house, taken));
  console.log(`Added ${house.project} to the house list. It shows in the village on the next start.`);
} catch (problem) {
  console.error(problem instanceof HouseListError ? problem.message : String(problem));
  process.exitCode = 1;
} finally {
  typed.close();
}
