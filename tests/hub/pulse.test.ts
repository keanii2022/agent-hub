import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { phoneReadOf } from "../../scripts/hub/phone-reads";
import {
  PULSES_KEPT_AT_MOST,
  countedOf,
  crewGroupOf,
  crewMovesIn,
  pulseGlanceOf,
  skippedGroupsOf,
  skippedWordsOf,
  diskCheckOf,
  heatCheckOf,
  loginsCheckOf,
  networkCheckOf,
  pulseWordsOf,
  pulsesFileOf,
  ramCheckOf,
  readPulses,
  savePulse,
  takePulse,
  unknownListenersIn,
  type Pulse,
  type Runner,
} from "../../scripts/hub/pulse";
import type { ChatDesk } from "../../scripts/hub/talk-to-house";
import { commitsWordsOf, pulseProblemsOf, pulseWordsOf as phonePulseWordsOf, stripWordsOf, timesOf } from "../../phone/pulse.js";

const made: string[] = [];

afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function chatsFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "pulse-"));
  made.push(folder);
  mkdirSync(join(folder, "chats"));
  return join(folder, "chats");
}

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    91046.
Pages active:                                 500000.
Pages inactive:                               527835.
Pages wired down:                             250000.
Pages occupied by compressor:                  50000.
`;
const MEMSIZE = String(1572864 * 16384);
const COOL = "Note: No thermal warning level has been recorded\nNote: No CPU power status has been recorded\n";
const DF = `Filesystem     1024-blocks      Used Available Capacity iused      ifree %iused  Mounted on
/dev/disk3s1s1   400000000  16229284 100000000    12%  458732 1211206680    0%   /
`;
const LSOF_KNOWN = `COMMAND     PID    USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
rapportd    618 me   10u  IPv4 0x1      0t0  TCP *:51846 (LISTEN)
IPNExtens 60431 me   26u  IPv6 0x2      0t0  TCP [fd7a:115c:a1e0::5501:f5f6]:8443 (LISTEN)
node      80241 me   12u  IPv4 0x3      0t0  TCP *:4180 (LISTEN)
Python    82353 me    3u  IPv4 0x4      0t0  TCP 127.0.0.1:8765 (LISTEN)
claude    38642 me   14u  IPv6 0x5      0t0  TCP [::1]:50903 (LISTEN)
`;
const LOG_EMPTY = "Timestamp               Ty Process[PID:TID]\n";

/** Canned answers by command; a missing one fails like a command that couldn't run. */
function cannedRunner(answers: Record<string, string | null>): Runner {
  return (command) => answers[command] ?? null;
}

const healthy = { vm_stat: VM_STAT, sysctl: MEMSIZE, pmset: COOL, df: DF, "/usr/bin/log": LOG_EMPTY, lsof: LSOF_KNOWN };

describe("the pulse checks", () => {
  it("reads a healthy Mac in plain words", () => {
    const run = cannedRunner(healthy);
    expect(ramCheckOf(run)).toEqual({ name: "ram", words: "RAM 51%", problem: false });
    expect(heatCheckOf(run)).toEqual({ name: "heat", words: "cool", problem: false });
    expect(diskCheckOf(run)).toEqual({ name: "disk", words: "disk 25% free", problem: false });
    expect(loginsCheckOf(run)).toEqual({ name: "logins", words: "no failed logins", problem: false });
    expect(networkCheckOf(run)).toEqual({ name: "network", words: "nothing new listening", problem: false });
  });

  it("flags full RAM, heat, a full disk, failed logins and unknown listeners", () => {
    const run = cannedRunner({
      vm_stat: VM_STAT.replace("500000.", "1240000."),
      sysctl: MEMSIZE,
      pmset: "CPU_Scheduler_Limit \t= 100\nCPU_Available_CPUs \t= 8\nCPU_Speed_Limit \t= 70\n",
      df: DF.replace("100000000", "20000000"),
      "/usr/bin/log": `${LOG_EMPTY}2026-12-14 10:01:02.000 E  sshd[1:2] Failed password for x\n2026-12-14 10:03:02.000 E  sshd[1:2] Failed password for y\n`,
      lsof: `${LSOF_KNOWN}nc        999 me    3u  IPv4 0x6      0t0  TCP *:4444 (LISTEN)\nnc        999 me    4u  IPv6 0x7      0t0  TCP *:4444 (LISTEN)\n`,
    });
    expect(ramCheckOf(run)).toMatchObject({ words: "RAM 98%", problem: true });
    expect(heatCheckOf(run)).toEqual({ name: "heat", words: "hot, CPU slowed to 70%", problem: true });
    expect(diskCheckOf(run)).toMatchObject({ words: "disk 5% free", problem: true });
    expect(loginsCheckOf(run)).toMatchObject({ words: "2 failed logins", problem: true });
    expect(networkCheckOf(run)).toMatchObject({ words: "unknown listening: nc :4444", problem: true });
  });

  it("says couldn't check when a command fails, and never flags it", () => {
    const run = cannedRunner({});
    for (const check of [ramCheckOf(run), heatCheckOf(run), diskCheckOf(run), loginsCheckOf(run), networkCheckOf(run)]) {
      expect(check.words).toContain("couldn't check");
      expect(check.problem).toBe(false);
    }
  });

  it("ignores loopback listeners and known ones", () => {
    expect(unknownListenersIn(LSOF_KNOWN)).toEqual([]);
  });
});

describe("the crew since the last pulse", () => {
  it("lists what the clock started or couldn't, in the window only", () => {
    const log = [
      `2026-12-14T07:59:00.000Z {"outcome":"started","job":{"kind":"script","script":"money:run"},"words":"Started money:run."}`,
      `2026-12-14T08:05:00.000Z {"outcome":"started","job":{"kind":"build","project":"agent-hub"},"words":"Started /parallel in agent-hub."}`,
      `2026-12-14T08:10:00.000Z {"outcome":"busy","words":"Still running."}`,
      "some script output",
      `2026-12-14T09:00:00.000Z {"outcome":"not_started","words":"Couldn't start a round."}`,
      `2026-12-14T11:00:00.000Z {"outcome":"started","words":"Started later."}`,
    ].join("\n");
    expect(crewMovesIn(log, new Date("2026-12-14T08:00:00Z"), new Date("2026-12-14T10:00:00Z"))).toEqual([
      "Started /parallel in agent-hub.",
      "Couldn't start a round.",
    ]);
  });
});

describe("taking and keeping pulses", () => {
  it("saves newest first, reads the clock log since the last pulse, and answers /api/pulse", () => {
    const chats = chatsFolder();
    const run = cannedRunner(healthy);
    const first = takePulse({ now: new Date("2026-12-14T08:00:00Z"), chatsFolder: chats, run, commitsToday: () => [] });
    writeFileSync(
      join(chats, "..", "crew-clock.log"),
      [
        `2026-12-14T07:30:00.000Z {"outcome":"started","words":"Started before."}`,
        `2026-12-14T09:00:00.000Z {"outcome":"started","words":"Started money:run."}`,
      ].join("\n"),
    );
    const second = takePulse({
      now: new Date("2026-12-14T10:00:00Z"),
      chatsFolder: chats,
      run,
      commitsToday: () => [{ project: "agent-hub", count: 3 }],
    });
    expect(second.crew).toEqual(["Started money:run."]);
    expect(pulseWordsOf(second)).toBe("RAM 51% · cool · disk 25% free · no failed logins · nothing new listening");
    expect(readPulses(pulsesFileOf(chats)).map((pulse) => pulse.at)).toEqual([second.at, first.at]);

    const desk = () => ({ chatsFolder: chats }) as unknown as ChatDesk;
    expect(phoneReadOf("GET", "/api/pulse", desk)).toMatchObject([200, { pulses: [second, first], glance: { needYou: 0 } }]);
    expect(phoneReadOf("POST", "/api/pulse", desk)).toBeNull();
  });

  it("keeps a commit count that fails from breaking the pulse", () => {
    const pulse = takePulse({
      now: new Date("2026-12-14T08:00:00Z"),
      chatsFolder: chatsFolder(),
      run: cannedRunner(healthy),
      commitsToday: () => {
        throw new Error("no desk");
      },
    });
    expect(pulse.commitsToday).toEqual([]);
  });

  it("keeps one week at most", () => {
    const file = pulsesFileOf(chatsFolder());
    const pulse = (at: number): Pulse => ({ at: new Date(at).toISOString(), checks: [], crew: [], crewMore: 0, commitsToday: [] });
    for (let at = 0; at < PULSES_KEPT_AT_MOST + 5; at += 1) savePulse(file, pulse(at));
    const kept = readPulses(file);
    expect(kept).toHaveLength(PULSES_KEPT_AT_MOST);
    expect(kept[0]?.at).toBe(new Date(PULSES_KEPT_AT_MOST + 4).toISOString());
  });

  it("reads a missing or broken file as no pulses", () => {
    const file = pulsesFileOf(chatsFolder());
    expect(readPulses(file)).toEqual([]);
    writeFileSync(file, "not json");
    expect(readPulses(file)).toEqual([]);
  });
});

describe("the phone's pulse words", () => {
  it("names the problems and the commits", () => {
    const pulse = {
      checks: [
        { name: "ram", words: "RAM 62%", problem: false },
        { name: "heat", words: "hot, CPU slowed to 70%", problem: true },
      ],
    };
    expect(phonePulseWordsOf(pulse)).toBe("RAM 62% · hot, CPU slowed to 70%");
    expect(pulseProblemsOf(pulse)).toEqual(["hot, CPU slowed to 70%"]);
    expect(pulseProblemsOf(undefined)).toEqual([]);
    expect(commitsWordsOf([])).toBe("No commits today.");
    expect(commitsWordsOf([{ project: "agent-hub", count: 3 }])).toBe("Commits today: agent-hub 3");
  });
});

describe("the pulse at a glance", () => {
  const ok = [{ name: "ram" as const, words: "RAM 62%", problem: false }];
  const pulse = (crew: string[], skipped: string[] = [], checks = ok): Pulse => ({ at: "2026-12-15T09:30:00.000Z", checks, crew, crewMore: 0, commitsToday: [], skipped });

  it("groups clock lines into plain words", () => {
    expect(crewGroupOf("Started crew:school.")).toBe("Studied");
    expect(crewGroupOf("Started /parallel in year-2029.")).toBe("Built in year-2029");
    expect(crewGroupOf("Started an improvement round in life-plan.")).toBe("Polished life-plan");
    expect(crewGroupOf("/parallel in approval-desk is still running.")).toBe("Still building in approval-desk");
    expect(crewGroupOf("Started crew:something.")).toBe("Ran crew:something");
  });

  it("reads skipped tool lines in plain words and counts repeats", () => {
    expect(skippedWordsOf("Skipped while you were away: Bash git mv a.ts b.ts")).toBe("a git command");
    expect(skippedWordsOf("Skipped while you were away: Edit /x/lib/rules.ts")).toBe("an edit to rules.ts");
    expect(skippedWordsOf("Skipped while you were away: Bash python3 - <<'EOF'\nimport re")).toBe("a python3 command");
    expect(countedOf(["a", "b", "b"])).toEqual([{ words: "b", count: 2 }, { words: "a", count: 1 }]);
  });

  it("groups skipped lines by kind, a lone line keeping its own words", () => {
    const lines = ["a git command", "an npm command", "a git command", "an edit to a.ts", "an edit to b.ts", "an edit to c.ts", "a new file, x.md", "a new file, y.md", "a git command", "a git command", "an npm command", "reading z.ts"];
    expect(skippedGroupsOf(lines)).toEqual([
      { words: "git commands ×4", count: 4 },
      { words: "edits to 3 files", count: 3 },
      { words: "npm commands ×2", count: 2 },
      { words: "new files ×2", count: 2 },
      { words: "reading z.ts", count: 1 },
    ]);
  });

  it("makes one short line for the home strip", () => {
    const glance = pulseGlanceOf(pulse(["Started crew:pulse.", "Started crew:school.", "Started /parallel in year-2029.", "Started crew:school."], ["Skipped while you were away: Bash git status", "Skipped while you were away: Bash git log"]), 3);
    expect(glance.line).toBe("2 lessons · 1 build · 3 need you · Mac OK");
    expect(glance.crew).toEqual([{ words: "Studied", count: 2 }, { words: "Built in year-2029", count: 1 }]);
    expect(glance.skipped).toEqual([{ words: "git commands ×2", count: 2 }]);
    expect(glance.flagged).toBe(true);
    expect(pulseGlanceOf(pulse([], [], [{ name: "ram", words: "RAM 95%", problem: true }])).line).toBe("Mac: RAM 95%");
    expect(pulseGlanceOf(undefined).line).toBe("No pulse yet");
  });

  it("phone words for counts and the strip", () => {
    expect([timesOf(1), timesOf(2), timesOf(4)]).toEqual(["", "twice", "4 times"]);
    expect(stripWordsOf({ pulses: [], glance: { line: "1 lesson · Mac OK" } })).toBe("1 lesson · Mac OK");
    expect(stripWordsOf(null)).toBe("No pulse yet");
  });
});
