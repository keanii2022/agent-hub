import { existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CREW_RULES_FILE } from "../../config/houses";
import { changeFix, fixesToShow, fixFolderOf, readFix, type FixRecord } from "../../lib/hub/fix-chats";
import { nextNewReportOf, reportsOf } from "../../lib/hub/issue-status";
import { advanceFixes, approveFix, dropFix, fixModeDoorsOf, hubPlaceOf, openFix, pinnedCommitOf, sayToFix, type FixModeDoors } from "../../scripts/hub/fix-mode";
import { isFixModeRunning } from "../../scripts/hub/fix-mode-run";
import { pictureUrlOf, pngIn } from "../../scripts/hub/fix-pictures";
import { finishFix, fixBranchOf } from "../../scripts/hub/fix-report";
import { mergeIntoBranch, putFixLive, type FixLiveDoors } from "../../scripts/hub/fix-live";
import { commandRun, installHubAgent, type CommandRun } from "../../scripts/hub/hub-agent";
import { realGit } from "../../scripts/hub/improve-round";
import { carryingChatLauncher } from "../../scripts/hub/talk-to-house";
import { inventedHub, NOON, PNG, type InventedHub } from "./fix-mode-fixture";
import { writeFakeHub } from "./phone-fixture";

let hub: InventedHub;
let doors: FixModeDoors;
let wentLive: string[];

beforeEach(() => {
  hub = inventedHub();
  wentLive = [];
  doors = fixModeDoorsOf(hub.hubFolder, { goLive: ({ id }) => void wentLive.push(id) });
});
afterEach(() => hub.close());

const later = (minutes: number) => new Date(NOON.getTime() + minutes * 60_000);
const fixNow = (id: string) => readFix(hub.data, id) as FixRecord;
const advance = () => advanceFixes(hub.desk(), doors);
function report(text = "The ring is red", now = hub.desk().now): string {
  const id = (openFix(hub.chatsFolder, { text, screen: "stage" }, now) as FixRecord).id;
  advance();
  return id;
}
function say(id: string, text: string) {
  const change = sayToFix(hub.chatsFolder, fixNow(id), text, hub.desk().now);
  advance();
  return change;
}
function limitHitAt(at: Date, words = "You've hit your 5-hour limit · resets 1:50pm"): void {
  writeFileSync(join(hub.data, "hub-log.jsonl"), `${JSON.stringify({ at: at.toISOString(), kind: "run_finished", outcome: "failed", error: words })}\n`);
}
function windowUsed(used: number): void {
  writeFileSync(join(hub.chatsFolder, "window-use.json"), JSON.stringify({ used, resetsAt: later(110).getTime() / 1000 }));
}
/** A fix that's built and waiting for the yes. */
function readyFix(words = "blue\n", text?: string): string {
  const id = report(text);
  hub.commit("ring.js", words, hub.worktreeOf(id));
  hub.endRun("The ring used the old colour. It's blue now.\nFIXED: The ring is blue.");
  advance();
  return id;
}

