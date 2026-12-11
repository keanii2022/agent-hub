import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentSessionsOf, carrierTokenOf, chatOfHouse, sendToHouse, stopHouseChat } from "../../../scripts/hub/talk-to-house";
import { approvalsFolderOf } from "../../../scripts/hub/chat-approvals";
import { chatStatusOf } from "../../../scripts/hub/chat-status";
import { pinnedLinkOf, unpinLink } from "../../../scripts/hub/pinned-link";
import { breakPlace, chatNote, cleanBreakFolders } from "./break-desk";

afterEach(() => {
  vi.restoreAllMocks();
  cleanBreakFolders();
});

const P = "kite-shop";

function startedNote(place: ReturnType<typeof breakPlace>, body: unknown): void {
  mkdirSync(place.desk.chatsFolder, { recursive: true });
  writeFileSync(chatNote(place, P, "started"), typeof body === "string" ? body : JSON.stringify(body));
}

const STARTED = { runId: "run-1", startedAt: "2026-12-11T09:00:00Z", agent: "hexx", message: "hi", linesBefore: 0 };
/** A started note's carrier as the hub vouches for it: this very process, alive. */
const RUNNING = { pid: process.pid, carrier: carrierTokenOf(process.pid) };

describe("sessions.json", () => {
  for (const [what, body] of [
    ["garbage", "{not json"],
    ["empty", ""],
    ["null", "null"],
    ["sessions as an array", '{"sessions":[1,2]}'],
    ["sessions as a string", '{"sessions":"oops"}'],
    ["a bad session id", '{"sessions":{"kite-shop":{"hexx":"../../etc/passwd"}}}'],
    ["a bad agent name", '{"sessions":{"kite-shop":{"../x":"11111111-2222-4333-8444-555555555555"}}}'],
  ] as const) {
    it(`a send still works with ${what}, and only a clean uuid is resumed`, () => {
      const place = breakPlace();
      mkdirSync(place.desk.chatsFolder, { recursive: true });
      writeFileSync(join(place.desk.chatsFolder, "sessions.json"), body);
      expect(sendToHouse(place.desk, P, "hi")).toMatchObject({ sent: true });
      const sessions = agentSessionsOf(place.desk.chatsFolder, P);
      expect(sessions.hexx).toMatch(/^[0-9a-f-]{36}$/);
      expect(place.launches[0].command).not.toContain("../../etc/passwd");
    });
  }

  it("missing chats folder altogether is made on the first send", () => {
    const place = breakPlace();
    expect(sendToHouse(place.desk, P, "hi")).toMatchObject({ sent: true });
  });
});

describe("started, done and stream notes", () => {
  it("a garbage started note is no reply: the house takes a send", () => {
    const place = breakPlace();
    startedNote(place, "{{{");
    writeFileSync(chatNote(place, P, "done"), "nope");
    expect(chatOfHouse(place.desk, P)).toMatchObject({ running: false });
    expect(sendToHouse(place.desk, P, "hi")).toMatchObject({ sent: true });
  });

  it("a started note with a bad agent name is ignored", () => {
    const place = breakPlace();
    startedNote(place, { ...STARTED, agent: "../../x", pid: process.pid });
    expect(chatOfHouse(place.desk, P).running).toBe(false);
  });

  it("a stream full of junk, binary and half lines still shows the words it can read", () => {
    const place = breakPlace();
    startedNote(place, { ...STARTED, ...RUNNING });
    const delta = (text: string) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
    writeFileSync(chatNote(place, P, "stream"), ["\u0000\u0001�", "null", "42", '{"type":"assistant","message":null}', delta("Hello "), '{"type":"stream_event"', delta("there")].join("\n"));
    const now = chatOfHouse(place.desk, P);
    expect(now.running).toBe(true);
    expect(now.turns.at(-1)).toMatchObject({ who: "agent", text: "Hello there" });
  });

  it("a huge stream (200k deltas) still comes out whole", () => {
    const place = breakPlace();
    startedNote(place, { ...STARTED, ...RUNNING });
    const line = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "ab" } } });
    writeFileSync(chatNote(place, P, "stream"), `${line}\n`.repeat(200_000));
    expect(chatOfHouse(place.desk, P).turns.at(-1)?.text).toHaveLength(400_000);
  });

  // BUG: started.json's pid is trusted as-is. pid 0 or -1 passes process.kill(pid, 0),
  // so the house looks busy forever, and Stop sends SIGTERM to the hub's own process
  // group (0) or to every process the owner has (-1). A dead carrier whose pid got
  // reused has the same shape: Stop kills a stranger. process.kill is faked here.
  it("Stop never signals a pid that can't be a carrier (0 or negative)", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    for (const pid of [0, -1]) {
      const place = breakPlace();
      startedNote(place, { ...STARTED, pid });
      expect(chatOfHouse(place.desk, P).running).toBe(false);
      stopHouseChat(place.desk, P);
    }
    expect(kill.mock.calls.filter(([, signal]) => signal === "SIGTERM")).toEqual([]);
  });
});

