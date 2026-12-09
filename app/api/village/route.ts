import { houses } from "../../../config/houses";
import { demoHub } from "../../../lib/demo";
import { villageNow } from "../../../lib/hub";
import { plansFolderFrom } from "../../../lib/village/clipboard";
import type { VillageProblem } from "../../../lib/village/state";
import { readWhiteboards } from "../clipboard/plans-on-disk";

// The hub's record is kept with Node's built-in SQLite, which only the Node runtime has.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  try {
    const { store, now, realFeeds } = demoHub();
    const whiteboards = readWhiteboards({ plansFolder: plansFolderFrom(process.env), hubFolder: process.cwd(), houses });
    return Response.json({ ...villageNow({ store, now: now(), realFeeds }), whiteboards });
  } catch (problem) {
    console.error(problem);
    const body: VillageProblem = { problem: "The hub couldn't read its own record." };
    return Response.json(body, { status: 500 });
  }
}
