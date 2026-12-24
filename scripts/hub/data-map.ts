// Writes data/README.md: a plain-words map of every file and folder in data/
// (what it is, who writes it, how big, how old), so the owner can read the
// folder without opening code. Run: npm run -s hub:data-map
import { existsSync, lstatSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DATA_MAP_FILE = "README.md";

type Known = { what: string; writer: string };

/** What each entry in data/ is. Unknown names still show up, marked so the map never hides a file. */
export const KNOWN_DATA: Record<string, Known> = {
  "agent-branches-backup.bundle": { what: "A git backup of old crew branches, kept in case one is needed again", writer: "made once by hand" },
  "call-log.jsonl": { what: "Every step of phone calls to the hub (capped at 4 MB)", writer: "lib/hub/call-log.ts" },
  chats: { what: "Each house's chat with the crew, plus the clock and round state", writer: "scripts/hub/talk-to-house.ts and the crew clock" },
  "crew-clock.json": { what: "What the crew clock is running right now and when it last ticked", writer: "scripts/hub/crew-clock.ts" },
  "crew-clock.log": { what: "The crew clock's own log, one line per tick (trimmed past 2 MB)", writer: "launchd, via scripts/hub/crew-clock.ts" },
  "crew-notion.json": { what: "Which Notion pages and Crew Log database the hub writes to", writer: "set up by hand, read by the Notion sync" },
  "crew-school": {
    what: "Crew lessons, grades and what each agent learned. Each shelf also holds goal-proof.jsonl (the proof behind every goal step) and then-vs-now.jsonl (blind judgings of the newest creation against an older one)",
    writer: "scripts/crew/school.ts (owned by the crew-school team); goals.ts writes goal-proof.jsonl, then-vs-now.ts (npm run crew:compare) writes then-vs-now.jsonl",
  },
  "crew.json": { what: "Which crew agents are working now, and their past runs", writer: "scripts/hub/crew-hook.mjs (on every subagent start and stop)" },
  e2e: { what: "Leftovers from end-to-end test runs", writer: "the e2e tests" },
  hall: { what: "The hall: shared notes, ideas and pictures", writer: "scripts/hub/hall.ts" },
  "hub-events.jsonl": { what: "The hub's diary: what started, stalled or got skipped (capped at 4 MB)", writer: "scripts/hub/hub-events.ts" },
  "hub-log.jsonl": { what: "How each crew run ended, for training (capped at 4 MB)", writer: "scripts/hub/carry-chat.mjs" },
  "hub.sqlite": { what: "The hub's main database", writer: "the hub" },
  "issue-status.json": { what: "Which problem reports were looked at", writer: "lib/hub/issue-status.ts" },
  "issues.jsonl": { what: "Problem reports sent from the phone (capped at 4 MB)", writer: "lib/hub/call-log.ts" },
  "local.agent-hub.crew-clock.plist": { what: "The launchd file that runs the crew clock", writer: "npm run crew:clock:install" },
  mail: { what: "Mail the hub fetched for the phone", writer: "scripts/hub/phone-mail.ts" },
  models: { what: "The small model that lets the crew notebook search by meaning", writer: "npm run hub:notebook-model" },
  "notion-log-marks.json": { what: "How far each log has been sent to the Notion Crew Log", writer: "scripts/hub/notion-logs.ts" },
  outreach: { what: "Outreach drafts and what was sent to Notion lead boards", writer: "scripts/crew/outreach.ts" },
  "owner-log.jsonl": { what: "What Keani typed and tapped, so the hub learns habits (capped at 4 MB)", writer: "lib/hub/owner-log.ts" },
  "phone-hub.log": { what: "The phone server's log (trimmed past 2 MB)", writer: "launchd, via scripts/hub/hub-agent.ts" },
  "phone-mail-read.json": { what: "Which mail the phone already showed", writer: "scripts/hub/phone-mail.ts" },
  "phone-pair-code": { what: "Secret: the code that pairs a phone. Never share", writer: "the phone server" },
  "phone-passkeys.json": { what: "Secret: passkeys for signing in from the phone. Never share", writer: "the phone server" },
  "phone-push-keys": { what: "Secret: keys for phone notifications. Never share", writer: "the phone server" },
  "phone-push-subscriptions": { what: "Which phones get notifications", writer: "the phone server" },
  "phone-token": { what: "Secret: the phone's sign-in token. Never share", writer: "the phone server" },
  "pulses.json": { what: "The last 84 pulse reports (every 2 hours)", writer: "scripts/hub/pulse.ts" },
  "street.json": { what: "Which projects are houses on the village street", writer: "lib/hub/street-file.ts" },
  "voice-models": { what: "Downloaded voice models for talking to the hub (big)", writer: "the voice setup" },
  "whiteboard-seen.json": { what: "When the whiteboard was last looked at", writer: "scripts/hub/whiteboard.ts" },
};

export type DataEntry = { name: string; folder: boolean; bytes: number; files: number; changed: Date };

export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function ageWords(changed: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - changed.getTime()) / 60000));
  if (minutes < 60) return "just now";
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} hours ago`;
  return `${Math.floor(minutes / 60 / 24)} days ago`;
}

// lstat, not stat: voice-models links between model folders, and following the links counted them twice.
function folderTotals(folder: string): { bytes: number; files: number; changed: number } {
  let totals = { bytes: 0, files: 0, changed: lstatSync(folder).mtimeMs };
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats === undefined || stats.isSymbolicLink()) continue;
    if (stats.isDirectory()) {
      const inner = folderTotals(path);
      totals = { bytes: totals.bytes + inner.bytes, files: totals.files + inner.files, changed: Math.max(totals.changed, inner.changed) };
    } else {
      totals = { bytes: totals.bytes + stats.size, files: totals.files + 1, changed: Math.max(totals.changed, stats.mtimeMs) };
    }
  }
  return totals;
}

export function dataEntriesOf(dataFolder: string): DataEntry[] {
  return readdirSync(dataFolder)
    .filter((name) => name !== DATA_MAP_FILE && !name.startsWith("."))
    .sort()
    .flatMap((name): DataEntry[] => {
      const path = join(dataFolder, name);
      const stats = lstatSync(path, { throwIfNoEntry: false });
      if (stats === undefined) return [];
      if (!stats.isDirectory()) return [{ name, folder: false, bytes: stats.size, files: 1, changed: stats.mtime }];
      const totals = folderTotals(path);
      return [{ name, folder: true, bytes: totals.bytes, files: totals.files, changed: new Date(totals.changed) }];
    });
}

export function dataMapOf(entries: DataEntry[], now: Date): string {
  const cell = (words: string) => words.replace(/\|/g, "/");
  const rows = entries.map((entry) => {
    const known = KNOWN_DATA[entry.name];
    const name = entry.folder ? `${entry.name}/` : entry.name;
    const size = entry.folder ? `${sizeWords(entry.bytes)} in ${entry.files} files` : sizeWords(entry.bytes);
    return `| ${cell(name)} | ${cell(known?.what ?? "Not in the map yet: add it to KNOWN_DATA in scripts/hub/data-map.ts")} | ${cell(known?.writer ?? "unknown")} | ${size} | ${ageWords(entry.changed, now)} |`;
  });
  const total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  return [
    "# What's in data/",
    "",
    `The hub's live data on this Mac. Never committed (gitignored). Made ${now.toISOString().slice(0, 16).replace("T", " ")} UTC by \`npm run -s hub:data-map\`; run it again to refresh.`,
    "",
    `${entries.length} things, ${sizeWords(total)} in all. Files marked Secret hold sign-in keys: never share or paste them.`,
    "",
    "| Name | What it is | Who writes it | Size | Last changed |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

export function writeDataMap(dataFolder: string, now: Date = new Date()): string {
  const file = join(dataFolder, DATA_MAP_FILE);
  writeFileSync(file, dataMapOf(dataEntriesOf(dataFolder), now));
  return file;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataFolder = resolve(process.argv[2] ?? "data");
  if (!existsSync(dataFolder)) {
    console.error(`No data folder at ${dataFolder}.`);
    process.exitCode = 1;
  } else {
    console.log(`Wrote ${writeDataMap(dataFolder)}`);
  }
}