describe("starting a fix (step 179)", () => {
  it("saves the line as a report, and starts Hexx at once on a copy of the version the phone runs", () => {
    const id = report();
    expect(fixNow(id)).toMatchObject({ state: "working", note: "Hexx is on it.", waitsFor: null, base: hub.liveSha, messages: [{ who: "you", text: "The ring is red" }] });
    expect(reportsOf(hub.data)[0]).toMatchObject({ id, text: "The ring is red", status: "picked up" });
    expect(hub.launched[0].command.slice(0, 4)).toEqual(["claude", "-p", "--agent", "hexx"]);
    expect(hub.launched[0].folder).toBe(hub.worktreeOf(id));
    expect(hub.promptOf(0)).toContain("The ring is red");
    expect(existsSync(join(hub.worktreeOf(id), "later.txt"))).toBe(false);
  });

  it("starts from HEAD when nothing is pinned", () => {
    unlinkSync(join(hub.repo, ".live", "current"));
    expect(pinnedCommitOf(hub.repo)).toBeNull();
    expect(fixNow(report()).base).toBe(hub.headSha);
  });

  it("finds the repo from the pinned copy it runs from, and from the repo itself", () => {
    expect(hubPlaceOf(join(hub.repo, ".live", "current"))).toEqual({ repo: hub.repo, sha: hub.liveSha });
    expect(hubPlaceOf(hub.repo)).toEqual({ repo: hub.repo, sha: null });
  });

  it("isn't held up by the crew's share, only by Claude's own limit, and starts by itself after the reset", () => {
    windowUsed(0.9);
    const first = report();
    expect(fixNow(first).state).toBe("working");
    hub.endRun("NEEDS YOU: Pick a colour.");
    advance();

    limitHitAt(later(-1));
    const second = report("The hall is dark", later(1));
    expect(fixNow(second)).toMatchObject({ state: "saved", waitsFor: "Claude's limit resets at 1:50 PM" });
    expect(hub.launched).toHaveLength(1);
    hub.setNow(later(111));
    advance();
    expect(fixNow(second)).toMatchObject({ state: "working", waitsFor: null });
  });

  it("waits when the whole window is used up", () => {
    windowUsed(1);
    expect(fixNow(report())).toMatchObject({ state: "saved", waitsFor: "Claude's limit resets at 1:50 PM" });
  });

  it("runs one at a time, the next one waiting for the one before it", () => {
    const first = report();
    const second = report("The hall is dark");
    expect(second).not.toBe(first);
    expect(fixNow(second)).toMatchObject({ state: "saved", waitsFor: "the fix before it" });
    hub.endRun("NEEDS YOU: Pick a colour.");
    advance();
    expect(fixNow(first)).toMatchObject({ state: "needs-you", note: "Pick a colour." });
    expect(fixNow(second).state).toBe("working");
  });

  it("asks the owner when a run can't be started", () => {
    const broken = { ...hub.desk(), launch: () => { throw new Error("no claude"); } };
    const id = (openFix(hub.chatsFolder, { text: "x", screen: "" }, NOON) as FixRecord).id;
    advanceFixes(broken, doors);
    expect(fixNow(id)).toMatchObject({ state: "needs-you", waitsFor: null });
  });

  it("saves nothing for an empty line", () => {
    expect(openFix(hub.chatsFolder, { text: "  ", screen: "stage" }, NOON)).toBeNull();
    expect(reportsOf(hub.data)).toEqual([]);
  });
});

describe("the crew clock stays out of the way", () => {
  it("never picks up a fix-mode report, even with its mark lost", () => {
    const id = report();
    writeFileSync(join(hub.data, "issue-status.json"), "{}");
    expect(reportsOf(hub.data)[0]).toMatchObject({ id, status: "new" });
    expect(nextNewReportOf(hub.data)).toBeUndefined();
  });

  it("sees the run while it goes, and its own finishFix leaves it alone", () => {
    const id = report();
    expect(isFixModeRunning(hub.chatsFolder)).toBe(true);
    hub.endRun("FIXED: done");
    expect(isFixModeRunning(hub.chatsFolder)).toBe(false);
    expect(finishFix(hub.chatsFolder, NOON)).toBeNull();
    expect(fixNow(id).state).toBe("working");
  });
});

