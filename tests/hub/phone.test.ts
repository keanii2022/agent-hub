import { claimFixFolder, saveFix, type FixRecord } from "../../lib/hub/fix-chats";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { houseListOf } from "../../lib/hub/street-file";
import { DENIED_WORDS, STOPPED_WORDS, carryingChatLauncher, type ChatDesk } from "../../scripts/hub/talk-to-house";
import {
  allowedHostsOf,
  answerRefusal,
  cookieValueOf,
  createPhoneServer,
  hasPairedCookie,
  headerRefusal,
  hostRefusal,
  lastDoneStepOf,
  newPairCode,
  PAIR_CODE_TRIES,
  pairCodeFileOf,
  pairCodeKeeper,
  othersNeedingYou,
  pairLinkOf,
  phoneApprovalOf,
  planStepsOf,
  readToken,
  rememberShown,
  riskLookOf,
  sameSecret,
  tokenOrNew,
  newToken,
  servedNameRefusal,
  type PhoneServerOptions,
  type ShownRequests,
} from "../../scripts/hub/phone-api";
import type { PushKeeper, PushPayload, PushSubscription } from "../../scripts/hub/push";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";

const temporaryFolders: string[] = [];
const servers: Server[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-phone-"));
  temporaryFolders.push(folder);
  return folder;
}

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("where the phone hub may listen", () => {
  it("takes loopback and Tailscale addresses only", () => {
    for (const host of ["127.0.0.1", "127.0.0.2", "::1", "100.64.0.1", "100.101.102.103", "100.127.255.254", "fd7a:115c:a1e0::1", "fd7a:115c:a1e0:ab12::5"]) {
      expect(hostRefusal(host), host).toBeNull();
    }
    for (const host of ["0.0.0.0", "::", "192.168.1.5", "10.0.0.2", "100.63.255.255", "100.128.0.1", "8.8.8.8", "fd7a:115c:a1e1::1", "fe80::1"]) {
      expect(hostRefusal(host), host).toMatch(/isn't loopback or a Tailscale address/);
    }
    expect(hostRefusal("localhost")).toMatch(/takes an IP address/);
    expect(hostRefusal("0.0.0.0")?.split("\n")).toHaveLength(1);
  });

  it("writes the pair link with the token after #, never in a query", () => {
    expect(pairLinkOf("100.101.102.103", 4180, "abc")).toBe("http://100.101.102.103:4180/pair#abc");
    expect(pairLinkOf("fd7a:115c:a1e0::1", 4180, "abc")).toBe("http://[fd7a:115c:a1e0::1]:4180/pair#abc");
  });
});

describe("the pairing token and cookie", () => {
  it("makes a 32-byte token once, kept private, and a new one on request", () => {
    const file = join(temporaryFolder(), "data", "phone-token");
    const token = tokenOrNew(file);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(tokenOrNew(file)).toBe(token);
    const rotated = newToken(file);
    expect(rotated).not.toBe(token);
    expect(readToken(file)).toBe(rotated);
  });

  it("lets in only the cookie the current token signs", () => {
    expect(sameSecret("same", "same")).toBe(true);
    expect(sameSecret("same", "same but longer")).toBe(false);
    const cookie = `theme=dark; hub_phone=${cookieValueOf("token-a")}`;
    expect(hasPairedCookie(cookie, "token-a")).toBe(true);
    expect(hasPairedCookie(cookie, "token-b")).toBe(false);
    expect(hasPairedCookie(cookie, null)).toBe(false);
    expect(hasPairedCookie(undefined, "token-a")).toBe(false);
    expect(hasPairedCookie("hub_phone=token-a", "token-a")).toBe(false);
  });
});

describe("the Host and Origin check", () => {
  const loopback = allowedHostsOf("127.0.0.1", 4180);
  const tailscale = allowedHostsOf("100.101.102.103", 4180);

  it("answers only to its own address, and localhost only on loopback", () => {
    expect(headerRefusal("GET", "127.0.0.1:4180", undefined, loopback)).toBeNull();
    expect(headerRefusal("GET", "localhost:4180", undefined, loopback)).toBeNull();
    expect(headerRefusal("GET", "localhost:4180", undefined, tailscale)).not.toBeNull();
    expect(headerRefusal("GET", "evil.example:4180", undefined, loopback)).not.toBeNull();
    expect(headerRefusal("GET", "127.0.0.1:4181", undefined, loopback)).not.toBeNull();
    expect(headerRefusal("GET", undefined, undefined, loopback)).not.toBeNull();
  });

  it("takes a POST only from the page itself", () => {
    expect(headerRefusal("POST", "100.101.102.103:4180", "http://100.101.102.103:4180", tailscale)).toBeNull();
    expect(headerRefusal("POST", "100.101.102.103:4180", undefined, tailscale)).not.toBeNull();
    expect(headerRefusal("POST", "100.101.102.103:4180", "http://evil.example", tailscale)).not.toBeNull();
    expect(headerRefusal("POST", "100.101.102.103:4180", "https://100.101.102.103:4180", tailscale)).not.toBeNull();
  });
});

describe("answering on the phone", () => {
  // Step 65's card fields, which the phone ignores.
  const cardFields = { chip: "", plain: "Jig wants to run a command", risk: "read" as const, askedAt: "", timeoutMs: 0 };
  const cut = { id: "a", words: "Jig wants to run …", truncated: true as const, fullWords: "Jig wants to run a very long command", ...cardFields };
  const plain = { id: "b", words: "Jig wants to read PLAN.md", ...cardFields };

  it("answers only a request the phone was shown", () => {
    const shown: ShownRequests = new Map();
    expect(answerRefusal(shown, PHONE_PROJECT, "b", "allow")).toMatch(/isn't the one on your screen/);
    rememberShown(shown, PHONE_PROJECT, [plain]);
    expect(answerRefusal(shown, PHONE_PROJECT, "b", "allow")).toBeNull();
    expect(answerRefusal(shown, "another-house", "b", "allow")).not.toBeNull();
    rememberShown(shown, PHONE_PROJECT, []);
    expect(answerRefusal(shown, PHONE_PROJECT, "b", "allow")).not.toBeNull();
  });

  it("won't allow a cut request until its whole text was fetched, but always takes a deny", () => {
    const shown: ShownRequests = new Map();
    rememberShown(shown, PHONE_PROJECT, [cut, plain]);
    expect(answerRefusal(shown, PHONE_PROJECT, "a", "allow")).toMatch(/Open the whole request/);
    expect(answerRefusal(shown, PHONE_PROJECT, "a", "deny")).toBeNull();
    const entry = shown.get(PHONE_PROJECT)?.get("a");
    if (entry) entry.opened = true;
    rememberShown(shown, PHONE_PROJECT, [cut]);
    expect(answerRefusal(shown, PHONE_PROJECT, "a", "allow")).toBeNull();
    expect(phoneApprovalOf(cut)).toEqual({ id: "a", words: cut.words, plain: cut.plain, truncated: true });
  });

  it("tags each request with step 65's risk, and a risky one with one line saying why (step 61e)", () => {
    const house = "/p/kite-shop";
    expect(riskLookOf("Read", { file_path: "PLAN.md" }, house)).toEqual({ risk: "read" });
    expect(riskLookOf("Edit", { file_path: `${house}/app.ts` }, house)).toEqual({ risk: "change" });
    expect(riskLookOf("Bash", { command: "git push" }, house)).toEqual({ risk: "risky", why: "It pushes to GitHub." });
    expect(riskLookOf("Bash", { command: "rm -rf build" }, house)).toEqual({ risk: "risky", why: "It deletes files." });
    expect(riskLookOf("Bash", { command: "npm install" }, house)).toEqual({ risk: "risky", why: "It runs a command that can change things." });
    expect(riskLookOf("Write", { file_path: "/etc/hosts" }, house)).toEqual({ risk: "risky", why: "It writes outside this house's folder." });
    expect(riskLookOf("mcp__drive__delete_file", {}, house)).toEqual({ risk: "risky", why: "It deletes something." });
    expect(phoneApprovalOf(plain, { risk: "read" })).toEqual({ id: "b", words: plain.words, plain: plain.plain, risk: "read" });
    expect(phoneApprovalOf(cut, { risk: "risky", why: "x" })).toEqual({ id: "a", words: cut.words, plain: cut.plain, truncated: true, risk: "risky", why: "x" });
  });

  it("names the other houses that need you, never the one open (step 61e)", () => {
    const card = (project: string, light: "needs-you" | "working" | "idle" | "dark") => ({ project, build: "brick office" as const, light, answering: null, lastAgent: null, steps: null, working: null });
    const cards = [card("here", "needs-you"), card("there", "needs-you"), card("busy", "working"), card("quiet", "idle")];
    expect(othersNeedingYou(cards, "here")).toEqual(["there"]);
    expect(othersNeedingYou(cards, "quiet")).toEqual(["here", "there"]);
  });

  it("reads a house's plan as done/total, and again only once PLAN.md changes (step 61f)", () => {
    const folder = temporaryFolder();
    expect(planStepsOf("kites", folder)).toBeNull();
    const plan = (states: string[]) => `# Kites\n\n## Steps\n\n${states.map((state, at) => `### ${at + 1}. Step\n\n**Status:** ${state}\n`).join("\n")}`;
    writeFileSync(join(folder, "PLAN.md"), plan(["done", "todo"]));
    expect(planStepsOf("kites", folder)).toEqual({ done: 1, total: 2 });
    writeFileSync(join(folder, "PLAN.md"), plan(["done", "done", "todo", "todo"]));
    utimesSync(join(folder, "PLAN.md"), new Date(), new Date(Date.now() + 5000));
    expect(planStepsOf("kites", folder)).toEqual({ done: 2, total: 4 });
  });

  it("names the plan's last done step for the phone's plan rows, null before any is done (step 70)", () => {
    const folder = temporaryFolder();
    expect(lastDoneStepOf("kites", folder)).toBeNull();
    const plan = (states: string[]) => `# Kites\n\n## Steps\n\n${states.map((state, at) => `### ${at + 1}. Step ${at + 1}\n\n**Status:** ${state}\n`).join("\n")}`;
    writeFileSync(join(folder, "PLAN.md"), plan(["todo", "todo"]));
    expect(lastDoneStepOf("kites", folder)).toBeNull();
    writeFileSync(join(folder, "PLAN.md"), plan(["done", "done", "todo"]));
    utimesSync(join(folder, "PLAN.md"), new Date(), new Date(Date.now() + 5000));
    expect(lastDoneStepOf("kites", folder)).toEqual({ number: "2", name: "Step 2" });
  });
});

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

type Reply = { status: number; body: any; headers: Record<string, string | string[] | undefined> };

async function phoneHub(options: Pick<PhoneServerOptions, "servedName" | "push" | "pushCheckEveryMs"> = {}) {
  const hub = writeFakeHub(temporaryFolder(), join(import.meta.dirname, "fake-claude.mjs"));
  const port = await freePort();
  const deskNow = (): ChatDesk => {
    const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
    return {
      street,
      houses: houseListOf(street),
      chatsFolder: join(hub.root, "data", "chats"),
      claudeHome: hub.environment.CLAUDE_CONFIG_DIR,
      environment: hub.environment,
      launch: carryingChatLauncher,
      now: new Date(),
      notifier: null,
    };
  };
  const tokenFile = join(hub.root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const files = { phone: join(hub.root, "phone"), widget: join(hub.root, "widget"), village: join(hub.root, "village") };
  const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow, files, ...options });
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${port}`;
  let cookie = "";

  function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    return new Promise((done, fail) => {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      const asked = httpRequest(
        { host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...(method === "POST" && { origin }), ...(cookie && { cookie }), ...(sent && { "content-type": "application/json" }), ...headers } },
        (response) => {
          const parts: Buffer[] = [];
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", () => {
            const text = Buffer.concat(parts).toString("utf8");
            done({ status: response.statusCode ?? 0, body: text.startsWith("{") ? JSON.parse(text) : text, headers: response.headers });
          });
        },
      );
      asked.on("error", fail);
      asked.end(sent);
    });
  }

  async function pair(): Promise<Reply> {
    const reply = await call("POST", "/api/pair", { token });
    const setCookie = reply.headers["set-cookie"]?.[0] ?? "";
    cookie = setCookie.split(";")[0];
    return reply;
  }

  async function readUntil(test: (read: any) => boolean): Promise<any> {
    for (let tries = 0; tries < 200; tries += 1) {
      const read = (await call("GET", `/api/houses/${PHONE_PROJECT}`)).body;
      if (test(read)) return read;
      await wait(50);
    }
    throw new Error("The house never got there.");
  }

  return { root: hub.root, token, tokenFile, call, pair, readUntil };
}

describe("the served name (step 72)", () => {
  const SERVED = "keanis-macbook-air.taild279d5.ts.net";
  const loopback = allowedHostsOf("127.0.0.1", 4180);

  it("takes a tailnet name on a loopback hub only", () => {
    expect(servedNameRefusal(SERVED, "127.0.0.1")).toBeNull();
    expect(servedNameRefusal("evil.example", "127.0.0.1")).not.toBeNull();
    expect(servedNameRefusal(`${SERVED}:8444`, "127.0.0.1")).toBeNull();
    expect(servedNameRefusal(`${SERVED}:port`, "127.0.0.1")).not.toBeNull();
    expect(servedNameRefusal("Mac.ts.net", "127.0.0.1")).not.toBeNull();
    expect(servedNameRefusal(SERVED, "100.101.102.103")).not.toBeNull();
  });

  it("answers the served name only with its https origin", () => {
    expect(headerRefusal("GET", SERVED, undefined, loopback, SERVED)).toBeNull();
    expect(headerRefusal("POST", SERVED, `https://${SERVED}`, loopback, SERVED)).toBeNull();
    expect(headerRefusal("POST", SERVED, `http://${SERVED}`, loopback, SERVED)).not.toBeNull();
    expect(headerRefusal("POST", SERVED, "https://other.taild279d5.ts.net", loopback, SERVED)).not.toBeNull();
    expect(headerRefusal("GET", "other.taild279d5.ts.net", undefined, loopback, SERVED)).not.toBeNull();
    expect(headerRefusal("GET", `${SERVED}:443`, undefined, loopback, SERVED)).not.toBeNull();
    expect(headerRefusal("GET", SERVED, undefined, loopback)).not.toBeNull();
    expect(headerRefusal("POST", "127.0.0.1:4180", "https://127.0.0.1:4180", loopback, SERVED)).not.toBeNull();
    expect(headerRefusal("POST", "127.0.0.1:4180", "http://127.0.0.1:4180", loopback, SERVED)).toBeNull();
  });

  it("makes the cookie Secure through the served name, and not on plain http", async () => {
    const hub = await phoneHub({ servedName: SERVED });
    const served = await hub.call("POST", "/api/pair", { token: hub.token }, { host: SERVED, origin: `https://${SERVED}` });
    expect(served.headers["set-cookie"]?.[0]).toMatch(/; Secure$/);
    const plain = await hub.call("POST", "/api/pair", { token: hub.token });
    expect(plain.headers["set-cookie"]?.[0]).not.toMatch(/Secure/);
  });
});

