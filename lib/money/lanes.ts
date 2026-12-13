// The money crew's lanes (step 79): one markdown file per lane in the money
// crew's own private folder, lanes/<name>.md, that the crew and the owner both
// edit. This reads them, picks the next to-do and ticks it off. Nothing here
// invents a number: a lane shows only what its file says.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const MONEY_FOLDER_VARIABLE = "HUB_MONEY_FOLDER";

/** Where the money crew lives: the setting, else ~/Projects/money-crew. Never inside this public repo. */
export function moneyFolderFrom(environment: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  const chosen = environment[MONEY_FOLDER_VARIABLE]?.trim();
  return chosen ? resolve(chosen) : join(home, "Projects", "money-crew");
}

export const LANE_STATUSES = ["idea", "planning", "ready", "live", "paused"] as const;
export type LaneStatus = (typeof LANE_STATUSES)[number];

/** Who a to-do can belong to: the crew members who work lanes, and the owner. */
export const MONEY_CREW = ["maya", "neo", "mars", "sora", "hexx", "jig", "benjamin"] as const;
export type MoneyMember = (typeof MONEY_CREW)[number];
export type ToDoOwner = MoneyMember | "keani";

export type ToDo = { who: ToDoOwner; text: string; done: boolean; line: number };

export type Lane = {
  /** The file's name without .md: the lane's id. */
  file: string;
  name: string;
  status: LaneStatus;
  /** An ISO time, or null for a lane nobody has moved yet. */
  lastMoved: string | null;
  /** Dollars as the file says them; null where the file has no number yet. */
  sales: number | null;
  costs: number | null;
  toDos: ToDo[];
};

const TO_DO_LINE = /^\s*-\s*\[( |x|X)\]\s*([a-z-]+)\s*:\s*(.+?)\s*$/;
const MONEY_LINE = /^(sales|costs)\s*:\s*\$?\s*(-?[\d,]+(?:\.\d+)?)\s*$/i;

function ownerOf(word: string): ToDoOwner | null {
  const lower = word.toLowerCase();
  if (lower === "keani" || lower === "me" || lower === "you") return "keani";
  return (MONEY_CREW as readonly string[]).includes(lower) ? (lower as MoneyMember) : null;
}

export function laneOf(file: string, text: string): Lane {
  const lines = text.split("\n");
  let name: string | null = null;
  let status: LaneStatus = "idea";
  let lastMoved: string | null = null;
  let sales: number | null = null;
  let costs: number | null = null;
  const toDos: ToDo[] = [];
  let section = "";
  lines.forEach((raw, at) => {
    const line = raw.trim();
    if (line.startsWith("# ") && name === null) name = line.slice(2).trim() || file;
    else if (line.startsWith("## ")) section = line.slice(3).trim().toLowerCase();
    const said = /^status\s*:\s*([a-z]+)/i.exec(line);
    if (said !== null && (LANE_STATUSES as readonly string[]).includes(said[1].toLowerCase())) status = said[1].toLowerCase() as LaneStatus;
    const moved = /^last moved\s*:\s*(\S+)/i.exec(line);
    if (moved !== null) lastMoved = Number.isNaN(Date.parse(moved[1])) ? null : new Date(moved[1]).toISOString();
    const money = MONEY_LINE.exec(line);
    if (money !== null) {
      const amount = Number(money[2].replace(/,/g, ""));
      if (money[1].toLowerCase() === "sales") sales = amount;
      else costs = amount;
    }
    if (section === "to do") {
      const toDo = TO_DO_LINE.exec(raw);
      const who = toDo === null ? null : ownerOf(toDo[2]);
      if (toDo !== null && who !== null) toDos.push({ who, text: toDo[3], done: toDo[1] !== " ", line: at });
    }
  });
  return { file, name: name ?? file, status, lastMoved, sales, costs, toDos };
}

export function lanesIn(folder: string): Lane[] {
  const lanesFolder = join(folder, "lanes");
  if (!existsSync(lanesFolder)) return [];
  return readdirSync(lanesFolder)
    .filter((name) => name.endsWith(".md") && !name.startsWith("."))
    .sort()
    .map((name) => laneOf(name.slice(0, -3), readFileSync(join(lanesFolder, name), "utf8")));
}

/** The crew's next open to-do in a lane; the owner's own to-dos are never picked for a run. */
export function nextCrewToDo(lane: Lane): (ToDo & { who: MoneyMember }) | null {
  if (lane.status === "paused") return null;
  return (lane.toDos.find((toDo) => !toDo.done && toDo.who !== "keani") as (ToDo & { who: MoneyMember }) | undefined) ?? null;
}

/** The lane that waited longest with something for the crew to do, never-moved lanes first. */
export function pickLane(lanes: readonly Lane[]): { lane: Lane; toDo: ToDo & { who: MoneyMember } } | null {
  const ready = lanes.flatMap((lane) => {
    const toDo = nextCrewToDo(lane);
    return toDo === null ? [] : [{ lane, toDo }];
  });
  ready.sort((a, b) => (a.lane.lastMoved ?? "").localeCompare(b.lane.lastMoved ?? "") || a.lane.file.localeCompare(b.lane.file));
  return ready[0] ?? null;
}

/** The lane's text with one to-do ticked (matched by its words, since the crew may have moved lines) and the moved time set. */
export function markMoved(text: string, toDoText: string, at: string): string {
  const lines = text.split("\n");
  const ticked = lines.findIndex((raw) => {
    const toDo = TO_DO_LINE.exec(raw);
    return toDo !== null && toDo[1] === " " && toDo[3] === toDoText;
  });
  if (ticked !== -1) lines[ticked] = lines[ticked].replace("[ ]", "[x]");
  const moved = lines.findIndex((line) => /^last moved\s*:/i.test(line.trim()));
  if (moved !== -1) lines[moved] = `Last moved: ${at}`;
  else {
    const status = lines.findIndex((line) => /^status\s*:/i.test(line.trim()));
    lines.splice(status === -1 ? 1 : status + 1, 0, `Last moved: ${at}`);
  }
  return lines.join("\n");
}

export function markLaneMoved(folder: string, file: string, toDoText: string, at: string): void {
  const path = join(folder, "lanes", `${file}.md`);
  writeFileSync(path, markMoved(readFileSync(path, "utf8"), toDoText, at));
}

/** A new lane file's words. */
export function newLaneText(name: string, firstToDo: { who: ToDoOwner; text: string } | null): string {
  return [
    `# ${name}`,
    "",
    "Status: idea",
    "Last moved: never",
    "",
    "## Numbers",
    "Real numbers only, from the store or the receipt. Profit is worked out from these.",
    "Sales: 0",
    "Costs: 0",
    "",
    "## To do",
    ...(firstToDo === null ? [] : [`- [ ] ${firstToDo.who}: ${firstToDo.text}`]),
    "",
    "## Keani said",
    "",
  ].join("\n");
}

/** One run's line in the crew's moves.jsonl. */
export type Move = { at: string; lane: string; laneName: string; who: string; toDo: string; moved: string; ok: boolean; costUsd: number | null };

/** The newest moves first, at most `count`, read from the crew's moves.jsonl. */
export function recentMoves(folder: string, count: number): Move[] {
  let text = "";
  try {
    text = readFileSync(join(folder, "moves.jsonl"), "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .flatMap((line) => {
      try {
        const move = JSON.parse(line) as Move;
        return typeof move?.moved === "string" && typeof move.at === "string" ? [move] : [];
      } catch {
        return [];
      }
    })
    .slice(-count)
    .reverse();
}
