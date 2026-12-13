import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { afterEach, describe, expect, it } from "vitest";
import { houseListOf } from "../../lib/hub/street-file";
import { carryingChatLauncher, type ChatDesk } from "../../scripts/hub/talk-to-house";
import { cookieValueOf, createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import { AWAY_GRACE_SECONDS, SETUP_MINUTES, UNLOCK_IDLE_MINUTES, passkeysFileOf, phoneLockOf } from "../../scripts/hub/phone-lock";
import { PREVIEW_PUBLIC_PORT, createPreviewServer, previewsOf } from "../../scripts/hub/phone-preview";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";
import { assertionJsonOf, creationOptionsOf, registrationJsonOf, requestOptionsOf } from "../../phone/lock.js";

const SERVED = "keanis-macbook-air.taild279d5.ts.net";
const ORIGIN = `https://${SERVED}`;
const MINUTE = 60_000;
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

async function listening(server: Server, port: number): Promise<number> {
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return port;
}

type Reply = { status: number; json: any; headers: IncomingHttpHeaders };

function call(port: number, method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<Reply> {
  return new Promise((done, fail) => {
    const sent = body === undefined ? undefined : JSON.stringify(body);
    const asked = httpRequest({ host: "127.0.0.1", port, method, path, headers: { ...headers, ...(sent && { "content-type": "application/json" }) } }, (response) => {
      const parts: Buffer[] = [];
      response.on("data", (part: Buffer) => parts.push(part));
      response.on("end", () => {
        const text = Buffer.concat(parts).toString("utf8");
        done({ status: response.statusCode ?? 0, json: text.startsWith("{") ? JSON.parse(text) : null, headers: response.headers });
      });
    });
    asked.on("error", fail);
    asked.end(sent);
  });
}

/** name=value of each Set-Cookie, ready for a Cookie header. */
function cookiesOf(reply: Reply): Record<string, string> {
  return Object.fromEntries((reply.headers["set-cookie"] ?? []).map((line) => line.split(";")[0].split("=") as [string, string]));
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest();

/** A platform authenticator in a few lines: an ES256 key, "none" attestation, and a counter it can be told to repeat. */
function fakeAuthenticator() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const id = randomBytes(16);
  let counter = 0;
  const flags = (attested: boolean) => 0x01 | 0x04 | (attested ? 0x40 : 0);
  const authData = (rpID: string, attested: boolean, extra: Uint8Array = new Uint8Array()) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    return Buffer.concat([sha256(rpID), Buffer.from([flags(attested)]), count, extra]);
  };
  const clientData = (type: string, challenge: string, origin: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    register(challenge: string, { origin = ORIGIN, rpID = SERVED } = {}) {
      const jwk = (publicKey as KeyObject).export({ format: "jwk" });
      const coseKey = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x as string, "base64url")], [-3, Buffer.from(jwk.y as string, "base64url")]]));
      const idLength = Buffer.alloc(2);
      idLength.writeUInt16BE(id.length);
      const data = authData(rpID, true, Buffer.concat([Buffer.alloc(16), idLength, id, coseKey]));
      const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", data]]) as never);
      return {
        id: b64(id),
        rawId: b64(id),
        type: "public-key",
        clientExtensionResults: {},
        response: { clientDataJSON: b64(clientData("webauthn.create", challenge, origin)), attestationObject: b64(attestationObject), transports: ["internal"] },
      };
    },
    assert(challenge: string, { origin = ORIGIN, rpID = SERVED, sameCounter = false } = {}) {
      if (!sameCounter) counter += 1;
      const data = authData(rpID, false);
      const client = clientData("webauthn.get", challenge, origin);
      const signature = sign("sha256", Buffer.concat([data, sha256(client)]), privateKey);
      return {
        id: b64(id),
        rawId: b64(id),
        type: "public-key",
        clientExtensionResults: {},
        response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(signature) },
      };
    },
  };
}