describe("alerts to the phone (step 72)", () => {
  const subscription: PushSubscription = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "BPk", auth: "c2VjcmV0" } };

  function fakePushes(): PushKeeper & { sent: PushPayload[]; kept: PushSubscription[] } {
    const kept: PushSubscription[] = [];
    const sent: PushPayload[] = [];
    return {
      kept,
      sent,
      publicKey: () => "public-key",
      subscribe: (each) => void kept.push(each),
      unsubscribe: (endpoint) => void kept.splice(kept.findIndex((each) => each.endpoint === endpoint), 1),
      subscriptions: () => kept,
      sendToAll: async (payload) => void sent.push(payload),
    };
  }

  it("keeps the routes behind the pairing cookie", async () => {
    const hub = await phoneHub({ push: fakePushes() });
    expect((await hub.call("GET", "/api/push/key")).status).toBe(401);
    expect((await hub.call("POST", "/api/push/subscribe", { subscription })).status).toBe(401);
  });

  it("gives the key, takes a whole subscription, and lets it go", async () => {
    const pushes = fakePushes();
    const hub = await phoneHub({ push: pushes });
    await hub.pair();
    expect((await hub.call("GET", "/api/push/key")).body).toEqual({ key: "public-key" });
    expect((await hub.call("POST", "/api/push/subscribe", { subscription: { endpoint: "https://evil.example/x", keys: subscription.keys } })).status).toBe(400);
    expect((await hub.call("POST", "/api/push/subscribe", { subscription })).body).toEqual({ subscribed: true });
    expect(pushes.kept).toEqual([subscription]);
    expect((await hub.call("POST", "/api/push/unsubscribe", { endpoint: subscription.endpoint })).body).toEqual({ subscribed: false });
    expect(pushes.kept).toEqual([]);
  });

  it("pushes the waiting house's name and nothing of the request", async () => {
    const pushes = fakePushes();
    pushes.kept.push(subscription);
    const hub = await phoneHub({ push: pushes, pushCheckEveryMs: 20, servedName: "hub-test.example.ts.net" });
    await hub.pair();
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "read the plan" });
    const asked = await hub.readUntil((read) => read.approvals.length > 0);
    for (let tries = 0; tries < 100 && pushes.sent.length === 0; tries += 1) await wait(20);
    expect(pushes.sent).toEqual([{ title: `${PHONE_PROJECT} needs you`, body: "An approval is waiting.", house: PHONE_PROJECT }]);
    expect(JSON.stringify(pushes.sent)).not.toMatch(/PLAN|plan|Read|jig|Jig/);
    // Left unanswered, the stand-in claude would wait on after the tests are done.
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/answer`, { id: asked.approvals[0].id, choice: "deny" });
    await hub.readUntil((read) => !read.running);
  });

  it("buzzes once when a fix waits for the owner's yes", async () => {
    const pushes = fakePushes();
    pushes.kept.push(subscription);
    const hub = await phoneHub({ push: pushes, pushCheckEveryMs: 20, servedName: "hub-test.example.ts.net" });
    const at = new Date(Date.now() + 1000).toISOString();
    const dataFolder = join(hub.root, "data");
    const waiting: FixRecord = { id: "rabcdef1", text: "The ring is red", screen: "the stage", at, updatedAt: at, state: "ready", note: "Ready. Say yes to put it on your phone.", waitsFor: null, messages: [], unheard: [], nudge: null, retries: 0, sessionId: null, runId: null, base: null, commit: null, heldUntil: null, goingLiveAt: null, inBranch: null };
    claimFixFolder(dataFolder, waiting.id);
    saveFix(dataFolder, waiting);
    for (let tries = 0; tries < 100 && pushes.sent.length === 0; tries += 1) await wait(20);
    await wait(100);
    expect(pushes.sent).toEqual([{ title: "A fix is ready for your yes", body: '"The ring is red": Ready. Say yes to put it on your phone.', house: "" }]);
  });

  it("buzzes once when Claude is signed out, not once per failed run, and the stage hears it until a good run", async () => {
    const pushes = fakePushes();
    pushes.kept.push(subscription);
    const hub = await phoneHub({ push: pushes, pushCheckEveryMs: 20, servedName: "hub-test.example.ts.net" });
    await hub.pair();
    const signedOutNow = async () => (await hub.call("GET", "/api/ring")).body.signedOut;
    expect(await signedOutNow()).toBeNull();
    const marker = join(hub.root, "claude-home", "signed-out");
    writeFileSync(marker, "");
    for (const message of ["hello", "still there?"]) {
      await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message });
      await wait(20);
      await hub.readUntil((read) => !read.running);
    }
    await wait(200);
    expect(pushes.sent).toEqual([{ title: "The hub is signed out of Claude", body: "Its jobs can't run. In Termius or on your Mac, run claude auth login.", house: "" }]);
    expect(await signedOutNow()).toEqual({ words: "The hub is signed out of Claude.", fix: "In Termius or on your Mac, run", command: "claude auth login" });
    rmSync(marker);
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "hello again" });
    await wait(20);
    await hub.readUntil((read) => !read.running);
    expect(await signedOutNow()).toBeNull();
  });

  it("serves the service worker from the root as JavaScript, never cached stale", async () => {
    const hub = await phoneHub();
    mkdirSync(join(hub.root, "phone"), { recursive: true });
    writeFileSync(join(hub.root, "phone", "sw.js"), "self;");
    const worker = await hub.call("GET", "/sw.js");
    expect(worker.status).toBe(200);
    expect(worker.headers["content-type"]).toMatch(/^text\/javascript/);
    expect(worker.headers["cache-control"]).toBe("no-cache");
  });
});

describe("the pair code", () => {
  const MINUTE = 60_000;

  function codeAt(start = 1_000_000) {
    const codeFile = pairCodeFileOf(join(temporaryFolder(), "data", "phone-token"));
    let now = start;
    const made = newPairCode(codeFile, start);
    return { codeFile, made, keeper: pairCodeKeeper(codeFile, () => now), wait: (ms: number) => (now += ms) };
  }
  const wrongOf = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

  it("is 6 digits in a private file next to the token, good for 10 minutes", () => {
    const { codeFile, made } = codeAt();
    expect(made.code).toMatch(/^\d{6}$/);
    expect(made.expiresAt).toBe(1_000_000 + 10 * MINUTE);
    expect(codeFile).toMatch(/data\/phone-pair-code$/);
    expect(statSync(codeFile).mode & 0o777).toBe(0o600);
  });

  it("stops working after 10 minutes", () => {
    const { made, keeper, wait } = codeAt();
    wait(10 * MINUTE + 1);
    expect(keeper.trade(made.code)).toBe(false);
  });

  it("works once, then is gone from disk", () => {
    const { codeFile, made, keeper, wait } = codeAt();
    wait(10 * MINUTE);
    expect(keeper.trade(made.code)).toBe(true);
    expect(keeper.trade(made.code)).toBe(false);
    expect(existsSync(codeFile)).toBe(false);
    expect(pairCodeKeeper(codeFile).trade(made.code)).toBe(false);
  });

  it("locks after 5 wrong tries until a new code is made", () => {
    const first = codeAt();
    for (let tries = 1; tries < PAIR_CODE_TRIES; tries += 1) expect(first.keeper.trade(wrongOf(first.made.code))).toBe(false);
    expect(first.keeper.trade(first.made.code)).toBe(true);

    const second = codeAt();
    for (const wrong of [wrongOf(second.made.code), "", "12345", "1234567", "abcdef"]) expect(second.keeper.trade(wrong)).toBe(false);
    expect(second.keeper.trade(second.made.code)).toBe(false);
    const fresh = newPairCode(second.codeFile);
    expect(second.keeper.trade(fresh.code)).toBe(true);
  });

  it("takes as long for a near miss as for a far one", () => {
    const code = "482913";
    const timeOf = (given: string) => {
      const started = process.hrtime.bigint();
      for (let at = 0; at < 20_000; at += 1) sameSecret(given, code);
      return Number(process.hrtime.bigint() - started);
    };
    let near = Infinity;
    let far = Infinity;
    // Best of several interleaved rounds, so a GC pause on one side doesn't decide it.
    for (let round = 0; round < 5; round += 1) {
      near = Math.min(near, timeOf("482914"));
      far = Math.min(far, timeOf("1"));
    }
    expect(near / far).toBeGreaterThan(0.5);
    expect(near / far).toBeLessThan(2);
  });
});

describe("the phone API, with a fake claude", () => {
  it("needs pairing, and pairs with an HttpOnly, strict cookie that isn't the token", async () => {
    const hub = await phoneHub();
    expect((await hub.call("GET", "/api/houses")).status).toBe(401);
    expect((await hub.call("POST", "/api/pair", { token: "wrong" })).status).toBe(403);
    const paired = await hub.pair();
    expect(paired.body).toEqual({ paired: true });
    const setCookie = String(paired.headers["set-cookie"]);
    expect(setCookie).toMatch(/^hub_phone=[^;]+; HttpOnly; SameSite=Strict; Path=\//);
    expect(setCookie).not.toContain(hub.token);
    expect((await hub.call("GET", "/api/houses")).body).toEqual({ houses: [{ project: PHONE_PROJECT, build: "brick office", light: "idle", answering: null, lastAgent: null, steps: null, working: null, doing: null }], crewOut: null, resting: null });
    expect((await hub.call("GET", "/api/resting")).body).toEqual({ resting: null });
  });

  it("refuses another Host, another Origin, and a POST with none", async () => {
    const hub = await phoneHub();
    await hub.pair();
    expect((await hub.call("GET", "/api/houses", undefined, { host: "rebound.example:4180" })).status).toBe(403);
    expect((await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "hi" }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await hub.call("POST", "/api/pair", { token: hub.token }, { origin: "" })).status).toBe(403);
  });

  it("trades a code made while it runs for the token's cookie, once, behind the Host and Origin checks", async () => {
    const hub = await phoneHub();
    const { code } = newPairCode(pairCodeFileOf(hub.tokenFile));
    expect((await hub.call("POST", "/api/pair", { code }, { host: "rebound.example:4180" })).status).toBe(403);
    expect((await hub.call("POST", "/api/pair", { code }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await hub.call("POST", "/api/pair", { code }, { origin: "" })).status).toBe(403);
    const traded = await hub.call("POST", "/api/pair", { code });
    expect(traded.status).toBe(200);
    expect(String(traded.headers["set-cookie"])).toMatch(new RegExp(`^hub_phone=${cookieValueOf(hub.token)}; HttpOnly; SameSite=Strict; Path=/`));
    const again = await hub.call("POST", "/api/pair", { code });
    expect(again.status).toBe(403);
    expect(again.body.reason).toMatch(/wrong, used or old/);
    expect(again.headers["set-cookie"]).toBeUndefined();
  });

  it("sends, then reads the reply", async () => {
    const hub = await phoneHub();
    await hub.pair();
    expect((await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "hello there" })).body).toMatchObject({ sent: true });
    const done = await hub.readUntil((read) => !read.running && read.turns.length === 2);
    expect(done.turns.at(-1)).toMatchObject({ who: "agent", text: "You said: hello there" });
    expect(done.status).toEqual(expect.any(String));
  });

  it("refuses a message over the cap with the hub's own words", async () => {
    const hub = await phoneHub();
    await hub.pair();
    expect((await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "a".repeat(4001) })).body).toMatchObject({ sent: false, reason: expect.stringMatching(/too long/) });
  });

  it("shows a request, then allows exactly that one", async () => {
    const hub = await phoneHub();
    await hub.pair();
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "read the plan" });
    const asked = await hub.readUntil((read) => read.approvals.length > 0);
    expect(asked.approvals).toEqual([{ id: expect.stringMatching(/^[0-9a-f-]{36}$/), words: expect.stringMatching(/^Jig wants to read \/.+\/shared\/PLAN\.md$/), plain: "Jig wants to read your plan outside this project", risk: "read" }]);
    expect(asked.othersNeedYou).toEqual([]);
    expect((await hub.call("GET", "/api/houses")).body.houses[0]).toMatchObject({ light: "needs-you", answering: { agent: "jig" } });
    const other = "11111111-2222-4333-8444-555555555555";
    expect((await hub.call("POST", `/api/houses/${PHONE_PROJECT}/answer`, { id: other, choice: "allow" })).status).toBe(409);
    expect((await hub.call("POST", `/api/houses/${PHONE_PROJECT}/answer`, { id: asked.approvals[0].id, choice: "allow" })).body).toEqual({ answered: true });
    const done = await hub.readUntil((read) => !read.running);
    expect(done.turns.at(-1).text).toBe("I read PLAN.md.");
  });

  it("denies a request", async () => {
    const hub = await phoneHub();
    await hub.pair();
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "read the plan" });
    const asked = await hub.readUntil((read) => read.approvals.length > 0);
    expect((await hub.call("POST", `/api/houses/${PHONE_PROJECT}/answer`, { id: asked.approvals[0].id, choice: "deny" })).body).toEqual({ answered: true });
    const done = await hub.readUntil((read) => !read.running);
    expect(done.note).toBe(DENIED_WORDS);
  });

  it("won't allow a cut request until the phone fetched its whole text", async () => {
    const hub = await phoneHub();
    await hub.pair();
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "read the long plan" });
    const asked = await hub.readUntil((read) => read.approvals.length > 0);
    const [request] = asked.approvals;
    expect(request.truncated).toBe(true);
    expect(request.fullWords).toBeUndefined();
    const answer = `/api/houses/${PHONE_PROJECT}/answer`;
    expect((await hub.call("POST", answer, { id: request.id, choice: "allow" })).body).toMatchObject({ answered: false, reason: expect.stringMatching(/Open the whole request/) });
    const whole = await hub.call("GET", `/api/houses/${PHONE_PROJECT}/approvals/${request.id}`);
    expect(whole.body.fullWords).toContain("deep/deep/");
    expect((await hub.call("POST", answer, { id: request.id, choice: "allow" })).body).toEqual({ answered: true });
    await hub.readUntil((read) => !read.running);
  });

  it("stops a reply, and Parallel needs its yes", async () => {
    const hub = await phoneHub();
    await hub.pair();
    expect((await hub.call("POST", `/api/houses/${PHONE_PROJECT}/parallel`, {})).body).toMatchObject({ sent: false });
    await hub.call("POST", `/api/houses/${PHONE_PROJECT}/send`, { message: "slow" });
    await hub.readUntil((read) => read.running);
    expect((await hub.call("POST", `/api/houses/${PHONE_PROJECT}/stop`, {})).body).toEqual({ stopped: true });
    const done = await hub.readUntil((read) => !read.running);
    expect(done.note).toBe(STOPPED_WORDS);
  });

  it("moves houses in and out by name, from the street's own list, once paired (step 71)", async () => {
    const hub = await phoneHub();
    const lampPost = join(hub.root, "Projects", "lamp-post");
    mkdirSync(lampPost);
    writeFileSync(join(lampPost, "PLAN.md"), "a project\n");
    const streetFile = join(hub.root, "data", "street.json");
    const onStreet = () => JSON.parse(readFileSync(streetFile, "utf8")).street.map((house: { project: string }) => house.project);
    expect((await hub.call("GET", "/api/street/candidates")).status).toBe(401);
    expect((await hub.call("POST", "/api/street/move-in", { project: "lamp-post" })).status).toBe(401);
    expect((await hub.call("POST", "/api/street/move-out", { project: PHONE_PROJECT })).status).toBe(401);
    await hub.pair();
    const candidates = await hub.call("GET", "/api/street/candidates");
    expect(candidates.body).toEqual({ candidates: [{ project: "lamp-post" }] });
    expect(JSON.stringify(candidates.body)).not.toContain(hub.root);
    expect((await hub.call("POST", "/api/street/move-in", { project: lampPost })).status).toBe(409);
    expect((await hub.call("POST", "/api/street/move-in", { project: "../elsewhere" })).status).toBe(409);
    expect((await hub.call("POST", "/api/street/move-in", { folder: "lamp-post" })).status).toBe(400);
    expect(onStreet()).toEqual([PHONE_PROJECT]);
    expect((await hub.call("POST", "/api/street/move-in", { project: "lamp-post" })).body).toEqual({ moved: true });
    expect(onStreet()).toEqual([PHONE_PROJECT, "lamp-post"]);
    expect((await hub.call("GET", "/api/street/candidates")).body).toEqual({ candidates: [] });
    expect((await hub.call("POST", "/api/street/move-out", { project: PHONE_PROJECT })).body).toEqual({ moved: true });
    expect(onStreet()).toEqual(["lamp-post"]);
    expect((await hub.call("POST", "/api/street/move-out", { project: PHONE_PROJECT })).status).toBe(409);
    expect((await hub.call("POST", "/api/street/move-out", { project: "lamp-post" }, { origin: "http://evil.example" })).status).toBe(403);
    expect(onStreet()).toEqual(["lamp-post"]);
  });

  it("serves no file outside its folders", async () => {
    const hub = await phoneHub();
    expect((await hub.call("GET", "/phone/%2e%2e/data/phone-token")).status).toBe(404);
    expect((await hub.call("GET", "/village/../data/phone-token")).status).toBe(404);
  });
});
