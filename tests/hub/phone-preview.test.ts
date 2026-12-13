import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import { createServer as createNetServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houseListOf } from "../../lib/hub/street-file";
import { carryingChatLauncher, type ChatDesk } from "../../scripts/hub/talk-to-house";
import { cookieValueOf, createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import { PREVIEW_PUBLIC_PORT, createPreviewServer, previewPortRefusal, previewsOf, withoutHubCookie } from "../../scripts/hub/phone-preview";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";

const SERVED = "keanis-macbook-air.taild279d5.ts.net";
const PREVIEW_HOST = `${SERVED}:${PREVIEW_PUBLIC_PORT}`;
const temporaryFolders: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
  }
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
}

async function listening(server: Server): Promise<number> {
  servers.push(server);
  const port = await freePort();
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return port;
}

type Reply = { status: number; body: string; json: any };

function call(port: number, method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<Reply> {
  return new Promise((done, fail) => {
    const sent = body === undefined ? undefined : JSON.stringify(body);
    const asked = httpRequest({ host: "127.0.0.1", port, method, path, headers: { ...headers, ...(sent && { "content-type": "application/json" }) } }, (response) => {
      const parts: Buffer[] = [];
      response.on("data", (part: Buffer) => parts.push(part));
      response.on("end", () => {
        const text = Buffer.concat(parts).toString("utf8");
        done({ status: response.statusCode ?? 0, body: text, json: text.startsWith("{") ? JSON.parse(text) : null });
      });
    });
    asked.on("error", fail);
    asked.end(sent);
  });
}

/** A tiny dev server that answers with what it was sent, and echoes a hot-reload socket. */
async function fakeDevServer(): Promise<{ port: number; seen: IncomingHttpHeaders[] }> {
  const seen: IncomingHttpHeaders[] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers);
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(`dev ${request.method} ${request.url}`);
  });
  server.on("upgrade", (request, socket: Socket) => {
    seen.push(request.headers);
    socket.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\n");
    socket.on("data", (part) => socket.write(part));
    socket.on("end", () => socket.end());
  });
  return { port: await listening(server), seen };
}

async function previewSetup(devPortOf: (folder: string) => Promise<number | null>) {
  const hub = writeFakeHub(mkdtempSync(join(tmpdir(), "agent-hub-preview-")), join(import.meta.dirname, "fake-claude.mjs"));
  temporaryFolders.push(hub.root);
  const deskNow = (): ChatDesk => {
    const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
    return { street, houses: houseListOf(street), chatsFolder: join(hub.root, "data", "chats"), claudeHome: hub.environment.CLAUDE_CONFIG_DIR, environment: hub.environment, launch: carryingChatLauncher, now: new Date(), notifier: null };
  };
  const tokenFile = join(hub.root, "data", "phone-token");
  const cookie = `hub_phone=${cookieValueOf(tokenOrNew(tokenFile))}`;
  const folders: string[] = [];
  const previews = previewsOf({
    hubPorts: [],
    portOf: (folder) => {
      folders.push(folder);
      return devPortOf(folder);
    },
  });
  const files = { phone: join(hub.root, "phone"), widget: join(hub.root, "widget"), village: join(hub.root, "village") };
  const hubPort = await listening(createPhoneServer({ host: "127.0.0.1", port: 0, tokenFile, deskNow, files, servedName: SERVED, previews }));
  const previewPort = await listening(createPreviewServer({ servedName: SERVED, tokenFile, previews, hubPorts: [hubPort] }));
  const choose = (body: unknown = {}, headers: Record<string, string> = {}) =>
    call(hubPort, "POST", `/api/houses/${PHONE_PROJECT}/preview`, { host: SERVED, origin: `https://${SERVED}`, cookie, ...headers }, body);
  const open = (path: string, headers: Record<string, string> = {}) => call(previewPort, "GET", path, { host: PREVIEW_HOST, cookie, ...headers });
  return { projectFolder: hub.projectFolder, folders, cookie, previewPort, choose, open };
}

describe("the preview's port rules (step 74)", () => {
  it("never takes the hub's own ports or a system port", () => {
    expect(previewPortRefusal(5173)).toBeNull();
    for (const port of [4180, 4181, 80, 1023, 0, 70000, 3.5]) expect(previewPortRefusal(port), String(port)).not.toBeNull();
    expect(previewPortRefusal(5000, [5000])).not.toBeNull();
  });

  it("drops only the hub's cookie", () => {
    expect(withoutHubCookie("hub_phone=abc")).toBeUndefined();
    expect(withoutHubCookie("a=1; hub_phone=abc; b=2")).toBe("a=1; b=2");
    expect(withoutHubCookie(undefined)).toBeUndefined();
    expect(withoutHubCookie("a=1; hub_unlock=abc; hub_passkey_setup=def")).toBe("a=1");
  });
});

