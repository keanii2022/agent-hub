// The money crew's board for the phone (step 79): GET /api/money answers the
// lanes with their real numbers, the latest moves and how many asks wait on
// the owner, read straight from the money crew's own folder. Read-only: the
// asks themselves come through the house's desk commands like any house's.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { lanesIn, nextCrewToDo, recentMoves } from "../../lib/money/lanes";

const MOVES_SHOWN = 5;

function waitingAsksIn(folder: string): number {
  const asks = join(folder, "asks");
  if (!existsSync(asks)) return 0;
  return readdirSync(asks).filter((name) => {
    if (!name.endsWith(".json")) return false;
    try {
      return (JSON.parse(readFileSync(join(asks, name), "utf8")) as { status?: unknown }).status === "waiting";
    } catch {
      return false;
    }
  }).length;
}

export function phoneMoneyOf(folder: string) {
  const lanes = lanesIn(folder).map((lane) => {
    const crewNext = nextCrewToDo(lane);
    const yours = lane.toDos.filter((toDo) => !toDo.done && toDo.who === "keani").length;
    return {
      name: lane.name,
      status: lane.status,
      sales: lane.sales,
      costs: lane.costs,
      profit: lane.sales !== null && lane.costs !== null ? Math.round((lane.sales - lane.costs) * 100) / 100 : null,
      next: crewNext === null ? null : { who: crewNext.who, what: crewNext.text },
      yours,
    };
  });
  return {
    house: basename(folder),
    set: existsSync(join(folder, "lanes")),
    lanes,
    moves: recentMoves(folder, MOVES_SHOWN).map(({ at, who, laneName, moved, ok }) => ({ at, who, lane: laneName, moved, ok })),
    waiting: waitingAsksIn(folder),
  };
}

export function phoneMoneyReadOf(method: string, path: string, folder: string): [number, unknown] | null {
  if (method !== "GET" || path !== "/api/money") return null;
  return [200, phoneMoneyOf(folder)];
}
