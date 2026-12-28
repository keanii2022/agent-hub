import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HouseCommands } from "../../config/houses";
import { readPost, type ProjectPost } from "../../lib/feed/posts";
import type { ProjectCommandCall, ProjectCommandRunner } from "../../lib/feed/translators/project-commands";
import { postAnswers, postAnswersFileOf } from "../../scripts/hub/post-answers";
import { OUT_POST, SCHEDULED_POST, WAITING_POST } from "./posts-fixture";

const PROJECT = "boxcutter";
const COMMANDS: HouseCommands = {
  folder: "/made-up/boxcutter",
  asks: ["asks"],
  decide: ["decide"],
  posts: { media: "posts", list: ["list-posts"], answer: ["answer-post", "--now"] },
};
const OK = { project: PROJECT, id: WAITING_POST.id, version: "v1", choice: "ok" };
const CHANGE = { ...OK, choice: "change", note: "Shorter, please." };
const PULL = { ...OK, choice: "pull" };
const PULL_SCHEDULED = { ...PULL, id: SCHEDULED_POST.id };

const TAKEN = { stdout: '{"accepted":true,"reason":"It goes out Thursday."}\n' };
const TURNED_DOWN = { stdout: '{"accepted":false,"reason":"The clip is too long."}\n' };

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "post-answers-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function madePost(post: object): ProjectPost & { project: string } {
  const read = readPost(JSON.stringify(post));
  if (typeof read === "string") throw new Error(read);
  return { ...read, project: PROJECT };
}

function setUp({ results = [TAKEN], posts = [WAITING_POST, SCHEDULED_POST, OUT_POST] }: { results?: ({ stdout: string } | "failed")[]; posts?: object[] } = {}) {
  const calls: ProjectCommandCall[] = [];
  const freshAsked: boolean[] = [];
  const project = { posts: posts.map(madePost), unreachable: [] as string[] };
  let onRun: (() => void | Promise<void>) | undefined;
  const run: ProjectCommandRunner = async (call) => {
    calls.push(call);
    const result = results[Math.min(calls.length, results.length) - 1]!;
    await onRun?.();
    return result;
  };
  const start = () =>
    postAnswers({
      folder,
      run,
      now: () => new Date("2026-12-27T12:00:00Z"),
      commandsOf: (name) => (name === PROJECT ? COMMANDS : null),
      postsNow: async (fresh) => {
        freshAsked.push(fresh);
        return project;
      },
    });
  return { hub: start(), start, calls, freshAsked, project, whileRunning: (work: () => void | Promise<void>) => (onRun = work) };
}

const recordText = () => readFileSync(postAnswersFileOf(folder), "utf8");
const recordLines = () => recordText().trim().split("\n").map((line) => JSON.parse(line));
const expectNoRecord = () => expect(() => statSync(postAnswersFileOf(folder))).toThrow(/ENOENT/);

describe("what the hub takes", () => {
  it.each([
    ["nothing", null],
    ["a list", [OK]],
    ["an unknown part", { ...OK, when: "now" }],
    ["an unknown choice", { ...OK, choice: "delete" }],
    ["no version", { ...OK, version: undefined }],
    ["an id that isn't words", { ...OK, id: 7 }],
    ["a note that isn't words", { ...CHANGE, note: ["a"] }],
    ["a note past the limit", { ...CHANGE, note: "a".repeat(501) }],
  ])("H1: refuses %s, with nothing written or sent", async (_what, body) => {
    const { hub, calls, freshAsked } = setUp();
    const [status, reply] = await hub.answer(body);
    expect(status).toBe(400);
    expect(reply.outcome).toBe("not_sent");
    expect(calls).toEqual([]);
    expect(freshAsked).toEqual([]);
    expectNoRecord();
  });

  it.each([undefined, null, "", "  \n"])("H7: a change needs a note (%j)", async (note) => {
    const { hub, calls } = setUp();
    expect(await hub.answer({ ...CHANGE, note })).toEqual([400, { outcome: "not_sent", words: "Say what to change first. Nothing was sent." }]);
    expect(calls).toEqual([]);
    expectNoRecord();
  });

  it("H3: a project without a posts command can't be answered", async () => {
    const { hub, calls } = setUp();
    const [status, reply] = await hub.answer({ ...OK, project: "elsewhere" });
    expect([status, reply.outcome]).toEqual([409, "not_sent"]);
    expect(calls).toEqual([]);
    expectNoRecord();
  });
});