describe("the preview pass-through (step 74)", () => {
  it("forwards to the house's own dev server, without the hub's cookie", async () => {
    const dev = await fakeDevServer();
    const preview = await previewSetup(async () => dev.port);
    // A port the phone names is ignored: only the hub's own lookup counts.
    expect((await preview.choose({ port: 4180 })).json).toEqual({ chosen: true });
    expect(preview.folders).toEqual([preview.projectFolder]);
    const reply = await preview.open("/src/main.ts?t=1", { cookie: `${preview.cookie}; theme=dark` });
    expect(reply).toMatchObject({ status: 200, body: "dev GET /src/main.ts?t=1" });
    expect(dev.seen[0].cookie).toBe("theme=dark");
    expect(dev.seen[0].host).toBe(`localhost:${dev.port}`);
  });

  it("refuses without the cookie, on the wrong Host, and before a house is picked", async () => {
    const dev = await fakeDevServer();
    const preview = await previewSetup(async () => dev.port);
    expect((await preview.open("/")).status).toBe(404);
    await preview.choose();
    expect((await preview.open("/", { cookie: "" })).status).toBe(401);
    expect((await preview.open("/", { cookie: "hub_phone=forged" })).status).toBe(401);
    for (const host of [SERVED, `${SERVED}:443`, `127.0.0.1:${preview.previewPort}`, "evil.example:8443"]) expect((await preview.open("/", { host })).status, host).toBe(403);
    expect(dev.seen).toEqual([]);
  });

  it("won't pick the hub's own ports or a system port as a house's server", async () => {
    for (const port of [4180, 4181, 80]) {
      const preview = await previewSetup(async () => port);
      const chosen = await preview.choose();
      expect(chosen.status, String(port)).toBe(409);
      expect((await preview.open("/")).status).toBe(404);
    }
  });

  it("needs the paired cookie and the page's origin to pick a house", async () => {
    const dev = await fakeDevServer();
    const preview = await previewSetup(async () => dev.port);
    expect((await preview.choose({}, { cookie: "" })).status).toBe(401);
    expect((await preview.choose({}, { origin: `https://${PREVIEW_HOST}` })).status).toBe(403);
    expect((await preview.open("/")).status).toBe(404);
  });

  it("says so plainly when the house has no dev server up", async () => {
    const none = await previewSetup(async () => null);
    await none.choose();
    const reply = await none.open("/");
    expect(reply.status).toBe(502);
    expect(reply.body).toContain(`No dev server running for ${PHONE_PROJECT}.`);
    const gone = await previewSetup(async () => freePort());
    await gone.choose();
    expect((await gone.open("/")).body).toContain(`No dev server running for ${PHONE_PROJECT}.`);
  });

  it("passes a hot-reload socket through, without the hub's cookie", async () => {
    const dev = await fakeDevServer();
    const preview = await previewSetup(async () => dev.port);
    await preview.choose();
    const echoed = await new Promise<string>((done, fail) => {
      const asked = httpRequest({
        host: "127.0.0.1",
        port: preview.previewPort,
        path: "/hmr",
        headers: { host: PREVIEW_HOST, cookie: preview.cookie, connection: "Upgrade", upgrade: "websocket", origin: `https://${PREVIEW_HOST}` },
      });
      asked.on("upgrade", (_response, socket) => {
        socket.once("data", (part: Buffer) => {
          socket.destroy();
          done(part.toString("utf8"));
        });
        socket.write("ping");
      });
      asked.on("error", fail);
      asked.end();
    });
    expect(echoed).toBe("ping");
    expect(dev.seen[0].cookie).toBeUndefined();
    expect(dev.seen[0].origin).toBe(`http://localhost:${dev.port}`);
  });

  it("refuses a socket without the cookie", async () => {
    const dev = await fakeDevServer();
    const preview = await previewSetup(async () => dev.port);
    await preview.choose();
    const status = await new Promise<number>((done) => {
      const asked = httpRequest({ host: "127.0.0.1", port: preview.previewPort, path: "/hmr", headers: { host: PREVIEW_HOST, connection: "Upgrade", upgrade: "websocket" } });
      asked.on("response", (response) => done(response.statusCode ?? 0));
      asked.on("upgrade", () => done(101));
      asked.end();
    });
    expect(status).toBe(401);
    expect(dev.seen).toEqual([]);
  });
});
