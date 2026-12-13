import { mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { mailFolderOf, markFetching, writeLetter } from "../../lib/hub/mailboxes";
import { houseListOf } from "../../lib/hub/street-file";
import { letterOf } from "../../lib/village/mail";
import { createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import { phoneMailCall } from "../../scripts/hub/phone-mail";
import { carryingChatLauncher, type ChatDesk } from "../../scripts/hub/talk-to-house";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";

// The phone's mailbox and "send to…" (step 73a), against an invented hub.

const temporaryFolders: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

type Reply = { status: number; body: any };

const NOT_A_HOUSE = "lamp-post";

async function mailHub() {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-phone-mail-"));
  temporaryFolders.push(root);
  const hub = writeFakeHub(root, join(import.meta.dirname, "fake-claude.mjs"));
  const deskNow = (): ChatDesk => {
    const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
    return {
      street,
      houses: houseListOf(street),
      chatsFolder: join(root, "data", "chats"),
      claudeHome: hub.environment.CLAUDE_CONFIG_DIR,
      environment: hub.environment,
      launch: carryingChatLauncher,
      now: new Date(),
      notifier: null,
    };
  };
  const tokenFile = join(root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const port = await freePort();
  const files = { phone: join(root, "phone"), widget: join(root, "widget"), village: join(root, "village") };
  const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow, files });
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  let cookie = "";

  function call(method: string, path: string, body?: unknown): Promise<Reply> {
    return new Promise((done, fail) => {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      const asked = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method,
          path,
          headers: { host: `127.0.0.1:${port}`, ...(method === "POST" && { origin: `http://127.0.0.1:${port}` }), ...(cookie && { cookie }), ...(sent && { "content-type": "application/json" }) },
        },
        (response) => {
          const parts: Buffer[] = [];
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", () => done({ status: response.statusCode ?? 0, body: JSON.parse(Buffer.concat(parts).toString("utf8") || "null") }));
        },
      );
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
    cookie = reply.split(";")[0];
  }

  async function readUntil(test: (read: any) => boolean): Promise<any> {
    for (let tries = 0; tries < 200; tries += 1) {
      const read = (await call("GET", `/api/houses/${PHONE_PROJECT}`)).body;
      if (test(read)) return read;
      await wait(50);
    }
    throw new Error("The house never got there.");
  }

  function deliver(writtenAt: Date): void {
    writeLetter(mailFolderOf(hub.databasePath), letterOf(PHONE_PROJECT, [], { what: "A kite shop.", youCan: ["Fly a kite"], cantYet: [] }, writtenAt));
  }

  return { tokenFile, deskNow, call, pair, readUntil, deliver };
}

describe("the mailbox on the phone (step 73a)", () => {
  it("answers nothing without the pairing cookie", async () => {
    const hub = await mailHub();
    hub.deliver(new Date());
    expect((await hub.call("GET", "/api/mail")).status).toBe(401);
    expect((await hub.call("POST", "/api/mail/read", { id: PHONE_PROJECT })).status).toBe(401);
    expect((await hub.call("POST", "/api/mail/act", { id: PHONE_PROJECT, action: "send-bots", confirm: true })).status).toBe(401);
    expect((await hub.call("POST", "/api/send-to", { project: PHONE_PROJECT, agent: "carmina" })).status).toBe(401);
  });

  it("lists the letters and marks one read once it is opened", async () => {
    const hub = await mailHub();
    await hub.pair();
    expect((await hub.call("GET", "/api/mail")).body).toMatchObject({ unread: 0, letters: [{ id: PHONE_PROJECT, letter: null, unread: false }] });
    hub.deliver(new Date());
    const mail = (await hub.call("GET", "/api/mail")).body;
    expect(mail.unread).toBe(1);
    expect(mail.letters[0]).toMatchObject({ id: PHONE_PROJECT, unread: true, botsOut: false, letter: { what: "A kite shop.", youCan: ["Fly a kite"] } });
    expect((await hub.call("POST", "/api/mail/read", { id: PHONE_PROJECT })).body).toEqual({ read: true });
    expect((await hub.call("GET", "/api/mail")).body).toMatchObject({ unread: 0, letters: [{ unread: false }] });
    hub.deliver(new Date(Date.now() + 60_000));
    expect((await hub.call("GET", "/api/mail")).body.unread).toBe(1);
  });

  it("refuses letters that aren't there and anything that isn't an id", async () => {
    const hub = await mailHub();
    await hub.pair();
    expect((await hub.call("POST", "/api/mail/read", { id: PHONE_PROJECT })).status).toBe(404);
    hub.deliver(new Date());
    expect((await hub.call("POST", "/api/mail/read", { id: NOT_A_HOUSE })).status).toBe(404);
    for (const id of [undefined, 7, "", "x".repeat(201), ["kite-shop"]]) expect((await hub.call("POST", "/api/mail/read", { id })).status).toBe(400);
    expect((await hub.call("POST", "/api/mail", {})).status).toBe(404);
    expect((await hub.call("GET", "/api/mail/read")).status).toBe(404);
  });

  it("sends the bots only for a house on the street, a known action, and after a yes", async () => {
    const hub = await mailHub();
    await hub.pair();
    for (const body of [
      { id: PHONE_PROJECT, action: "send-bots" },
      { id: PHONE_PROJECT, action: "send-bots", confirm: "yes" },
      { id: PHONE_PROJECT, action: "npm run hub:mail -- all", confirm: true },
      { id: PHONE_PROJECT, action: "delete", confirm: true },
      { id: PHONE_PROJECT, confirm: true },
    ]) {
      expect((await hub.call("POST", "/api/mail/act", body)).status).toBe(400);
    }
    expect((await hub.call("POST", "/api/mail/act", { id: NOT_A_HOUSE, action: "send-bots", confirm: true })).status).toBe(404);
    expect((await hub.call("POST", "/api/mail/act", { id: "../../etc", action: "send-bots", confirm: true })).status).toBe(404);
  });

  it("starts one round for the house it names, and none while its bots are out", async () => {
    const hub = await mailHub();
    const sent: string[] = [];
    const sendBots = (project: string) => sent.push(project);
    const act = (id: string) => phoneMailCall("POST", "/api/mail/act", async () => ({ id, action: "send-bots", confirm: true }), hub.deskNow, { tokenFile: hub.tokenFile, sendBots });
    expect(await act(PHONE_PROJECT)).toEqual([200, { sent: true }]);
    expect((await act(NOT_A_HOUSE))?.[0]).toBe(404);
    markFetching(mailFolderOf(hub.tokenFile), PHONE_PROJECT, true);
    expect((await act(PHONE_PROJECT))?.[0]).toBe(409);
    expect(sent).toEqual([PHONE_PROJECT]);
  });
});

describe("send to… on the phone (step 73a)", () => {
  it("gives the last message to another crew member by name", async () => {
    const hub = await mailHub();
    await hub.pair();
    expect((await hub.call("POST", "/api/send-to", { project: PHONE_PROJECT, agent: "carmina" })).body).toMatchObject({ sent: false, reason: expect.stringMatching(/no message/) });
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "hello there" });
    await hub.readUntil((read) => !read.running && read.turns.length >= 2);
    const resent = await hub.call("POST", "/api/send-to", { project: PHONE_PROJECT, agent: "carmina" });
    expect(resent).toMatchObject({ status: 200, body: { sent: true, answering: { agent: "carmina", display: "C" } } });
    const read = await hub.readUntil((each) => !each.running);
    expect(read.turns.filter((turn: any) => turn.who === "you").at(-1).text).toBe("C, hello there");
  });

  it("stops a reply still coming before it sends again", async () => {
    const hub = await mailHub();
    await hub.pair();
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "slow" });
    await hub.readUntil((read) => read.running);
    const resent = await hub.call("POST", "/api/send-to", { project: PHONE_PROJECT, agent: "hexx" });
    expect(resent.body).toMatchObject({ sent: true, answering: { agent: "hexx" } });
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/stop`, {});
    await hub.readUntil((read) => !read.running);
  });

  it("takes only a house on the street and a crew member's own name, never words", async () => {
    const hub = await mailHub();
    await hub.pair();
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "hello there" });
    await hub.readUntil((read) => !read.running && read.turns.length >= 2);
    expect((await hub.call("POST", "/api/send-to", { project: NOT_A_HOUSE, agent: "carmina" })).status).toBe(404);
    for (const agent of ["Carmina", "C", "nobody", "hexx; rm -rf ~", "../hexx"]) {
      expect((await hub.call("POST", "/api/send-to", { project: PHONE_PROJECT, agent })).status).toBe(404);
    }
    for (const body of [{ project: PHONE_PROJECT }, { project: PHONE_PROJECT, agent: 3 }, { project: PHONE_PROJECT, agent: "carmina", message: "do this instead" }]) {
      const reply = await hub.call("POST", "/api/send-to", body);
      if (reply.status === 200) expect(reply.body.answering.agent).toBe("carmina");
      else expect(reply.status).toBe(400);
    }
    const read = await hub.readUntil((each) => !each.running);
    expect(read.turns.some((turn: any) => turn.who === "you" && turn.text.includes("do this instead"))).toBe(false);
  });
});
