import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houseListOf } from "../../lib/hub/street-file";
import { carryingChatLauncher, screenshotsFolderOf, type ChatDesk } from "../../scripts/hub/talk-to-house";
import { createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import {
  COMMIT_LETTERS_AT_MOST,
  COMMITS_LISTED_AT_MOST,
  PLAN_STEPS_AT_MOST,
  STEP_TITLE_LETTERS_AT_MOST,
  commitSubjectsToday,
  phoneLedgerOf,
  phonePlanOf,
} from "../../scripts/hub/phone-reads";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";

const temporaryFolders: string[] = [];
const servers: Server[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-phone-reads-"));
  temporaryFolders.push(folder);
  return folder;
}

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const planText = (states: string[], name = (at: number) => `Step ${at + 1}`) =>
  `# Kites\n\n## Steps\n\n${states.map((state, at) => `### ${at + 1}. ${name(at)}\n\n**Status:** ${state}\n`).join("\n")}`;

function fakeDesk() {
  const hub = writeFakeHub(temporaryFolder(), join(import.meta.dirname, "fake-claude.mjs"));
  const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
  const desk = (): ChatDesk => ({
    street,
    houses: houseListOf(street),
    chatsFolder: join(hub.root, "data", "chats"),
    claudeHome: hub.environment.CLAUDE_CONFIG_DIR,
    environment: hub.environment,
    launch: carryingChatLauncher,
    now: new Date(),
    notifier: null,
  });
  return { hub, desk };
}

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

type Reply = { status: number; body: any; text: string };

async function phoneHub() {
  const { hub, desk } = fakeDesk();
  const port = await freePort();
  const tokenFile = join(hub.root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const files = { phone: join(hub.root, "phone"), widget: join(hub.root, "widget"), village: join(hub.root, "village") };
  const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow: desk, files });
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  let cookie = "";

  function call(method: string, path: string, body?: unknown): Promise<Reply> {
    return new Promise((done, fail) => {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      const headers = { host: `127.0.0.1:${port}`, ...(method === "POST" && { origin: `http://127.0.0.1:${port}` }), ...(cookie && { cookie }), ...(sent && { "content-type": "application/json" }) };
      const asked = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part: Buffer) => parts.push(part));
        response.on("end", () => {
          const text = Buffer.concat(parts).toString("utf8");
          done({ status: response.statusCode ?? 0, body: text.startsWith("{") ? JSON.parse(text) : text, text });
        });
      });
      asked.on("error", fail);
      asked.end(sent);
    });
  }

  async function pair(): Promise<void> {
    const reply = await new Promise<string>((done, fail) => {
      const asked = httpRequest(
        { host: "127.0.0.1", port, method: "POST", path: "/api/pair", headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" } },
        (response) => {
          response.resume();
          done(response.headers["set-cookie"]?.[0] ?? "");
        },
      );
      asked.on("error", fail);
      asked.end(JSON.stringify({ token }));
    });
    cookie = reply.split(";")[0] ?? "";
  }

  return { hub, call, pair };
}