describe("how a run ends", () => {
  it("waits for the yes with Hexx's own words, once the fix is committed", () => {
    const id = readyFix();
    const fix = fixNow(id);
    expect(fix.state).toBe("ready");
    expect(fix.commit).toBe(realGit(["rev-parse", fixBranchOf(id)], hub.repo).trim());
    expect(fix.messages.at(-1)).toMatchObject({ who: "crew", text: "The ring used the old colour. It's blue now." });
    expect(pinnedCommitOf(hub.repo)).toBe(hub.liveSha);
    expect(wentLive).toEqual([]);
  });

  it("never offers a fix that isn't there: nothing committed goes to the owner, something left over goes back once", () => {
    const empty = report();
    hub.endRun("FIXED: it's fine");
    advance();
    expect(fixNow(empty).state).toBe("needs-you");

    const messy = report("The hall is dark");
    hub.commit("ring.js", "blue\n", hub.worktreeOf(messy));
    hub.write("helper.js", "forgotten\n", hub.worktreeOf(messy));
    hub.endRun("FIXED: done");
    advance();
    expect(fixNow(messy).state).toBe("working");
    expect(hub.promptOf(2)).toContain("aren't committed");
    hub.write("later.js", "stray\n", hub.worktreeOf(messy));
    hub.write("ring.js", "half an edit\n", hub.worktreeOf(messy));
    hub.endRun("FIXED: done");
    advance();
    expect(fixNow(messy).state).toBe("needs-you");
  });

  it("offers a fix whose run was asked about a stray new file and left it out", () => {
    const id = report();
    hub.commit("ring.js", "blue\n", hub.worktreeOf(id));
    hub.write("stray.js", "scratch\n", hub.worktreeOf(id));
    for (const run of [0, 1]) {
      expect(hub.launched).toHaveLength(run + 1);
      hub.endRun("FIXED: blue");
      advance();
    }
    expect(fixNow(id).state).toBe("ready");
  });

  it("may run Playwright for the pictures, only while the crew may run tests, and never push or merge", () => {
    report();
    const command = hub.launched[0].command;
    const refused = command.slice(command.indexOf("--disallowedTools"));
    expect(command).toContain("Bash(npx playwright test:*)");
    expect(refused).toEqual(expect.arrayContaining(["Bash(git push:*)", "Bash(git merge:*)", "Bash(git reset:*)"]));
    hub.endRun("NEEDS YOU: Pick a colour.");
    advance();
    writeFileSync(join(hub.data, CREW_RULES_FILE), JSON.stringify({ off: ["tests"] }));
    report("The hall is dark");
    expect(hub.launched[1].command).not.toContain("Bash(npx playwright test:*)");
  });

  it("starts a run that vanished once more, then asks", async () => {
    const id = report();
    await hub.loseRun();
    advance();
    expect(fixNow(id).state).toBe("working");
    expect(hub.launched[1].command).toContain("--resume");
    await hub.loseRun();
    advance();
    expect(fixNow(id).state).toBe("needs-you");
    expect(hub.launched).toHaveLength(2);
  });

  it("goes back in line when Claude's limit cuts it off, and carries on in the same session after the reset", () => {
    const id = report();
    hub.endRun("You've hit your 5-hour limit · resets 1:50pm", { exitCode: 1 });
    advance();
    expect(fixNow(id)).toMatchObject({ state: "saved", waitsFor: "Claude's limit resets at 1:50 PM" });
    hub.setNow(later(111));
    advance();
    expect(fixNow(id).state).toBe("working");
    expect(hub.promptOf(1)).toContain("Carry on where you left off");
  });
});

describe("talking to it", () => {
  it("passes on what was said during a run when that run ends, in the same session and copy", () => {
    const id = report();
    say(id, "Make it teal, not blue");
    expect(hub.launched).toHaveLength(1);
    expect(fixNow(id).state).toBe("working");
    hub.commit("ring.js", "blue\n", hub.worktreeOf(id));
    hub.endRun("It's blue.\nFIXED: The ring is blue.");
    advance();
    expect(fixNow(id)).toMatchObject({ state: "working", unheard: [] });
    const [first, second] = hub.launched.map((run) => run.command);
    expect(second[second.indexOf("--resume") + 1]).toBe(first[first.indexOf("--session-id") + 1]);
    expect(second).not.toContain("--session-id");
    expect(hub.launched[1].folder).toBe(hub.launched[0].folder);
    expect(hub.promptOf(1)).toContain("Make it teal, not blue");
    expect(fixNow(id).messages.map((message) => message.who)).toEqual(["you", "you", "crew"]);
  });

  it("goes back to work when the owner speaks after it was ready", () => {
    const id = readyFix();
    say(id, "Bigger too");
    expect(fixNow(id).state).toBe("working");
    expect(approveFix(hub.chatsFolder, fixNow(id), doors, NOON)).toHaveProperty("reason");
  });

  it("starts nothing for a fix that's live or dropped", () => {
    const id = readyFix();
    changeFix(hub.data, id, { state: "live" }, NOON);
    expect(say(id, "And the hall?")).toEqual({ reason: "This one's already on your phone. Start a new one for anything else." });
    changeFix(hub.data, id, { state: "dropped" }, NOON);
    expect(say(id, "And the hall?")).toHaveProperty("reason");
    expect(hub.launched).toHaveLength(1);
  });

  it("drops a fix and stops its run", async () => {
    const id = report();
    const gone = new Promise((done) => hub.runProcess().once("exit", (_code, signal) => done(signal)));
    expect(dropFix(hub.chatsFolder, fixNow(id), NOON)).toHaveProperty("fix");
    expect(await gone).toBe("SIGTERM");
    advance();
    expect(fixNow(id).state).toBe("dropped");
    expect(nextNewReportOf(hub.data)).toBeUndefined();
  });

  it("lists open fixes and the last five finished ones, newest first", () => {
    const ids = Array.from({ length: 7 }, (_, at) => (openFix(hub.chatsFolder, { text: `fix ${at}`, screen: "" }, later(at)) as FixRecord).id);
    ids.slice(0, 6).forEach((id, at) => changeFix(hub.data, id, { state: "dropped" }, later(at)));
    expect(fixesToShow(hub.data).map((fix) => fix.text)).toEqual(["fix 6", "fix 5", "fix 4", "fix 3", "fix 2", "fix 1"]);
  });
});

