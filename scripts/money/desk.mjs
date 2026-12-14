// The money crew's two desk commands (step 79), copied into the money crew's
// folder as hub/desk.mjs by `npm run money:setup`, and run there by the hub as
// that house's own asks and decide commands (config/houses.ts):
//   node hub/desk.mjs asks      one JSON line per thing waiting on the owner
//   node hub/desk.mjs decide    reads {"id","choice","note"} on standard input, prints {"accepted","reason"}
// Plain JavaScript with no packages, so it runs in a folder with no node_modules.
// A "yes" never does the thing: accounts, money, publishing, posting and
// messages are the owner's own to do. It becomes a to-do with the owner's name on it.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ASK_KINDS = ["account", "money", "publish", "public", "message"];

const YES_LABELS = {
  account: "I'll sign up",
  money: "I'll pay for it",
  publish: "I'll publish it",
  public: "I'll post it",
  message: "I'll send it",
};

const DRAFT_PEEK_LETTERS = 280;

function asksFolderOf(folder) {
  return join(folder, "asks");
}

function readAsk(folder, name) {
  try {
    const ask = JSON.parse(readFileSync(join(asksFolderOf(folder), name), "utf8"));
    return typeof ask?.id === "string" && typeof ask?.title === "string" ? ask : null;
  } catch {
    return null;
  }
}

export function allAsks(folder) {
  if (!existsSync(asksFolderOf(folder))) return [];
  return readdirSync(asksFolderOf(folder))
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => readAsk(folder, name))
    .filter((ask) => ask !== null);
}

/** The draft's first words, so the ask carries what the owner would be saying yes to. */
function peekOf(folder, draft) {
  if (typeof draft !== "string" || draft === "" || draft.includes("..")) return "";
  try {
    const words = readFileSync(join(folder, draft), "utf8").replace(/\s+/g, " ").trim();
    return words.length > DRAFT_PEEK_LETTERS ? `${words.slice(0, DRAFT_PEEK_LETTERS)}…` : words;
  } catch {
    return "";
  }
}

export function asksLinesOf(folder) {
  return allAsks(folder)
    .filter((ask) => ask.status === "waiting")
    .map((ask) => {
      const peek = peekOf(folder, ask.draft);
      const what = [ask.what, ask.draft ? `Draft: ${ask.draft}` : "", peek].filter((part) => typeof part === "string" && part !== "").join("\n");
      return {
        id: ask.id,
        title: ask.title,
        what,
        choices: [
          { id: "yes", label: YES_LABELS[ask.kind] ?? "Yes" },
          { id: "later", label: "Not now" },
        ],
      };
    });
}

/** Adds lines under a lane's "## <heading>", making the heading when the lane has none. */
export function withLinesUnder(text, heading, added) {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.trim().toLowerCase() === `## ${heading.toLowerCase()}`);
  if (at === -1) return [...lines, "", `## ${heading}`, ...added, ""].join("\n");
  let end = at + 1;
  while (end < lines.length && !lines[end].startsWith("## ")) end += 1;
  while (end > at + 1 && lines[end - 1].trim() === "") end -= 1;
  lines.splice(end, 0, ...added);
  return lines.join("\n");
}

export function decide(folder, answer, now = new Date()) {
  const id = typeof answer?.id === "string" ? answer.id : "";
  const choice = answer?.choice;
  if (choice !== "yes" && choice !== "later") return { accepted: false, reason: "That isn't one of this ask's choices." };
  const name = allAsks(folder).find((ask) => ask.id === id);
  if (name === undefined) return { accepted: false, reason: "That ask isn't here any more." };
  if (name.status !== "waiting") return { accepted: false, reason: "That ask was already answered." };
  const day = now.toISOString().slice(0, 10);
  const note = typeof answer.note === "string" && answer.note.trim() !== "" ? ` (${answer.note.trim()})` : "";
  const answered = { ...name, status: choice, answeredAt: now.toISOString(), note: note === "" ? null : answer.note.trim() };
  writeFileSync(join(asksFolderOf(folder), `${id}.json`), `${JSON.stringify(answered, null, 2)}\n`);
  const lanePath = join(folder, "lanes", `${name.lane}.md`);
  if (typeof name.lane === "string" && !name.lane.includes("/") && existsSync(lanePath)) {
    let lane = readFileSync(lanePath, "utf8");
    lane = withLinesUnder(lane, "Keani said", [`- ${day}: ${choice === "yes" ? "yes" : "not now"} to "${name.title}"${note}`]);
    if (choice === "yes") lane = withLinesUnder(lane, "To do", [`- [ ] keani: ${name.title}${name.draft ? ` (draft: ${name.draft})` : ""}`]);
    writeFileSync(lanePath, lane);
  }
  return { accepted: true, reason: choice === "yes" ? "It's on your to-do in the lane. The crew won't do it for you." : "Parked. The crew will keep going around it." };
}

async function readStandardInput() {
  const parts = [];
  for await (const part of process.stdin) parts.push(part);
  return Buffer.concat(parts).toString("utf8");
}

async function main() {
  const folder = process.cwd();
  const what = process.argv[2];
  if (what === "asks") {
    for (const line of asksLinesOf(folder)) console.log(JSON.stringify(line));
    return;
  }
  if (what === "decide") {
    let answer = null;
    try {
      answer = JSON.parse(await readStandardInput());
    } catch {
      answer = null;
    }
    console.log(JSON.stringify(decide(folder, answer)));
    return;
  }
  console.error("Use: node hub/desk.mjs asks | decide");
  process.exitCode = 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