describe("approval requests on disk", () => {
  // BUG: readRequest only checks id, runId and tool. A request file missing askedAt
  // crashes approvalsOf's sort (localeCompare of undefined), and one missing input
  // crashes approvalWordsOf. Either way the whole `read` throws and the panel says
  // it can't reach the crew, hiding the live reply.
  it("one broken request file doesn't take the whole chat down", () => {
    const place = breakPlace();
    startedNote(place, { ...STARTED, ...RUNNING });
    const folder = approvalsFolderOf(place.desk.chatsFolder, P);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "a.json"), JSON.stringify({ id: "a", runId: "run-1", tool: "Read", input: { file_path: "/x" }, askedAt: "2026-12-11T09:00:01Z" }));
    writeFileSync(join(folder, "b.json"), JSON.stringify({ id: "b", runId: "run-1", tool: "Read" }));
    expect(() => chatOfHouse(place.desk, P)).not.toThrow();
  });

  it("garbage request files are skipped", () => {
    const place = breakPlace();
    startedNote(place, { ...STARTED, ...RUNNING });
    const folder = approvalsFolderOf(place.desk.chatsFolder, P);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "x.json"), "{oops");
    writeFileSync(join(folder, "y.json"), "[]");
    expect(chatOfHouse(place.desk, P).approvals).toEqual([]);
  });
});

describe("status note", () => {
  const plan = null;
  const runner = () => {
    const calls: string[] = [];
    return { calls, run: (program: string) => (calls.push(program), program === "git" ? "## main...origin/main\n" : "") };
  };

  it("garbage or a different key is worked out fresh", () => {
    const place = breakPlace();
    mkdirSync(place.desk.chatsFolder, { recursive: true });
    const file = chatNote(place, P, "status");
    for (const body of ["{oops", "null", "7", JSON.stringify({ key: "other", at: Date.now(), git: "x", port: 1 })]) {
      writeFileSync(file, body);
      const { calls, run } = runner();
      expect(chatStatusOf({ chatsFolder: place.desk.chatsFolder, project: P, folder: place.folders[P] }, plan, "k", { run })).toBe("pushed · no server");
      expect(calls).toContain("git");
    }
  });

  // BUG: a kept status with the right key but no (or a non-number) "at" is never
  // refreshed: now - undefined is NaN, so neither age check fires. The strip shows
  // the file's git/port forever (here an empty git part and a port that is a sentence).
  it("a status note without a usable time is worked out fresh", () => {
    const place = breakPlace();
    mkdirSync(place.desk.chatsFolder, { recursive: true });
    writeFileSync(chatNote(place, P, "status"), JSON.stringify({ key: "k", port: "is a lie" }));
    const { calls, run } = runner();
    const line = chatStatusOf({ chatsFolder: place.desk.chatsFolder, project: P, folder: place.folders[P] }, plan, "k", { run });
    expect(calls).toContain("git");
    expect(line).toBe("pushed · no server");
  });
});

describe("pinned note", () => {
  it("garbage, null or a non-string link pins nothing and unpins nothing", () => {
    const place = breakPlace();
    mkdirSync(place.desk.chatsFolder, { recursive: true });
    for (const body of ["{oops", "null", '{"link":5}', ""]) {
      writeFileSync(chatNote(place, P, "pinned"), body);
      expect(pinnedLinkOf(place.desk.chatsFolder, P, [], false)).toBeNull();
      expect(unpinLink(place.desk.chatsFolder, P)).toEqual({ unpinned: false });
    }
  });

  it("a garbage note is replaced by the newest finished link, and not while a reply still writes", () => {
    const place = breakPlace();
    mkdirSync(place.desk.chatsFolder, { recursive: true });
    writeFileSync(chatNote(place, P, "pinned"), "{oops");
    const turns = [{ who: "agent" as const, agent: "hexx", label: "Hexx · builder", text: "up: https://a-b.trycloudflare.com/x." }];
    expect(pinnedLinkOf(place.desk.chatsFolder, P, turns, true)).toBeNull();
    expect(pinnedLinkOf(place.desk.chatsFolder, P, turns, false)).toBe("https://a-b.trycloudflare.com/x");
    expect(JSON.parse(readFileSync(chatNote(place, P, "pinned"), "utf8"))).toEqual({ link: "https://a-b.trycloudflare.com/x", hidden: false });
  });
});