describe("the pictures", () => {
  it("keeps real pictures from the copy, without git seeing them, and refuses anything else", () => {
    const id = report();
    const pictures = join(hub.worktreeOf(id), ".fix-pictures");
    writeFileSync(join(pictures, "before.png"), PNG);
    writeFileSync(join(pictures, "after.png"), "not a picture, but long enough to look at it twice");
    expect(realGit(["status", "--porcelain"], hub.worktreeOf(id))).toBe("");
    hub.commit("ring.js", "blue\n", hub.worktreeOf(id));
    hub.endRun("FIXED: blue");
    advance();
    expect(fixNow(id).state).toBe("ready");
    expect(readFileSync(join(fixFolderOf(hub.data, id), "before.png"))).toEqual(PNG);
    expect(pictureUrlOf(hub.data, id, "before")).toMatch(new RegExp(`^/api/fixes/${id}/before\\.png`));
    expect(pictureUrlOf(hub.data, id, "after")).toBeNull();
  });

  it("turns down a link, a huge size and a cut-off file", () => {
    const file = join(hub.root, "real.png");
    writeFileSync(file, PNG);
    symlinkSync(file, join(hub.root, "link.png"));
    const huge = Buffer.from(PNG);
    huge.writeUInt32BE(200_000, 16);
    writeFileSync(join(hub.root, "huge.png"), huge);
    writeFileSync(join(hub.root, "cut.png"), PNG.subarray(0, 12));
    expect(pngIn(file)).toEqual(PNG);
    for (const name of ["link.png", "huge.png", "cut.png", "missing.png"]) expect(pngIn(join(hub.root, name)), name).toBeNull();
  });
});