function gitRepoWithCommits(folder: string, subjects: string[]): void {
  const git = (...args: string[]) => execFileSync("git", ["-C", folder, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" });
  git("init", "-q");
  for (const subject of subjects) git("commit", "-q", "--allow-empty", "-m", subject);
}

describe("the phone's ledger and whole plan routes (step 73)", () => {
  it("refuse a phone without the pairing cookie", async () => {
    const hub = await phoneHub();
    expect((await hub.call("GET", "/api/ledger")).status).toBe(401);
    expect((await hub.call("GET", `/api/houses/${PHONE_PROJECT}/plan`)).status).toBe(401);
  });

  it("refuse a project that isn't on the street, by any name", async () => {
    const hub = await phoneHub();
    await hub.pair();
    for (const name of ["kites", "..", encodeURIComponent("../Projects"), encodeURIComponent(hub.hub.projectFolder)]) {
      const reply = await hub.call("GET", `/api/houses/${name}/plan`);
      expect(reply.status, name).toBe(404);
      expect(reply.text).not.toContain(hub.hub.root);
    }
  });

  it("send the street's plans and commits by name, never a path", async () => {
    const hub = await phoneHub();
    writeFileSync(join(hub.hub.projectFolder, "PLAN.md"), planText(["done", "current", "built, waiting on Keani", "todo", "todo", "todo"]));
    gitRepoWithCommits(hub.hub.projectFolder, ["First thing", "Second thing"]);
    await hub.pair();

    const ledger = await hub.call("GET", "/api/ledger");
    expect(ledger.status).toBe(200);
    expect(ledger.body.projects).toEqual([{ project: PHONE_PROJECT, steps: { done: 1, total: 6 }, waiting: 1, commitsToday: 2, commits: ["Second thing", "First thing"] }]);
    expect(ledger.text).not.toContain(hub.hub.root);
    expect(ledger.body.crewWindow).toEqual({ used: 0, share: 0.6, resetsAt: null, paused: false, pushed: false });

    const plan = await hub.call("GET", `/api/houses/${PHONE_PROJECT}/plan`);
    expect(plan.status).toBe(200);
    expect(plan.body.steps.map((step: { status: string }) => step.status)).toEqual(["done", "now", "to try", "next", "next", "not started"]);
    expect(plan.body.steps[0]).toEqual({ number: "1", title: "Step 1", status: "done" });
    expect(plan.text).not.toContain(hub.hub.root);
    expect(plan.text).not.toContain("PLAN.md");
  });

  it("leave other calls to the house routes", async () => {
    const hub = await phoneHub();
    await hub.pair();
    expect((await hub.call("POST", "/api/ledger", {})).status).toBe(404);
    expect((await hub.call("GET", `/api/houses/${PHONE_PROJECT}/plan/more`)).status).toBe(404);
  });
});

describe("the phone reads' caps", () => {
  it("send at most PLAN_STEPS_AT_MOST steps with trimmed titles", () => {
    const { hub, desk } = fakeDesk();
    const states = Array.from({ length: PLAN_STEPS_AT_MOST + 50 }, () => "todo");
    writeFileSync(join(hub.projectFolder, "PLAN.md"), planText(states, (at) => `Step ${at + 1} ${"long words ".repeat(40)}`));
    const plan = phonePlanOf(desk(), PHONE_PROJECT);
    expect(plan?.steps).toHaveLength(PLAN_STEPS_AT_MOST);
    expect(plan?.more).toBe(50);
    expect(Math.max(...(plan?.steps ?? []).map((step) => step.title.length))).toBeLessThanOrEqual(STEP_TITLE_LETTERS_AT_MOST);
    expect(phonePlanOf(desk(), "kites")).toBeNull();
  });

  it("list at most COMMITS_LISTED_AT_MOST trimmed commits but count them all", () => {
    const { desk } = fakeDesk();
    const subjects = Array.from({ length: COMMITS_LISTED_AT_MOST + 5 }, (_, at) => `Commit ${at} ${"x".repeat(200)}`);
    const [row] = phoneLedgerOf(desk(), () => subjects);
    expect(row?.commitsToday).toBe(subjects.length);
    expect(row?.commits).toHaveLength(COMMITS_LISTED_AT_MOST);
    expect(Math.max(...(row?.commits ?? []).map((commit) => commit.length))).toBeLessThanOrEqual(COMMIT_LETTERS_AT_MOST);
  });

  it("leave merge commits out of the count and the list", () => {
    const { desk } = fakeDesk();
    const [row] = phoneLedgerOf(desk(), () => ["Step 2: thing", "Merge branch 'fun-76b' into fun-hub", "Step 1: other"]);
    expect(row?.commitsToday).toBe(2);
    expect(row?.commits).toEqual(["Step 2: thing", "Step 1: other"]);
  });

  it("count no commits for a folder that isn't a repo", () => {
    expect(commitSubjectsToday(temporaryFolder())).toBeNull();
  });
});

describe("the house's sent-picture route", () => {
  const PICTURE = "33333333-2222-4333-8444-555555555555.png";
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it("hands back a picture the owner sent, and nothing from outside the house's pictures", async () => {
    const hub = await phoneHub();
    const folder = screenshotsFolderOf(join(hub.hub.root, "data", "chats"), PHONE_PROJECT);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, PICTURE), PNG);
    const path = `/api/houses/${PHONE_PROJECT}/picture`;
    expect((await hub.call("POST", path, { file: PICTURE })).status).toBe(401);
    await hub.pair();

    expect((await hub.call("POST", path, { file: PICTURE })).body).toEqual({ screenshot: `data:image/png;base64,${PNG.toString("base64")}` });
    expect((await hub.call("POST", path, {})).status).toBe(400);
    for (const file of ["../sessions.json", `${PICTURE}/../../x`, "/etc/passwd"]) expect((await hub.call("POST", path, { file })).body).toEqual({ screenshot: null });
  });
});