async function lockSetup() {
  const hub = writeFakeHub(mkdtempSync(join(tmpdir(), "agent-hub-lock-")), join(import.meta.dirname, "fake-claude.mjs"));
  temporaryFolders.push(hub.root);
  const deskNow = (): ChatDesk => {
    const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
    return { street, houses: houseListOf(street), chatsFolder: join(hub.root, "data", "chats"), claudeHome: hub.environment.CLAUDE_CONFIG_DIR, environment: hub.environment, launch: carryingChatLauncher, now: new Date(), notifier: null };
  };
  const tokenFile = join(hub.root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const paired = `hub_phone=${cookieValueOf(token)}`;
  const clock = { now: 1_000_000 };
  const lock = phoneLockOf({ servedName: SERVED, tokenFile, now: () => clock.now });
  const previews = previewsOf({ hubPorts: [], portOf: async () => null });
  const files = { phone: join(hub.root, "phone"), widget: join(hub.root, "widget"), village: join(hub.root, "village") };
  const hubPort = await freePort();
  await listening(createPhoneServer({ host: "127.0.0.1", port: hubPort, tokenFile, deskNow, files, servedName: SERVED, previews, lock }), hubPort);
  const previewPort = await listening(createPreviewServer({ servedName: SERVED, tokenFile, previews, hubPorts: [hubPort], lock }), await freePort());
  const served = (method: string, path: string, cookie: string, body?: unknown, extra: Record<string, string> = {}) =>
    call(hubPort, method, path, { host: SERVED, origin: ORIGIN, cookie, ...extra }, body);
  const loopback = (path: string) => call(hubPort, "GET", path, { host: `127.0.0.1:${hubPort}`, cookie: paired });
  const loopbackPost = (path: string) => call(hubPort, "POST", path, { host: `127.0.0.1:${hubPort}`, origin: `http://127.0.0.1:${hubPort}`, cookie: paired }, {});
  const preview = (cookie: string) => call(previewPort, "GET", "/", { host: `${SERVED}:${PREVIEW_PUBLIC_PORT}`, cookie });

  async function pair(): Promise<string> {
    const reply = await served("POST", "/api/pair", "", { token });
    expect(reply.status).toBe(200);
    return cookiesOf(reply).hub_passkey_setup;
  }

  /** Pairs, registers a passkey, and gives back the cookies that unlock. */
  async function register(authenticator = fakeAuthenticator()) {
    const setup = `${paired}; hub_passkey_setup=${await pair()}`;
    const options = await served("POST", "/api/lock/setup-options", setup, {});
    expect(options.status).toBe(200);
    const reply = await served("POST", "/api/lock/setup", setup, { response: authenticator.register(options.json.challenge) });
    expect(reply.json).toEqual({ unlocked: true });
    return { authenticator, unlocked: `${paired}; hub_unlock=${cookiesOf(reply).hub_unlock}` };
  }

  async function unlock(authenticator: ReturnType<typeof fakeAuthenticator>, how: Parameters<ReturnType<typeof fakeAuthenticator>["assert"]>[1] = {}) {
    const options = await served("POST", "/api/lock/unlock-options", paired, {});
    return served("POST", "/api/lock/unlock", paired, { response: authenticator.assert(options.json.challenge, how) });
  }

  return { tokenFile, paired, clock, hubPort, served, loopback, loopbackPost, preview, pair, register, unlock };
}

describe("the Face ID lock (step 75)", () => {
  it("lets the API through as before until a passkey is registered, and says the lock can be set up after a pair", async () => {
    const hub = await lockSetup();
    expect((await hub.served("GET", "/api/houses", hub.paired)).status).toBe(200);
    const paired = await hub.served("POST", "/api/pair", "", { token: readFileSync(hub.tokenFile, "utf8").trim() });
    expect(paired.json).toEqual({ paired: true, lock: { on: false, canSetUp: true } });
    expect(paired.headers["set-cookie"]?.[1]).toMatch(/^hub_passkey_setup=[\w-]+; HttpOnly; Secure; SameSite=Strict; Path=\/api\/lock; Max-Age=600$/);
  });

  it("refuses registration without a pair ticket, and after the window closes", async () => {
    const hub = await lockSetup();
    expect((await hub.served("POST", "/api/lock/setup-options", hub.paired, {})).status).toBe(403);
    expect((await hub.served("POST", "/api/lock/setup-options", `${hub.paired}; hub_passkey_setup=forged`, {})).status).toBe(403);
    const ticket = await hub.pair();
    hub.clock.now += SETUP_MINUTES * MINUTE + 1;
    expect((await hub.served("POST", "/api/lock/setup-options", `${hub.paired}; hub_passkey_setup=${ticket}`, {})).status).toBe(403);
    expect((await hub.served("POST", "/api/lock/setup-options", `hub_passkey_setup=${await hub.pair()}`, {})).status).toBe(401);
  });

  it("uses a ticket once", async () => {
    const hub = await lockSetup();
    const setup = `${hub.paired}; hub_passkey_setup=${await hub.pair()}`;
    const authenticator = fakeAuthenticator();
    const options = await hub.served("POST", "/api/lock/setup-options", setup, {});
    expect((await hub.served("POST", "/api/lock/setup", setup, { response: authenticator.register(options.json.challenge) })).status).toBe(200);
    expect((await hub.served("POST", "/api/lock/setup-options", setup, {})).status).toBe(403);
  });

  it("registers, then locks every API call but the push key until a fresh passkey check", async () => {
    const hub = await lockSetup();
    const { authenticator, unlocked } = await hub.register();
    expect(JSON.parse(readFileSync(passkeysFileOf(hub.tokenFile), "utf8")).passkeys).toHaveLength(1);
    expect((await hub.served("GET", "/api/houses", unlocked)).status).toBe(200);
    const locked = await hub.served("GET", "/api/houses", hub.paired);
    expect(locked).toMatchObject({ status: 401, json: { locked: true } });
    expect((await hub.served("POST", `/api/houses/${PHONE_PROJECT}/stop`, hub.paired, {})).json).toMatchObject({ locked: true });
    expect((await hub.served("GET", "/api/houses", `${hub.paired}; hub_unlock=forged`)).status).toBe(401);
    expect((await hub.served("GET", "/api/push/key", hub.paired)).status).toBe(200);
    expect((await hub.served("GET", "/api/lock/state", hub.paired)).json).toEqual({ on: true, unlocked: false, canSetUp: false });

    const reply = await hub.unlock(authenticator);
    expect(reply.json).toEqual({ unlocked: true });
    expect(reply.headers["set-cookie"]?.[0]).toMatch(/^hub_unlock=[\w-]+; HttpOnly; Secure; SameSite=Strict; Path=\/$/);
    expect((await hub.served("GET", "/api/houses", `${hub.paired}; hub_unlock=${cookiesOf(reply).hub_unlock}`)).status).toBe(200);
  });

  it("leaves loopback alone", async () => {
    const hub = await lockSetup();
    await hub.register();
    expect((await hub.loopback("/api/houses")).status).toBe(200);
    expect((await hub.loopback("/api/lock/state")).status).toBe(404);
  });

  it("ends an unlock after 5 idle minutes, and slides it with use (not with a hidden app's polls)", async () => {
    const hub = await lockSetup();
    const { unlocked } = await hub.register();
    const almost = UNLOCK_IDLE_MINUTES * MINUTE - 1000;
    hub.clock.now += almost;
    expect((await hub.served("GET", "/api/houses", unlocked)).status).toBe(200);
    hub.clock.now += almost;
    expect((await hub.served("GET", "/api/houses", unlocked, undefined, { "x-hub-hidden": "yes" })).status).toBe(200);
    hub.clock.now += 2000;
    expect((await hub.served("GET", "/api/houses", unlocked)).status).toBe(401);
  });

  it("keeps the preview shut without an unlock", async () => {
    const hub = await lockSetup();
    const { unlocked } = await hub.register();
    expect((await hub.preview(hub.paired)).status).toBe(401);
    // Past the lock: no house picked yet.
    expect((await hub.preview(unlocked)).status).toBe(404);
  });

  it("refuses a passkey made or used for another origin or rpID", async () => {
    const hub = await lockSetup();
    for (const wrong of [{ origin: "https://evil.example" }, { rpID: "evil.example" }, { origin: `http://${SERVED}` }]) {
      const setup = `${hub.paired}; hub_passkey_setup=${await hub.pair()}`;
      const options = await hub.served("POST", "/api/lock/setup-options", setup, {});
      expect((await hub.served("POST", "/api/lock/setup", setup, { response: fakeAuthenticator().register(options.json.challenge, wrong) })).status, JSON.stringify(wrong)).toBe(400);
    }
    const { authenticator } = await hub.register();
    for (const wrong of [{ origin: "https://evil.example" }, { rpID: "evil.example" }]) expect((await hub.unlock(authenticator, wrong)).status, JSON.stringify(wrong)).toBe(403);
  });

  it("refuses a replayed counter and a reused challenge", async () => {
    const hub = await lockSetup();
    const { authenticator } = await hub.register();
    expect((await hub.unlock(authenticator)).status).toBe(200);
    expect((await hub.unlock(authenticator, { sameCounter: true })).status).toBe(403);
    const options = await hub.served("POST", "/api/lock/unlock-options", hub.paired, {});
    const response = authenticator.assert(options.json.challenge);
    expect((await hub.served("POST", "/api/lock/unlock", hub.paired, { response })).status).toBe(200);
    expect((await hub.served("POST", "/api/lock/unlock", hub.paired, { response })).status).toBe(403);
  });

  it("ends the unlock on a fresh open or the lock button, and clears the cookie", async () => {
    const hub = await lockSetup();
    const { unlocked } = await hub.register();
    const locked = await hub.served("POST", "/api/lock/lock", unlocked, {});
    expect(locked.json).toEqual({ on: true, unlocked: false });
    expect(locked.headers["set-cookie"]?.[0]).toMatch(/^hub_unlock=; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=0$/);
    expect((await hub.served("GET", "/api/houses", unlocked)).json).toMatchObject({ locked: true });
    expect((await hub.served("GET", "/api/lock/state", unlocked)).json).toMatchObject({ unlocked: false });
    expect((await hub.preview(unlocked)).status).toBe(401);
  });

  it("ends an unlock that comes back to the app after more than the grace away", async () => {
    const hub = await lockSetup();
    const { unlocked } = await hub.register();
    expect((await hub.served("POST", "/api/lock/away", unlocked)).json).toEqual({ away: true });
    hub.clock.now += AWAY_GRACE_SECONDS * 1000 + 1;
    expect((await hub.served("GET", "/api/houses", unlocked)).json).toMatchObject({ locked: true });
    expect((await hub.served("GET", "/api/houses", unlocked, undefined, { "x-hub-hidden": "yes" })).status).toBe(401);
  });

  it("keeps an unlock back inside the grace, and clears its away mark", async () => {
    const hub = await lockSetup();
    const { unlocked } = await hub.register();
    await hub.served("POST", "/api/lock/away", unlocked);
    hub.clock.now += AWAY_GRACE_SECONDS * 1000 - 1;
    expect((await hub.served("GET", "/api/houses", unlocked)).status).toBe(200);
    hub.clock.now += AWAY_GRACE_SECONDS * 1000;
    expect((await hub.served("GET", "/api/houses", unlocked)).status).toBe(200);
  });

  it("answers lock/state on return by the same rule", async () => {
    const hub = await lockSetup();
    const { unlocked } = await hub.register();
    await hub.served("POST", "/api/lock/away", unlocked);
    hub.clock.now += 5000;
    expect((await hub.served("GET", "/api/lock/state", unlocked)).json).toMatchObject({ on: true, unlocked: true });
    await hub.served("POST", "/api/lock/away", unlocked);
    hub.clock.now += AWAY_GRACE_SECONDS * 1000 + 1;
    expect((await hub.served("GET", "/api/lock/state", unlocked)).json).toMatchObject({ on: true, unlocked: false });
    expect((await hub.served("GET", "/api/houses", unlocked)).status).toBe(401);
  });

  it("lets background polls and the preview through while away, until the idle minutes run out", async () => {
    const hub = await lockSetup();
    const { unlocked } = await hub.register();
    await hub.served("POST", "/api/lock/away", unlocked);
    hub.clock.now += 60_000;
    expect((await hub.served("GET", "/api/houses", unlocked, undefined, { "x-hub-hidden": "yes" })).status).toBe(200);
    // Past the lock: no house picked yet.
    expect((await hub.preview(unlocked)).status).toBe(404);
    // The preview slid the idle minutes; the hidden poll didn't.
    hub.clock.now += UNLOCK_IDLE_MINUTES * MINUTE - 1000;
    expect((await hub.preview(unlocked)).status).toBe(404);
    hub.clock.now += UNLOCK_IDLE_MINUTES * MINUTE + 1;
    expect((await hub.served("GET", "/api/houses", unlocked, undefined, { "x-hub-hidden": "yes" })).status).toBe(401);
    expect((await hub.preview(unlocked)).status).toBe(401);
  });

  it("checks the Origin on the away and lock routes", async () => {
    const hub = await lockSetup();
    const { unlocked } = await hub.register();
    for (const path of ["/api/lock/away", "/api/lock/lock"]) {
      for (const origin of ["https://evil.example", `http://${SERVED}`]) {
        expect((await hub.served("POST", path, unlocked, {}, { origin })).status, `${path} ${origin}`).toBe(403);
      }
      expect((await call(hub.hubPort, "POST", path, { host: SERVED, cookie: unlocked })).status, `${path} without Origin`).toBe(403);
    }
    // Neither the refused lock nor the refused away took: still unlocked past the grace.
    hub.clock.now += AWAY_GRACE_SECONDS * 1000 + 1;
    expect((await hub.served("GET", "/api/houses", unlocked)).status).toBe(200);
  });

  it("leaves loopback alone on the new routes too", async () => {
    const hub = await lockSetup();
    await hub.register();
    expect((await hub.loopbackPost("/api/lock/lock")).status).toBe(404);
    expect((await hub.loopbackPost("/api/lock/away")).status).toBe(404);
    expect((await hub.loopback("/api/houses")).status).toBe(200);
  });

  it("needs the pair cookie for its own routes too", async () => {
    const hub = await lockSetup();
    expect((await hub.served("POST", "/api/lock/unlock-options", "", {})).status).toBe(401);
  });
});

describe("the page's passkey shapes (step 75)", () => {
  const bufferOf = (base64url: string) => new Uint8Array(Buffer.from(base64url, "base64url")).buffer;
  /** What Safari hands the page: the fake authenticator's answer as ArrayBuffers. */
  const credentialOf = (json: any) => ({
    id: json.id,
    rawId: bufferOf(json.rawId),
    type: json.type,
    authenticatorAttachment: "platform",
    getClientExtensionResults: () => ({}),
    response: { ...Object.fromEntries(Object.entries(json.response).map(([name, value]) => [name, typeof value === "string" ? bufferOf(value) : value])), getTransports: () => ["internal"] },
  });

  it("turns the hub's options into bytes and the phone's passkey back into what the hub checks", async () => {
    const hub = await lockSetup();
    const setup = `${hub.paired}; hub_passkey_setup=${await hub.pair()}`;
    const options = (await hub.served("POST", "/api/lock/setup-options", setup, {})).json;
    const creation = creationOptionsOf(options);
    expect(Buffer.from(creation.challenge).toString("base64url")).toBe(options.challenge);
    expect(creation.user.id).toBeInstanceOf(Uint8Array);
    const authenticator = fakeAuthenticator();
    const registered = await hub.served("POST", "/api/lock/setup", setup, { response: registrationJsonOf(credentialOf(authenticator.register(options.challenge))) });
    expect(registered.json).toEqual({ unlocked: true });

    const unlockOptions = (await hub.served("POST", "/api/lock/unlock-options", hub.paired, {})).json;
    expect(requestOptionsOf(unlockOptions).allowCredentials[0].id).toBeInstanceOf(Uint8Array);
    const unlocked = await hub.served("POST", "/api/lock/unlock", hub.paired, { response: assertionJsonOf(credentialOf(authenticator.assert(unlockOptions.challenge))) });
    expect(unlocked.json).toEqual({ unlocked: true });
  });
});