describe("H1: only a yes puts it on the phone", () => {
  /** The hub's answers, one per look; the last one repeats. */
  function liveDoors(answers: boolean[], launchctlOk = true): FixLiveDoors & { ran: string[] } {
    const ran: string[] = [];
    const run: CommandRun = (program, args) => {
      if (program !== "launchctl") return commandRun(program, args);
      ran.push([program, ...args].join(" "));
      return { ok: launchctlOk, output: "" };
    };
    return { git: realGit, run, uid: 501, ran, now: () => NOON, wait: async () => {}, hubAnswers: async () => (answers.length > 1 ? (answers.shift() as boolean) : answers[0]) };
  }
  function yes(id: string): string {
    approveFix(hub.chatsFolder, fixNow(id), doors, NOON);
    expect(fixNow(id).state).toBe("going-live");
    return id;
  }
  const goLive = (id: string, live: FixLiveDoors) => putFixLive({ repo: hub.repo, dataFolder: hub.data, id }, live);

  it("hands over one fix at a time, and not from a hub the phone doesn't use", () => {
    const first = readyFix();
    const second = readyFix("green\n", "The hall is dark");
    expect(approveFix(hub.chatsFolder, fixNow(first), { ...doors, hubFolder: hub.repo }, NOON)).toHaveProperty("reason");
    yes(first);
    expect(approveFix(hub.chatsFolder, fixNow(second), doors, NOON)).toHaveProperty("reason");
    expect(wentLive).toEqual([first]);
  });

  it("stays ready when the switch can't be started", () => {
    const id = readyFix();
    const change = approveFix(hub.chatsFolder, fixNow(id), { ...doors, goLive: () => { throw new Error("no"); } }, NOON);
    expect(change).toHaveProperty("reason");
    expect(fixNow(id).state).toBe("ready");
  });

  it("switches the phone to it and brings it into the branch, leaving unsaved work alone", async () => {
    const id = yes(readyFix());
    hub.write("notes.txt", "the owner's own words\n");
    hub.write("draft.txt", "not in git yet\n");
    const live = liveDoors([false, true]);
    await goLive(id, live);
    const fix = fixNow(id);
    expect(fix).toMatchObject({ state: "live", inBranch: true, note: "It's on your phone." });
    expect(pinnedCommitOf(hub.repo)).toBe(fix.commit);
    expect(live.ran).toEqual(["launchctl kickstart -k gui/501/local.agent-hub.phone"]);
    expect(readFileSync(join(hub.repo, "ring.js"), "utf8")).toBe("blue\n");
    expect(readFileSync(join(hub.repo, "notes.txt"), "utf8")).toBe("the owner's own words\n");
    expect(realGit(["status", "--porcelain"], hub.repo)).toBe(" M notes.txt\n?? draft.txt\n");
    expect(reportsOf(hub.data)[0].status).toBe("fixed");
  });

  it("puts the version before back when the hub doesn't come up, and says so", async () => {
    const id = yes(readyFix());
    // Forty looks go unanswered or stop answering, then the old version comes up.
    await goLive(id, liveDoors([true, true, ...Array<boolean>(38).fill(false), true]));
    expect(pinnedCommitOf(hub.repo)).toBe(hub.liveSha);
    expect(fixNow(id).state).toBe("needs-you");
    expect(fixNow(id).note).toContain("back on the version before");
    expect(readFileSync(join(hub.repo, "ring.js"), "utf8")).toBe("red\n");
  });

  it("says when even the version before isn't answering", async () => {
    const id = yes(readyFix());
    await goLive(id, liveDoors([false], false));
    expect(pinnedCommitOf(hub.repo)).toBe(hub.liveSha);
    expect(fixNow(id).note).toContain("needs a look");
  });

  it("carries a fix that went live before it, and stops when the two clash", async () => {
    const first = readyFix();
    const beside = report("The hall is dark");
    hub.commit("hall.js", "bright\n", hub.worktreeOf(beside));
    hub.endRun("FIXED: bright");
    advance();
    const clashing = readyFix("green\n", "Make it green");
    await goLive(yes(first), liveDoors([true]));
    const firstLive = pinnedCommitOf(hub.repo) as string;

    await goLive(yes(beside), liveDoors([true]));
    expect(fixNow(beside)).toMatchObject({ state: "live", inBranch: true });
    expect(realGit(["merge-base", "--is-ancestor", firstLive, fixNow(beside).commit as string], hub.repo)).toBe("");

    const besideLive = pinnedCommitOf(hub.repo);
    await goLive(yes(clashing), liveDoors([true]));
    expect(fixNow(clashing)).toMatchObject({ state: "needs-you" });
    expect(pinnedCommitOf(hub.repo)).toBe(besideLive);
    expect(realGit(["status", "--porcelain"], hub.worktreeOf(clashing))).toBe("");
  });

  it("leaves the branch untouched whenever a merge isn't plainly safe", () => {
    const commit = fixNow(readyFix()).commit as string;
    const before = realGit(["rev-parse", "HEAD"], hub.repo);
    const refuses = (why: string, seen: string) => {
      expect(mergeIntoBranch(realGit, hub.repo, commit), why).toBe(false);
      expect(realGit(["rev-parse", "HEAD"], hub.repo), why).toBe(before);
      expect(realGit(["status", "--porcelain"], hub.repo), why).toBe(seen);
    };
    hub.write("ring.js", "the owner is editing this\n");
    refuses("the fix touches a file with unsaved changes", " M ring.js\n");
    hub.write("ring.js", "red\n");
    hub.write("notes.txt", "staged\n");
    hub.git("add", "notes.txt");
    refuses("something is staged", "M  notes.txt\n");
    hub.write("notes.txt", "notes\n");
    hub.git("add", "notes.txt");
    hub.git("switch", "--quiet", "--detach");
    refuses("no branch is checked out", "");
  });

  it("doesn't merge over a clash or an untracked file of the same name", () => {
    const id = report();
    hub.commit("hall.js", "bright\n", hub.worktreeOf(id));
    const commit = hub.commit("ring.js", "blue\n", hub.worktreeOf(id));
    hub.write("hall.js", "the owner's draft\n");
    expect(mergeIntoBranch(realGit, hub.repo, commit)).toBe(false);
    expect(readFileSync(join(hub.repo, "hall.js"), "utf8")).toBe("the owner's draft\n");
    unlinkSync(join(hub.repo, "hall.js"));
    const head = hub.commit("ring.js", "purple\n");
    expect(mergeIntoBranch(realGit, hub.repo, commit)).toBe(false);
    expect(realGit(["rev-parse", "HEAD"], hub.repo).trim()).toBe(head);
    expect(realGit(["status", "--porcelain"], hub.repo)).toBe("");
  });

  it("settles a switch whose script died, by what's pinned", () => {
    const id = yes(readyFix());
    advance();
    expect(fixNow(id).state).toBe("going-live");
    hub.setNow(later(11));
    advance();
    expect(fixNow(id).state).toBe("needs-you");
  });

  it("holds new runs back while a fix is going on the phone", () => {
    yes(readyFix());
    expect(fixNow(report("The hall is dark"))).toMatchObject({ state: "saved", waitsFor: "the fix before it" });
  });

  it("refuses an install that would undo a live fix, and takes one that has it", async () => {
    const id = yes(readyFix());
    hub.write("ring.js", "the owner is editing this\n");
    await goLive(id, liveDoors([true]));
    expect(fixNow(id)).toMatchObject({ state: "live", inBranch: false });
    hub.write("ring.js", "red\n");
    writeFileSync(join(hub.repo, "package.json"), readFileSync(join(process.cwd(), "package.json")));
    hub.git("add", "package.json");
    hub.git("commit", "--quiet", "-m", "package");

    const live = liveDoors([true]);
    const install = () => installHubAgent({ repo: hub.repo, nodePath: "/opt/node", servedName: "mac.tailnet.ts.net" }, { folder: join(hub.root, "agents"), uid: 501, run: live.run });
    const refused = install();
    expect(refused.done).toBe(false);
    expect(refused.said[0]).toContain("The ring is red");
    expect(live.ran).toEqual([]);
    expect(pinnedCommitOf(hub.repo)).toBe(fixNow(id).commit);

    hub.git("merge", "--quiet", "--no-edit", fixNow(id).commit as string);
    expect(install().done).toBe(true);
  });
});

