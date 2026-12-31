import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crewOf } from "../../scripts/hub/crew";
import { hallNowOf, hallVoiceOf, roomTurnsOf, sendToHall, withoutIntro } from "../../scripts/hub/hall";
import { addHallNote, hallNotesFileOf, hallNotesOf, notesForPromptOf } from "../../scripts/hub/hall-notes";
import { changeFix, readFix } from "../../lib/hub/fix-chats";
import { openFix } from "../../scripts/hub/fix-mode";
import { startWorkshopFix, workshopOf } from "../../scripts/hub/workshop";
import { sessionFileOf, type ChatDesk, type ChatToLaunch } from "../../scripts/hub/talk-to-house";
import { writeInventedCrew } from "./crew-fixture";

// Step 141: the fixes from the 12-15 hall chat (intros, a message shown three
// times, notes the crew promised but couldn't keep) and the hub's workshop.

const AT = "2026-12-15T10:00:00.000Z";
const folders: string[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-calm-"));
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function inventedHub() {
  const root = temporaryFolder();
  const claudeHome = join(root, "claude-home");
  const hubFolder = join(root, "agent-hub");
  mkdirSync(hubFolder, { recursive: true });
  writeInventedCrew(claudeHome);
  const launched: ChatToLaunch[] = [];
  let made = 0;
  const makeId = () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;
  const desk: ChatDesk = {
    street: [],
    houses: [],
    chatsFolder: join(root, "data", "chats"),
    claudeHome,
    environment: { HOME: root, HUB_PROJECTS_FOLDERS: join(root, "Projects") },
    launch: (chat) => (launched.push(chat), process.pid),
    now: new Date(AT),
    notifier: null,
  };
  /** A session as Claude Code writes it: owner and assistant lines in order. */
  const saveSession = (sessionId: string, lines: readonly ["user" | "assistant", string][]) => {
    const file = sessionFileOf(claudeHome, hubFolder, sessionId);
    mkdirSync(dirname(file), { recursive: true });
    const json = lines.map(([who, text]) => (who === "user" ? { type: "user", timestamp: AT, message: { role: "user", content: text } } : { type: "assistant", timestamp: AT, message: { role: "assistant", content: [{ type: "text", text }] } }));
    writeFileSync(file, json.map((line) => JSON.stringify(line)).join("\n") + "\n");
  };
  return { root, desk, hubFolder, launched, options: { hubFolder, makeId }, saveSession, dataFolder: join(root, "data") };
}

describe("crew intros are taken off in code", () => {
  const crew = (() => {
    const claudeHome = join(mkdtempSync(join(tmpdir(), "agent-hub-calm-crew-")), "claude-home");
    folders.push(dirname(claudeHome));
    writeInventedCrew(claudeHome);
    return crewOf(claudeHome);
  });

  it("strips the 12-15 openers, keeping the words after them", () => {
    const turns = roomTurnsOf(
      [
        "@big-bro: This is Big Bro, the Chief of Staff. ... Sorry. Simpler: you ask, we answer.",
        "@neo: This is Neo, the Sensei. ... Daily five minutes, locked in.",
        "@hexx: Hexx here. On it.",
        "@maya: Maya, the Researcher. Duolingo runs on streaks.",
        "@jig: Hey, it's Jig! Who pays?",
      ].join("\n"),
      crew(),
      AT,
    );
    expect(turns.map((turn) => turn.text)).toEqual(["Sorry. Simpler: you ask, we answer.", "Daily five minutes, locked in.", "On it.", "Duolingo runs on streaks.", "Who pays?"]);
  });

  it("leaves a line alone that only uses a name or the word 'this'", () => {
    expect(withoutIntro("Neo, the app is great.", ["neo", "Neo"], "Sensei")).toBe("Neo, the app is great.");
    expect(withoutIntro("This is the plan.", ["neo", "Neo"], "Sensei")).toBe("This is the plan.");
    expect(withoutIntro("It's Neo's call.", ["neo", "Neo"], "Sensei")).toBe("It's Neo's call.");
    expect(withoutIntro("This is Neo.", ["neo", "Neo"], "Sensei")).toBe("This is Neo.");
  });
});

describe("a send never shows twice", () => {
  it("a message stopped before any reply, then sent again, shows once", () => {
    const hub = inventedHub();
    expect(sendToHall(hub.desk, "Daily 5 minutes", hub.options)).toEqual({ sent: true });
    hub.saveSession("00000000-0000-4000-8000-000000000001", [
      ["user", "Daily 5 minutes"],
      ["assistant", "No response requested."],
      ["user", "Daily 5 minutes"],
      ["assistant", "No response requested."],
      ["user", "Daily 5 minutes\nNotion and on my phone"],
      ["assistant", "@neo: Locked in."],
    ]);
    writeFileSync(hub.launched[0].doneFile, JSON.stringify({ runId: hub.launched[0].runId, exitCode: 0 }));
    const now = hallNowOf(hub.desk, hub.options);
    expect(now.turns.filter((turn) => turn.who === "you").map((turn) => turn.text)).toEqual(["Daily 5 minutes\nNotion and on my phone"]);
  });

  it("keeps the same words sent twice when the first got a real answer", () => {
    const hub = inventedHub();
    sendToHall(hub.desk, "yo", hub.options);
    hub.saveSession("00000000-0000-4000-8000-000000000001", [
      ["user", "yo"],
      ["assistant", "@big-bro: Yo."],
      ["user", "yo"],
      ["assistant", "@neo: Yo again."],
    ]);
    writeFileSync(hub.launched[0].doneFile, JSON.stringify({ runId: hub.launched[0].runId, exitCode: 0 }));
    expect(hallNowOf(hub.desk, hub.options).turns.filter((turn) => turn.who === "you")).toHaveLength(2);
  });

  it("a second send while the first is still going starts nothing", () => {
    const hub = inventedHub();
    expect(sendToHall(hub.desk, "once", hub.options)).toEqual({ sent: true });
    expect(sendToHall(hub.desk, "once", hub.options)).toMatchObject({ sent: false });
    expect(hub.launched).toHaveLength(1);
  });
});

describe("the hall's notes", () => {
  it("saves a NOTED line once, shows it, and hands it to the next reply's prompt", () => {
    const hub = inventedHub();
    sendToHall(hub.desk, "save that", hub.options);
    hub.saveSession("00000000-0000-4000-8000-000000000001", [
      ["user", "save that"],
      ["assistant", "@neo: Saved to the hall's notes.\nNOTED: Daily five minutes of study, on the phone."],
    ]);
    writeFileSync(hub.launched[0].doneFile, JSON.stringify({ runId: hub.launched[0].runId, exitCode: 0 }));
    hallNowOf(hub.desk, hub.options);
    hallNowOf(hub.desk, hub.options);
    expect(hallNotesOf(hub.desk.chatsFolder)).toEqual([{ day: "2026-12-15", text: "Daily five minutes of study, on the phone." }]);

    sendToHall(hub.desk, "what did we save?", hub.options);
    const prompt = hub.launched[1].command[hub.launched[1].command.indexOf("--append-system-prompt") + 1];
    expect(prompt).toContain("- 2026-12-15: Daily five minutes of study, on the phone.");
  });

  it("adds by hand once, ignoring case and spacing, and starts the file with its title", () => {
    const hub = inventedHub();
    expect(addHallNote(hub.desk.chatsFolder, "Study app idea", new Date(AT))).toBe(true);
    expect(addHallNote(hub.desk.chatsFolder, "  study   APP idea ", new Date(AT))).toBe(false);
    expect(addHallNote(hub.desk.chatsFolder, "   ", new Date(AT))).toBe(false);
    expect(readFileSync(hallNotesFileOf(hub.desk.chatsFolder), "utf8")).toBe("# Hall notes\n\n- 2026-12-15 Study app idea\n");
    expect(notesForPromptOf(join(temporaryFolder(), "chats"))).toBe("The hall's notes are empty so far.");
  });

  it("the prompt says what the hall can't do and asks replies to build on the thread", () => {
    const voice = hallVoiceOf([]);
    expect(voice).toContain("can't write or edit files");
    expect(voice).toContain("I'll put it on your desk");
    expect(voice).toContain("Build on the thread");
    expect(voice).toContain("you ask, we answer");
  });

  it("the prompt answers what was just said: a greeting gets a greeting, old open items one line at most", () => {
    const voice = hallVoiceOf([]);
    expect(voice).toContain("Answer what the owner just said, first.");
    expect(voice).toMatch(/A greeting or small talk .* gets a short, warm reply in kind/);
    expect(voice).toContain("Open items from earlier in the topic come up in at most one plain line");
    expect(voice.indexOf("Answer what the owner just said")).toBeLessThan(voice.indexOf("Build on the thread"));
  });
});

describe("the workshop", () => {
  function writeLogs(dataFolder: string) {
    mkdirSync(dataFolder, { recursive: true });
    const runs = [
      { at: "2026-12-15T08:00:00.000Z", kind: "run_finished", project: "demo-day", job: "clock parallel", outcome: "failed", error: "You've hit your weekly limit · resets 6pm" },
      { at: "2026-12-15T09:00:00.000Z", kind: "run_finished", project: "agent-hub", job: "improve round", outcome: "failed", error: "You've hit your weekly limit · resets 7pm" },
      { at: "2026-12-15T09:30:00.000Z", kind: "run_finished", project: "kite", job: "chat", outcome: "timed_out" },
      { at: "2026-12-15T09:40:00.000Z", kind: "run_finished", project: "kite", job: "chat", outcome: "ok" },
      { at: "2026-12-15T09:45:00.000Z", kind: "run_finished", project: "hall", job: "hall", outcome: "stopped" },
      { at: "2026-12-01T09:00:00.000Z", kind: "run_finished", project: "old", job: "chat", outcome: "failed", error: "Long ago" },
    ];
    writeFileSync(join(dataFolder, "hub-log.jsonl"), runs.map((line) => JSON.stringify(line)).join("\n") + "\n");
    const events = [
      { at: "2026-12-15T07:00:00.000Z", kind: "timed_out", project: "kite", words: "Nobody answered: read PLAN.md" },
      { at: "2026-12-15T07:10:00.000Z", kind: "skipped", project: "kite", words: "Skipped while you were away" },
    ];
    writeFileSync(join(dataFolder, "hub-events.jsonl"), events.map((line) => JSON.stringify(line)).join("\n") + "\n");
    writeFileSync(join(dataFolder, "issues.jsonl"), [JSON.stringify({ at: "2026-12-15T06:00:00.000Z", text: "Voice not working", screen: "hall-call", recent: [] }), JSON.stringify({ at: "2026-12-14T06:00:00.000Z", text: "Old and fixed", screen: "home", recent: [] })].join("\n") + "\n");
    writeFileSync(join(dataFolder, "issue-status.json"), JSON.stringify({ [`r${Date.parse("2026-12-14T06:00:00.000Z").toString(36)}`]: { status: "fixed", note: "Done.", at: "2026-12-14T07:00:00.000Z" } }));
  }

  it("lists what's failing now from the hub's logs, alike failures together, newest first", () => {
    const dataFolder = join(temporaryFolder(), "data");
    writeLogs(dataFolder);
    const { items } = workshopOf(dataFolder, new Date(AT));
    expect(items.map((item) => item.title)).toEqual([
      "A chat ran out of time (kite)",
      "Paused: weekly usage limit (agent-hub, demo-day)",
      "An ask timed out with nobody answering (kite)",
      "You reported: Voice not working",
    ]);
    // A usage limit is resting, not broken: a calm row saying when it's back, nothing to fix.
    expect(items[1]).toMatchObject({ count: 2, lastAt: "2026-12-15T09:00:00.000Z", paused: true });
    expect(items[1].detail).toMatch(/^Back (\w+day )?at 7:00\sPM\.$/);
    expect(items.filter((item) => item.paused)).toHaveLength(1);
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    expect(workshopOf(join(temporaryFolder(), "none"), new Date(AT)).items).toEqual([]);
  });

  it("a usage limit says when it's back and what used it up: the 3 costliest jobs that week", () => {
    const dataFolder = join(temporaryFolder(), "data");
    mkdirSync(dataFolder, { recursive: true });
    const run = (at: string, project: string, job: string, costUsd: number) => ({ at, kind: "run_finished", project, job, outcome: "ok", costUsd, sessionCostUsd: costUsd });
    const runs = [
      run("2026-12-07T09:00:00.000Z", "kite", "clock parallel", 99),
      run("2026-12-12T09:00:00.000Z", "kite", "clock parallel", 30),
      run("2026-12-13T09:00:00.000Z", "kite", "clock parallel", 21.5),
      run("2026-12-13T10:00:00.000Z", "hall", "hall", 2),
      run("2026-12-14T09:00:00.000Z", "agent-hub", "improve round", 12),
      run("2026-12-14T10:00:00.000Z", "lamp", "clock parallel", 1),
      { at: "2026-12-15T09:00:00.000Z", kind: "run_finished", project: "kite", job: "clock parallel", outcome: "failed", error: "You've hit your weekly limit · resets 6pm (America/Los_Angeles)" },
    ];
    writeFileSync(join(dataFolder, "hub-log.jsonl"), runs.map((line) => JSON.stringify(line)).join("\n") + "\n");
    const [item] = workshopOf(dataFolder, new Date(AT)).items;
    expect(item).toMatchObject({ title: "Paused: weekly usage limit (kite)", paused: true });
    expect(item.detail).toMatch(/^Back (\w+day )?at \d{1,2}:00\s[AP]M\. What used it: clock parallel in kite \(\$51\.50\), improve round in agent-hub \(\$12\.00\), hall in hall \(\$2\.00\)\.$/);
  });

  it("lists call turns the hub turned down, and hub restarts from its own output", () => {
    const dataFolder = join(temporaryFolder(), "data");
    mkdirSync(dataFolder, { recursive: true });
    const heard = (at: string, from: string, sent: boolean, reason: string | null) => ({ at, call: "c1", from, kind: "heard", heard: "hey", sent, reason });
    const calls = [
      heard("2026-12-15T09:10:00.000Z", "mac", false, "The crew's used its 60% of this 5-hour window, so it's resting. It picks back up at 9:30 AM."),
      heard("2026-12-15T09:10:00.100Z", "phone", false, "The crew's used its 60% of this 5-hour window, so it's resting. It picks back up at 9:30 AM."),
      heard("2026-12-15T09:11:00.000Z", "mac", false, "The crew's used its 60% of this 5-hour window, so it's resting. It picks back up at 9:45 AM."),
      heard("2026-12-15T09:12:00.000Z", "mac", true, null),
    ];
    writeFileSync(join(dataFolder, "call-log.jsonl"), calls.map((line) => JSON.stringify(line)).join("\n") + "\n");
    const start = "Phone hub on http://127.0.0.1:4180\nPair a phone: http://127.0.0.1:4180/pair\n";
    writeFileSync(join(dataFolder, "phone-hub.log"), `${start}some warning\n${start}${start}`);
    const { items } = workshopOf(dataFolder, new Date(AT));
    const titles = items.map((item) => item.title);
    expect(titles).toContain("2 call turns got no answer");
    expect(items.find((item) => item.title === "2 call turns got no answer")?.detail).toBe("The hub told the call: The crew's used its 60% of this 5-hour window, so it's resting. It picks back up at 9:45 AM.");
    expect(items.find((item) => item.title.startsWith("The hub restarted"))).toMatchObject({ title: "The hub restarted 2 times", count: 2 });
  });

  it("the owner can tick their own report off as fixed, and it leaves the list", () => {
    const hub = inventedHub();
    writeLogs(hub.dataFolder);
    const report = workshopOf(hub.dataFolder, new Date(AT)).items.find((item) => item.report !== undefined);
    expect(report?.title).toBe("You reported: Voice not working");
    expect(startWorkshopFix(hub.desk.chatsFolder, { fixed: report?.id }, new Date(AT))).toEqual({ sent: false, marked: true, reason: "Ticked off as fixed." });
    expect(workshopOf(hub.dataFolder, new Date(AT)).items.some((item) => item.report !== undefined)).toBe(false);
    expect(startWorkshopFix(hub.desk.chatsFolder, { fixed: report?.id }, new Date(AT))).toMatchObject({ sent: false });
    expect(hub.launched).toEqual([]);
  });

  it("names jobs in plain words: the self-improve round by what it is, others with the right article", () => {
    const dataFolder = join(temporaryFolder(), "data");
    mkdirSync(dataFolder, { recursive: true });
    const runs = [
      { at: "2026-12-15T08:00:00.000Z", kind: "run_finished", project: "agent-hub", job: "improve round", outcome: "failed", error: "Exit 1" },
      { at: "2026-12-15T09:00:00.000Z", kind: "run_finished", project: "kite", job: "inbox sweep", outcome: "timed_out" },
    ];
    writeFileSync(join(dataFolder, "hub-log.jsonl"), runs.map((line) => JSON.stringify(line)).join("\n") + "\n");
    expect(workshopOf(dataFolder, new Date(AT)).items.map((item) => item.title)).toEqual(["An inbox sweep ran out of time (kite)", "Hub self-improve failed (agent-hub)"]);
  });

  it("'Fix this' opens one fix chat about the line, and the line shows it's being fixed until it is (step 190)", () => {
    const hub = inventedHub();
    writeLogs(hub.dataFolder);
    const { chatsFolder } = hub.desk;
    const list = (at = AT) => workshopOf(hub.dataFolder, new Date(at)).items;
    const [item] = list();
    const before = list().length;
    const started = startWorkshopFix(chatsFolder, { id: item.id }, new Date(AT));
    if (!started.sent) throw new Error(started.reason);
    expect(readFix(hub.dataFolder, started.fix)).toMatchObject({ state: "saved", about: item.id, screen: "Something's off", text: expect.stringContaining("A chat ran out of time (kite)") });
    // The report every fix writes doesn't show as a second line about the same thing.
    expect(list()).toHaveLength(before);
    expect(list()[0]).toEqual({ ...item, fix: { id: started.fix, state: "saved" } });
    expect(startWorkshopFix(chatsFolder, { id: item.id }, new Date(AT))).toEqual(started);
    expect(startWorkshopFix(chatsFolder, { id: "nope" }, new Date(AT))).toMatchObject({ sent: false });
    expect(startWorkshopFix(chatsFolder, { text: "the street is blank" } as object, new Date(AT))).toMatchObject({ sent: false });

    changeFix(hub.dataFolder, started.fix, { state: "dropped" }, new Date(AT));
    expect(list().find((each) => each.id === item.id)).toEqual(item);
    changeFix(hub.dataFolder, started.fix, { state: "live" }, new Date(AT));
    expect(list().map((each) => each.id)).not.toContain(item.id);
  });

  it("a report that already has its fix chat shows that one instead of starting another", () => {
    const hub = inventedHub();
    const { chatsFolder } = hub.desk;
    const fix = openFix(chatsFolder, { text: "The ring is blank", screen: "Stage" }, new Date(AT))!;
    const [item] = workshopOf(hub.dataFolder, new Date(AT)).items;
    expect(item).toMatchObject({ title: "You reported: The ring is blank", fix: { id: fix.id, state: "saved" } });
    expect(startWorkshopFix(chatsFolder, { id: item.id }, new Date(AT))).toEqual({ sent: true, fix: fix.id });
  });
});