describe("checked against the posts as they are now", () => {
  it("H2: looks the post up fresh every time", async () => {
    const { hub, freshAsked } = setUp();
    await hub.answer(OK);
    expect(freshAsked).toEqual([true]);
  });

  it.each([
    [OK, "Couldn't get through, so your OK wasn't sent. Try again."],
    [PULL, "Couldn't get through, so nothing was pulled. If it's scheduled, pull it in Buffer's app."],
    [CHANGE, "Couldn't get through, so your note wasn't sent. Try again."],
  ])("H5: an unreachable project gets nothing, and nothing is written ($choice)", async (body, words) => {
    const { hub, calls, project } = setUp();
    project.unreachable = [PROJECT];
    expect(await hub.answer(body)).toEqual([503, { outcome: "unreachable", words }]);
    expect(calls).toEqual([]);
    expectNoRecord();
  });

  it("H5: a lookup that breaks counts as unreachable", async () => {
    const { calls } = setUp();
    const hub = postAnswers({ folder, commandsOf: () => COMMANDS, postsNow: () => Promise.reject(new Error("down")) });
    expect((await hub.answer(OK))[0]).toBe(503);
    expect(calls).toEqual([]);
    expectNoRecord();
  });

  it("H1: an answer to an older version is refused", async () => {
    const { hub, calls, project } = setUp();
    project.posts = [madePost({ ...WAITING_POST, version: "v2" })];
    expect(await hub.answer(OK)).toEqual([409, { outcome: "not_sent", words: "This post changed since you opened it. Have a look again." }]);
    expect(calls).toEqual([]);
    expectNoRecord();
  });

  it("H1: a post that's gone is refused", async () => {
    const { hub, calls } = setUp({ posts: [OUT_POST] });
    expect((await hub.answer(OK))[0]).toBe(409);
    expect(calls).toEqual([]);
    expectNoRecord();
  });

  const allowed: Record<string, string[]> = { ok: ["waiting"], change: ["waiting"], pull: ["waiting", "scheduled"] };
  const cases = [OK, CHANGE, PULL].flatMap((body) =>
    ["waiting", "changing", "scheduled", "out", "pulled", "failed"].map((state) => ({ body, choice: body.choice, state, goes: allowed[body.choice]!.includes(state) })),
  );
  it.each(cases)("H1: $choice on a $state post is sent: $goes", async ({ body, state, goes }) => {
    const { hub, calls } = setUp({ posts: [{ ...WAITING_POST, state }] });
    const [status, reply] = await hub.answer(body);
    expect(calls).toHaveLength(goes ? 1 : 0);
    expect([status, reply.outcome]).toEqual(goes ? [200, "accepted"] : [409, "not_sent"]);
    if (!goes) expectNoRecord();
  });
});

