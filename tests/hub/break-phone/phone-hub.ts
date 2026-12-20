import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { houseListOf } from "../../../lib/hub/street-file";
import { askOwner } from "../../../scripts/hub/chat-approvals";
import { createPhoneServer, hostAndPort, tokenOrNew } from "../../../scripts/hub/phone-api";
import type { ChatDesk } from "../../../scripts/hub/talk-to-house";
import { breakPlace, chatNote, type BreakPlace } from "../break/break-desk";

// Step 61b's break tests: a real phone server on a free port over a break desk,
// whose launcher never starts anything (a reply "runs" while this process lives).
// No claude, no notices, no real data folder.

const servers: Server[] = [];

export async function closePhoneServers(): Promise<void> {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}

export function freePort(host = "127.0.0.1"): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, host, () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

export type Reply = { status: number; text: string; body: any; headers: Record<string, string | string[] | undefined> };

/** Headers set to null are left out entirely, Host included. */
export type CallHeaders = Record<string, string | null>;

export type PhoneHub = Awaited<ReturnType<typeof phoneHub>>;

export async function phoneHub({ projects = ["kite-shop"], host = "127.0.0.1", place }: { projects?: string[]; host?: string; place?: BreakPlace } = {}) {
  const at = place ?? breakPlace(projects);
  const street = { value: at.desk.street };
  const deskNow = (): ChatDesk => ({ ...at.desk, street: street.value, houses: houseListOf(street.value) });
  const tokenFile = join(at.root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const files = { phone: join(at.root, "repo", "phone"), widget: join(at.root, "repo", "widget"), village: join(at.root, "repo", "village") };
  for (const folder of Object.values(files)) mkdirSync(folder, { recursive: true });
  writeFileSync(join(files.phone, "index.html"), "<!doctype html><title>phone</title>");
  writeFileSync(join(files.phone, "door.html"), "<!doctype html><title>door</title>");
  mkdirSync(join(files.phone, "versions", "stage"), { recursive: true });
  mkdirSync(join(files.phone, "versions", "home"), { recursive: true });
  writeFileSync(join(files.phone, "versions", "stage", "index.html"), "<!doctype html><title>stage</title>");
  writeFileSync(join(files.phone, "versions", "home", "api.js"), "export {};");
  writeFileSync(join(files.phone, "phone.js"), "export {};");
  writeFileSync(join(files.phone, "phone.js.map"), '{"sources":["secret.ts"]}');
  writeFileSync(join(files.phone, "phone.ts"), "const secret = 1;");
  writeFileSync(join(files.village, "village.js"), "export {};");
  const port = await freePort(host);
  let server = createPhoneServer({ host, port, tokenFile, deskNow, files });
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, host, done));
  const self = hostAndPort(host, port);
  const origin = `http://${self}`;
  let cookie = "";

  function call(method: string, path: string, body?: unknown, headers: CallHeaders = {}): Promise<Reply> {
    return new Promise((done, fail) => {
      const sent = body === undefined ? undefined : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
      const all: CallHeaders = { host: self, ...(method === "POST" && { origin }), ...(cookie && { cookie }), ...(sent !== undefined && { "content-type": "application/json" }), ...headers };
      const kept = Object.fromEntries(Object.entries(all).filter(([, value]) => value !== null)) as Record<string, string>;
      const asked = httpRequest({ host, port, method, path, headers: kept, setHost: false, agent: false }, (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part: Buffer) => parts.push(part));
        response.on("end", () => {
          const text = Buffer.concat(parts).toString("utf8");
          let parsed: unknown = text;
          try {
            parsed = JSON.parse(text);
          } catch {}
          done({ status: response.statusCode ?? 0, text, body: parsed, headers: response.headers });
        });
      });
      asked.on("error", fail);
      asked.end(sent);
    });
  }

  async function pair(): Promise<Reply> {
    const reply = await call("POST", "/api/pair", { token });
    cookie = String(reply.headers["set-cookie"]?.[0] ?? "").split(";")[0];
    return reply;
  }

  /** Stops the server and starts a fresh one on the same port: everything it remembered is gone. */
  async function restart(): Promise<void> {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    server = createPhoneServer({ host, port, tokenFile, deskNow, files });
    servers.push(server);
    await new Promise<void>((done) => server.listen(port, host, done));
  }

  const houseUrl = (project: string, what = "") => `/api/houses/${encodeURIComponent(project)}${what && `/${what}`}`;

  /** Starts a reply in the house (the break launcher keeps it "running") and has it ask the owner. */
  async function ask(project: string, input: Record<string, unknown> = { command: "ls" }, timeoutMs = 10_000) {
    const sent = await call("POST", houseUrl(project, "send"), { message: `work on ${project}` });
    if (!sent.body.sent && !String(sent.body.reason).includes("still coming")) throw new Error(`Send failed: ${sent.text}`);
    const { runId } = JSON.parse(readFileSync(chatNote(at, project, "started"), "utf8")) as { runId: string };
    const id = randomUUID();
    const answer = askOwner({ chatsFolder: at.desk.chatsFolder, project, runId, agent: "jig" }, "Bash", input, { timeoutMs, checkEveryMs: 5, makeId: () => id, now: () => new Date() });
    for (let tries = 0; tries < 200; tries += 1) {
      const read = await call("GET", houseUrl(project));
      if (read.body.approvals?.some((each: { id: string }) => each.id === id)) return { id, answer, read };
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("The request never showed.");
  }

  return {
    place: at,
    token,
    tokenFile,
    files,
    port,
    self,
    origin,
    street,
    call,
    pair,
    restart,
    ask,
    houseUrl,
    setCookie: (value: string) => (cookie = value),
    server: () => server,
  };
}