it("runs through the real carrier with a fake claude, first in a new session and then in the same one", async () => {
  const fake = writeFakeHub(join(hub.root, "fake"), join(import.meta.dirname, "fake-claude.mjs"));
  const desk = () => ({ ...hub.desk(), claudeHome: fake.environment.CLAUDE_CONFIG_DIR, environment: fake.environment, launch: carryingChatLauncher, now: new Date() });
  mkdirSync(hub.chatsFolder, { recursive: true });
  const id = (openFix(hub.chatsFolder, { text: "The ring is red", screen: "stage" }, new Date()) as FixRecord).id;
  const settled = async () => {
    advanceFixes(desk(), doors);
    await expect.poll(() => isFixModeRunning(hub.chatsFolder), { timeout: 15_000 }).toBe(false);
    advanceFixes(desk(), doors);
  };
  await settled();
  // The fake claude repeats its prompt back and commits nothing, so there's no fix to offer.
  expect(fixNow(id)).toMatchObject({ state: "needs-you" });
  expect(sayToFix(hub.chatsFolder, fixNow(id), "Look again", new Date())).toHaveProperty("fix");
  await settled();
  expect(fixNow(id)).toMatchObject({ state: "needs-you" });
  const calls = readFileSync(join(fake.environment.CLAUDE_CONFIG_DIR, "fake-calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; cwd: string; apiKey: null });
  expect(calls).toHaveLength(2);
  expect(calls[1].args).toContain("--resume");
  expect(calls.every((call) => call.cwd === hub.worktreeOf(id) && call.apiKey === null)).toBe(true);
}, 40_000);
