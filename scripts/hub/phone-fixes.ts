import { fixFolderOf, fixesToShow, isFixId, readFix, type Fix, type FixRecord } from "../../lib/hub/fix-chats";
import { fixProgressOf } from "../../lib/hub/fix-progress";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { join } from "node:path";
import { advanceFixes, approveFix, dropFix, fixModeDoorsOf, hubPlaceOf, openFix, sayToFix, type FixChange, type FixModeDoors } from "./fix-mode";
import { fixModeRunFiles, type StartedFixModeRun } from "./fix-mode-run";
import { pictureUrlOf, pngIn } from "./fix-pictures";
import { readJson, readText, type ChatDesk } from "./talk-to-house";

// Fix mode on the phone (step 179): /api/fixes and everything under it. Call
// only after the pairing cookie is checked, like the hub's other calls.

export type FixAnswer = { status: number; body: unknown } | { picture: Buffer };
type ReadBody = () => Promise<Record<string, unknown> | null>;

const FIXES = "/api/fixes";
const NOTHING_HERE: FixAnswer = { status: 404, body: { reason: "That fix isn't here." } };
const SAY_SOMETHING: FixAnswer = { status: 400, body: { reason: "Say what's wrong first." } };

export function phoneFixesOf(deskNow: () => ChatDesk, hubFolder: string, given: Partial<FixModeDoors> = {}) {
  const doors = fixModeDoorsOf(hubFolder, given);
  // Read once: the pin moves before this hub is replaced, and the phone needs to know which one is answering.
  const live = hubPlaceOf(hubFolder).sha;

  function shown(dataFolder: string, fix: FixRecord): Fix {
    const { id, text, screen, at, updatedAt, state, note, waitsFor, messages } = fix;
    const { chatsFolder, now } = deskNow();
    const run = fixModeRunFiles(chatsFolder);
    const progress = fixProgressOf(fix, readJson<StartedFixModeRun>(run.started), () => readText(run.stream), now);
    return { id, text, screen, at, updatedAt, state, note, waitsFor, messages, progress, pictures: { before: pictureUrlOf(dataFolder, id, "before"), after: pictureUrlOf(dataFolder, id, "after") } };
  }

  /** The fix as it stands after everything that can move has moved. */
  function answerWith(id: string): FixAnswer {
    advanceFixes(deskNow(), doors);
    const dataFolder = hubDataFolderOf(deskNow().chatsFolder);
    const fix = readFix(dataFolder, id);
    return fix === null ? NOTHING_HERE : { status: 200, body: shown(dataFolder, fix) };
  }

  async function changed(fixId: string, what: string, readBody: ReadBody): Promise<FixAnswer> {
    const body = await readBody();
    const desk = deskNow();
    const { chatsFolder } = desk;
    // Read after the body: the fix may have moved on while it came in.
    const fix = readFix(hubDataFolderOf(chatsFolder), fixId);
    if (fix === null) return NOTHING_HERE;
    let change: FixChange;
    if (what === "say") {
      const text = typeof body?.text === "string" ? body.text.trim().slice(0, 2000) : "";
      if (text === "") return SAY_SOMETHING;
      change = sayToFix(chatsFolder, fix, text, desk.now);
    } else if (what === "yes") change = approveFix(chatsFolder, fix, doors, desk.now);
    else change = dropFix(chatsFolder, fix, desk.now);
    return "reason" in change ? { status: 409, body: change } : answerWith(fixId);
  }

  return {
    advance: () => advanceFixes(deskNow(), doors),
    /** Answers a fix-mode call, or null when the call is someone else's. */
    async call(method: string, path: string, readBody: ReadBody): Promise<FixAnswer | null> {
      if (path !== FIXES && !path.startsWith(`${FIXES}/`)) return null;
      if (path === FIXES && method === "GET") {
        advanceFixes(deskNow(), doors);
        const dataFolder = hubDataFolderOf(deskNow().chatsFolder);
        return { status: 200, body: { fixes: fixesToShow(dataFolder).map((fix) => shown(dataFolder, fix)), live } };
      }
      if (path === FIXES && method === "POST") {
        const body = await readBody();
        const desk = deskNow();
        const fix = body === null ? null : openFix(desk.chatsFolder, { text: body.text, screen: body.screen }, desk.now);
        return fix === null ? SAY_SOMETHING : answerWith(fix.id);
      }
      const [id = "", what, ...more] = path.slice(FIXES.length + 1).split("/");
      if (!isFixId(id) || more.length > 0) return NOTHING_HERE;
      if (method === "GET" && what === undefined) return answerWith(id);
      if (method === "GET" && (what === "before.png" || what === "after.png")) {
        const picture = pngIn(join(fixFolderOf(hubDataFolderOf(deskNow().chatsFolder), id), what));
        return picture === null ? { status: 404, body: { reason: "No picture here." } } : { picture };
      }
      if (method === "POST" && (what === "say" || what === "yes" || what === "drop")) return changed(id, what, readBody);
      return NOTHING_HERE;
    },
  };
}