describe("written first, then sent", () => {
  it("H5: the answer is on record before the project hears it", async () => {
    const { hub, whileRunning } = setUp();
    let recordedAtSend: unknown[] = [];
    whileRunning(() => {
      recordedAtSend = recordLines();
    });
    await hub.answer(CHANGE);
    expect(recordedAtSend).toMatchObject([{ kind: "answered", project: PROJECT, id: WAITING_POST.id, version: "v1", choice: "change", note: "Shorter, please.", at: "2026-12-27T12:00:00.000Z" }]);
  });

  it("H5: an answer that can't be written is not sent", async () => {
    const { hub, calls } = setUp();
    mkdirSync(postAnswersFileOf(folder));
    const [status, reply] = await hub.answer(OK);
    expect([status, reply.outcome]).toEqual([500, "not_sent"]);
    expect(calls).toEqual([]);
  });

  it("H4: the record is private and only ever added to", async () => {
    const { hub } = setUp({ results: ["failed", TAKEN] });
    await hub.answer(OK);
    const before = recordText();
    await hub.answer(OK);
    expect(recordText().startsWith(before)).toBe(true);
    expect(recordLines().map((line) => line.kind)).toEqual(["answered", "said", "answered", "said"]);
    expect(statSync(postAnswersFileOf(folder)).mode & 0o777).toBe(0o600);
  });

  it("H3: the answer goes in as one line of input, never as an argument", async () => {
    const { hub, calls } = setUp();
    await hub.answer({ ...CHANGE, note: "Two\nlines; $(and a trick)" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ folder: COMMANDS.folder, args: ["answer-post", "--now"] });
    expect(calls[0]!.input!.trimEnd()).not.toContain("\n");
    expect(JSON.parse(calls[0]!.input!)).toEqual({ id: WAITING_POST.id, version: "v1", choice: "change", note: "Two\nlines; $(and a trick)" });
  });

  it("H3: no note is sent as null", async () => {
    const { hub, calls } = setUp();
    await hub.answer(OK);
    expect(JSON.parse(calls[0]!.input!)).toEqual({ id: WAITING_POST.id, version: "v1", choice: "ok", note: null });
  });
});

describe("the project has the last word", () => {
  it("H2: its yes and its no come back in its own words", async () => {
    const { hub } = setUp({ results: [TURNED_DOWN, TAKEN] });
    expect(await hub.answer(OK)).toEqual([200, { outcome: "refused", words: "The clip is too long." }]);
    expect(await hub.answer(OK)).toEqual([200, { outcome: "accepted", words: "It goes out Thursday." }]);
    expect(hub.answersFor(PROJECT, WAITING_POST.id, "v1")).toMatchObject([
      { choice: "ok", note: null, said: "refused", words: "The clip is too long." },
      { choice: "ok", note: null, said: "accepted", words: "It goes out Thursday." },
    ]);
  });

  it.each([
    [OK, "No answer came back, so I can't tell if it's scheduled. Try again."],
    [CHANGE, "No answer came back. Your note is saved here. Try again."],
    [PULL_SCHEDULED, "No answer came back, so I can't tell if it was pulled. Check Buffer's app."],
  ])("H2: no answer is never read as a yes ($choice)", async (body, words) => {
    const { hub } = setUp({ results: ["failed", { stdout: "all good!\n" }] });
    expect(await hub.answer(body)).toEqual([200, { outcome: "no_answer", words }]);
    expect(await hub.answer(body)).toEqual([200, { outcome: "no_answer", words }]);
  });

  it("H2: a command that throws counts as no answer", async () => {
    const { hub, whileRunning } = setUp();
    whileRunning(() => {
      throw new Error("broke");
    });
    expect((await hub.answer(OK))[1].outcome).toBe("no_answer");
  });
});

