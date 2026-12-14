// `npm run money:setup`: makes the money crew's private folder (step 79), or
// tops it up. Only the engine file (hub/desk.mjs) is ever replaced; lanes,
// drafts, asks and the crew's notes are the crew's and the owner's, and are
// never overwritten. The folder lives outside this public repo on purpose:
// drafts, designs and sales numbers never come back in here.

import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { moneyFolderFrom, newLaneText } from "../../lib/money/lanes";
import { SHELF_PARTS, shelfFolderOf } from "../../lib/money/shelf";

const DESK_SOURCE = join(dirname(fileURLToPath(import.meta.url)), "desk.mjs");

export const MONEY_CLAUDE_MD = `# The money crew

This folder is the crew's shop floor: lanes of income ideas the crew moves
forward a little at a time, while Keani is at work. It is private. Nothing here
goes to GitHub, and nothing here goes public without Keani's own hands.

## How a run works
- One run moves ONE thing forward in ONE lane: the to-do the runner hands you.
- Tick it in the lane file ("- [x]"), add the next to-dos it uncovers, each as
  "- [ ] <who>: <what>" (who: maya, neo, mars, sora, hexx, jig, benjamin, keani).
- Work goes in drafts/<lane>/. Lanes go in lanes/<lane>.md.
- Anything for Keani goes in the lane's to-dos as "keani: ..." and as an ASK line.

## Who does what
- Maya: research. Every claim gets a source link.
- Neo and Mars: outline and draft books and guides.
- Sora: designs and covers, as written specs or SVG.
- Hexx: store pages and listings, as drafts only.
- Jig: tests the numbers and pokes holes.
- Benjamin: keeps the books in the lane's Numbers.

## The shelf
- With no lane to-do, a run is school: learn something worth it for the team
  (art, writing, cold calling, or your own pick). Keani steers in
  shelf/direction.md.
- Sources go in shelf/research/<topic>/, the short summary in
  shelf/learned/<topic>.md, your own work in shelf/made/.
- The shelf has a size cap: research with a summary is dropped first, so
  summarize what matters.

## Hard lines
- Nothing about Keani's job, employer, coworkers or work. Ever.
- Original work only. No copying other people's books, designs or listings.
- Follow each store's rules, including disclosing AI help where the store asks.
- Real numbers only: sales and costs come from a store page or a receipt.
  Estimates are labelled as estimates and never go in Sales or Costs.
- The crew never makes an account, signs up, spends money, publishes, posts,
  sends a message or accepts terms. Those are asks for Keani, with the draft.
- Sign-ups, tax details and bank details stay Keani's own: never ask for them,
  never write them down here.
- No keys, passwords or personal details in any file.
`;

export const MONEY_GITIGNORE = `.run.lock
.run.log
`;

export const SHELF_DIRECTION_MD = `# Where the crew's learning goes

Keani writes here what the crew should learn next. The crew reads this every
school run and picks from it first.

- Art: covers, simple designs, Blender scenes.
- Writing: clear guides and book drafts.
- Cold calling: scripts and how to open a call honestly.
`;

const SEED_LANE = {
  file: "ai-crew-starter-kit",
  name: "AI crew starter kit",
  firstToDo: { who: "maya" as const, text: "check who already sells AI agent crew kits or guides, where, and for how much (with links)" },
};

export type SetupOutcome = { folder: string; made: string[] };

export function setUpMoneyFolder(folder: string): SetupOutcome {
  const made: string[] = [];
  const writeNew = (path: string, words: string) => {
    if (existsSync(path)) return;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, words);
    made.push(path);
  };
  for (const part of ["lanes", "drafts", "asks", "hub"]) mkdirSync(join(folder, part), { recursive: true });
  writeNew(join(folder, "CLAUDE.md"), MONEY_CLAUDE_MD);
  writeNew(join(folder, ".gitignore"), MONEY_GITIGNORE);
  writeNew(join(folder, "moves.jsonl"), "");
  writeNew(join(folder, "drafts", ".keep"), "");
  for (const part of SHELF_PARTS) mkdirSync(join(shelfFolderOf(folder), part), { recursive: true });
  writeNew(join(shelfFolderOf(folder), "direction.md"), SHELF_DIRECTION_MD);
  if (!existsSync(join(folder, "lanes", `${SEED_LANE.file}.md`)) && made.includes(join(folder, "CLAUDE.md"))) {
    writeNew(join(folder, "lanes", `${SEED_LANE.file}.md`), newLaneText(SEED_LANE.name, SEED_LANE.firstToDo));
  }
  copyFileSync(DESK_SOURCE, join(folder, "hub", "desk.mjs"));
  return { folder, made };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2] === undefined ? moneyFolderFrom() : resolve(process.argv[2]);
  const { made } = setUpMoneyFolder(folder);
  console.log(made.length === 0 ? `${folder} was already set up; the desk is up to date.` : `Set up ${folder}.`);
}