describe("the phone's Learning routes (step 113)", () => {
  function teach(root: string): void {
    const member = join(root, "data", "crew-school", "hexx");
    mkdirSync(join(member, "creations", "bridge"), { recursive: true });
    writeFileSync(join(member, "learned.md"), "## 2026-12-14 Joints\nBolted beats glued. https://example.org/joints\n");
    writeFileSync(join(member, "creations", "bridge", "bridge.svg"), "<svg/>");
    // The hub read its clock before this file existed; a newer file would count as "from the future".
    utimesSync(join(member, "creations", "bridge", "bridge.svg"), new Date(Date.now() - 60 * 60 * 1000), new Date(Date.now() - 60 * 60 * 1000));
  }

  it("refuse a phone without the pairing cookie", async () => {
    const hub = await phoneHub();
    expect((await hub.call("GET", "/api/learning")).status).toBe(401);
    expect((await hub.call("GET", "/api/hub-report")).status).toBe(401);
    expect((await hub.call("GET", "/api/classroom")).status).toBe(401);
    expect((await hub.call("GET", "/api/learning/file/hexx/learned.md")).status).toBe(401);
    expect((await hub.call("POST", "/api/taps", { button: "shelf", label: "Shelf", screen: "home" })).status).toBe(401);
  });

  it("give each member an honest level from proven uses, and their classroom", async () => {
    const hub = await phoneHub();
    await hub.pair();
    expect((await hub.call("GET", "/api/classroom")).body).toEqual({ crew: [] });
    teach(hub.hub.root);
    const shelf = join(hub.hub.root, "data", "crew-school", "hexx");
    const used = (run: string) => JSON.stringify({ at: "2026-12-15T10:00:00Z", lesson: "Joints", how: "Bolted it.", ...(run === "" ? {} : { run }) });
    writeFileSync(join(shelf, "used.jsonl"), [used("run-1"), used("run-2"), used("run-3"), used("run-4"), used("")].join("\n") + "\n");
    mkdirSync(join(hub.hub.root, "data", "crew-school", "jig"), { recursive: true });
    const { status, body } = await hub.call("GET", "/api/classroom");
    expect(status).toBe(200);
    expect(body.crew.map((member: { name: string }) => member.name)).toEqual(["hexx", "jig"]);
    expect(body.crew[0]).toEqual({ name: "hexx", level: 2, provenUses: 4, unchecked: 0, levelStartsAt: 4, nextLevelAt: 9, goals: [], exams: { verdict: "not enough yet", comparedOn: null, series: [] }, thenVsNow: [], judgeTrusted: false });
    expect(body.crew[1]).toMatchObject({ name: "jig", level: 0, provenUses: 0, nextLevelAt: 1 });
  });

  it("show nothing learned honestly, then the real log and files", async () => {
    const hub = await phoneHub();
    await hub.pair();
    expect((await hub.call("GET", "/api/learning")).body).toEqual({ crew: [] });
    teach(hub.hub.root);
    const { body } = await hub.call("GET", "/api/learning");
    expect(body.crew[0]).toMatchObject({ agent: "hexx", entries: [{ date: "2026-12-14", text: "Joints\nBolted beats glued. https://example.org/joints" }], files: [{ path: "creations/bridge/bridge.svg", kind: "creation", bytes: 6 }] });
    expect(JSON.stringify(body)).not.toContain(hub.hub.root);
  });

  it("serve a member's file in a sandbox, and nothing outside the school", async () => {
    const hub = await phoneHub();
    await hub.pair();
    teach(hub.hub.root);
    const shown = await hub.call("GET", "/api/learning/file/hexx/creations/bridge/bridge.svg");
    expect(shown.status).toBe(200);
    expect(shown.text).toBe("<svg/>");
    for (const path of ["/api/learning/file/hexx/..%2F..%2Fstreet.json", "/api/learning/file/../street.json", "/api/learning/file/hexx/%2E%2E/%2E%2E/street.json", "/api/learning/file/hexx/phone-token"]) {
      expect((await hub.call("GET", path)).status, path).toBe(404);
    }
  });

  it("open a whiteboard creation only from creations/, and only for a paired phone (step 130b)", async () => {
    const hub = await phoneHub();
    expect((await hub.call("GET", "/api/whiteboard/made/hexx/bridge/bridge.svg")).status).toBe(401);
    await hub.pair();
    teach(hub.hub.root);
    const shown = await hub.call("GET", "/api/whiteboard/made/hexx/bridge/bridge.svg");
    expect(shown.status).toBe(200);
    expect(shown.text).toBe("<svg/>");
    for (const path of ["/api/whiteboard/made/hexx/learned.md", "/api/whiteboard/made/hexx/..%2Flearned.md", "/api/whiteboard/made/hexx/%2E%2E/learned.md", "/api/whiteboard/made/../hexx/learned.md", "/api/whiteboard/made/hexx/"]) {
      expect((await hub.call("GET", path)).status, path).toBe(404);
    }
    expect([400, 404]).toContain((await hub.call("GET", "/api/whiteboard/made/hexx/%E0%A4%A")).status);
  });

  it("remember when the whiteboard was last seen and flag what's new since (step 133)", async () => {
    const hub = await phoneHub();
    expect((await hub.call("POST", "/api/whiteboard/seen")).status).toBe(401);
    await hub.pair();
    teach(hub.hub.root);
    const before = await hub.call("GET", "/api/whiteboard");
    expect(before.body).toMatchObject({ seenAt: null, gallery: [{ agent: "hexx", path: "bridge/bridge.svg", kind: "svg", newSinceSeen: true }] });
    const seen = await hub.call("POST", "/api/whiteboard/seen");
    expect(seen.status).toBe(200);
    const { seenAt } = seen.body as { seenAt: string };
    const after = await hub.call("GET", "/api/whiteboard");
    expect(after.body).toMatchObject({ seenAt, gallery: [{ newSinceSeen: false }] });
  });

  it("log taps and count them in the hub report", async () => {
    const hub = await phoneHub();
    await hub.pair();
    expect((await hub.call("POST", "/api/taps", { button: "shelf", label: "Shelf", screen: "home" })).body).toEqual({ logged: true });
    expect((await hub.call("POST", "/api/taps", {})).status).toBe(400);
    const { body } = await hub.call("GET", "/api/hub-report");
    expect(body.usage).toMatchObject({ taps: 1, used: [{ button: "shelf", label: "Shelf", count: 1 }] });
    expect(body.health.jobs).toEqual([]);
  });
});