describe("one answer, once", () => {
  it("H6: an accepted answer is never sent again, and the first reply comes back", async () => {
    const { hub, calls, project } = setUp();
    const first = await hub.answer(OK);
    expect(await hub.answer(OK)).toEqual(first);
    project.posts = [madePost({ ...WAITING_POST, state: "scheduled" })];
    expect(await hub.answer(OK)).toEqual(first);
    expect(calls).toHaveLength(1);
  });

  it("H6: a second, different note isn't passed off as sent", async () => {
    const { hub, calls } = setUp();
    await hub.answer(CHANGE);
    expect(await hub.answer({ ...CHANGE, note: "Longer, please." })).toEqual([409, { outcome: "not_sent", words: "You already sent a note on this version, so this one wasn't sent." }]);
    expect(calls).toHaveLength(1);
  });

  it("H6: two taps at the same moment send one", async () => {
    const { hub, calls } = setUp({ results: ["failed"] });
    const [first, second] = await Promise.all([hub.answer(OK), hub.answer(OK)]);
    expect(second).toEqual(first);
    expect(calls).toHaveLength(1);
  });

  it("H6: a pull tapped while the OK is still going gets its own answer, after it", async () => {
    const { hub, calls } = setUp({ results: [TAKEN, TURNED_DOWN] });
    const [ok, pull] = await Promise.all([hub.answer(OK), hub.answer(PULL)]);
    expect(ok[1].outcome).toBe("accepted");
    expect(pull[1]).toEqual({ outcome: "refused", words: "The clip is too long." });
    expect(calls.map((call) => JSON.parse(call.input!).choice)).toEqual(["ok", "pull"]);
  });

  it.each([["failed" as const], [TURNED_DOWN]])("H6: an answer that wasn't taken can be tried again with the same version", async (result) => {
    const { hub, calls } = setUp({ results: [result, TAKEN] });
    await hub.answer(OK);
    expect((await hub.answer(OK))[1].outcome).toBe("accepted");
    expect(calls).toHaveLength(2);
    expect(calls[1]!.input).toBe(calls[0]!.input);
  });

  it("H6: an accepted OK can still be pulled", async () => {
    const { hub, calls, project } = setUp();
    await hub.answer(OK);
    project.posts = [madePost({ ...WAITING_POST, state: "scheduled" })];
    expect((await hub.answer(PULL))[1].outcome).toBe("accepted");
    expect(calls).toHaveLength(2);
  });

  it("H6: a new version of the post can be answered again", async () => {
    const { hub, calls, project } = setUp();
    await hub.answer(CHANGE);
    project.posts = [madePost({ ...WAITING_POST, version: "v2" })];
    expect((await hub.answer({ ...OK, version: "v2" }))[1].outcome).toBe("accepted");
    expect(calls).toHaveLength(2);
    expect(hub.answersFor(PROJECT, WAITING_POST.id, "v2")).toHaveLength(1);
  });

  it("H6: an accepted answer the hub couldn't note down still isn't sent twice", async () => {
    const { hub, calls, whileRunning } = setUp();
    let kept = "";
    whileRunning(() => {
      kept = recordText();
      rmSync(postAnswersFileOf(folder));
      mkdirSync(postAnswersFileOf(folder));
    });
    const first = await hub.answer(OK);
    rmSync(postAnswersFileOf(folder), { recursive: true });
    appendFileSync(postAnswersFileOf(folder), kept);
    expect(await hub.answer(OK)).toEqual(first);
    expect(calls).toHaveLength(1);
  });
});

describe("after a restart", () => {
  it("H6: a fresh start knows what was answered", async () => {
    const { hub, start, calls } = setUp();
    const first = await hub.answer(OK);
    const restarted = start();
    expect(restarted.answersFor(PROJECT, WAITING_POST.id, "v1")).toEqual([{ choice: "ok", note: null, at: "2026-12-27T12:00:00.000Z", said: "accepted", words: "It goes out Thursday." }]);
    expect(await restarted.answer(OK)).toEqual(first);
    expect(calls).toHaveLength(1);
  });

  it("H4: a half-written last line loses only itself", async () => {
    const { hub, start, calls } = setUp();
    await hub.answer(OK);
    appendFileSync(postAnswersFileOf(folder), '{"kind":"answered","answer":"cut-o');
    const restarted = start();
    await restarted.answer(PULL_SCHEDULED);
    const again = start();
    expect(again.answersFor(PROJECT, WAITING_POST.id, "v1")).toMatchObject([{ said: "accepted" }]);
    expect(again.answersFor(PROJECT, SCHEDULED_POST.id, "v1")).toMatchObject([{ choice: "pull", said: "accepted" }]);
    expect(calls).toHaveLength(2);
  });

  it("H6: an answer cut off before the project replied can be tried again", async () => {
    const { hub, start, calls } = setUp();
    await hub.answer(OK);
    const [answered] = recordText().split("\n");
    rmSync(postAnswersFileOf(folder));
    appendFileSync(postAnswersFileOf(folder), `${answered}\n`);
    const restarted = start();
    expect(restarted.answersFor(PROJECT, WAITING_POST.id, "v1")).toMatchObject([{ choice: "ok", said: null, words: null }]);
    expect((await restarted.answer(OK))[1].outcome).toBe("accepted");
    expect(calls).toHaveLength(2);
  });
});