describe("the art review routes (step 101)", () => {
  it("list waiting art, serve its picture and take an answer, only for a paired phone and only from the art folder", async () => {
    const hub = await phoneHub();
    const art = join(hub.hub.projectFolder, ".hub", "art");
    mkdirSync(art, { recursive: true });
    writeFileSync(join(art, "robot.png"), "png-bytes");
    writeFileSync(join(hub.hub.projectFolder, "secret.png"), "secret");
    writeFileSync(join(art, "review.json"), JSON.stringify([{ id: "robot", file: "robot.png", title: "Friendly robot" }, { id: "sneaky", file: "../../secret.png" }]));
    for (const [method, path] of [["GET", "/api/art"], ["GET", "/api/art/kite-shop/robot/picture"], ["POST", "/api/art/kite-shop/robot"]]) {
      expect((await hub.call(method, path, method === "POST" ? { answer: "approve" } : undefined)).status, path).toBe(401);
    }
    await hub.pair();
    expect((await hub.call("GET", "/api/art")).body).toEqual({ pieces: [expect.objectContaining({ project: PHONE_PROJECT, id: "robot", picture: "/api/art/kite-shop/robot/picture" })], more: 0 });
    const picture = await hub.call("GET", "/api/art/kite-shop/robot/picture");
    expect(picture.status).toBe(200);
    expect(picture.text).toBe("png-bytes");
    for (const path of ["/api/art/kite-shop/sneaky/picture", "/api/art/kite-shop/..%2F..%2Fsecret.png/picture", "/api/art/kite-shop/%2E%2E/picture", "/api/art/other/robot/picture", "/api/art/kite-shop/robot/other"]) {
      expect((await hub.call("GET", path)).status, path).toBe(404);
    }
    expect((await hub.call("POST", "/api/art/kite-shop/robot", { answer: "edit" })).status).toBe(400);
    expect((await hub.call("POST", "/api/art/kite-shop/robot", { answer: "edit", note: "Bigger smile" })).body).toEqual({ saved: true });
    expect((await hub.call("GET", "/api/art")).body).toEqual({ pieces: [], more: 0 });
    expect((await hub.call("GET", "/api/art/kite-shop/robot/picture")).status).toBe(404);
    expect((await hub.call("POST", "/api/art/kite-shop/robot", { answer: "deny" })).status).toBe(404);
  });
});
