import { chmodSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME, allowedHostsOf, cookieValueOf, headerRefusal, hostRefusal, newToken, tokenOrNew } from "../../../scripts/hub/phone-api";
import { breakFolder, cleanBreakFolders } from "../break/break-desk";
import { closePhoneServers, phoneHub } from "./phone-hub";

afterEach(async () => {
  vi.restoreAllMocks();
  await closePhoneServers();
  cleanBreakFolders();
});

const P = "kite-shop";

describe("cookies and the token", () => {
  it("refuses no cookie, a forged one, the token itself, an empty one, and a cookie made from an old token", async () => {
    const hub = await phoneHub();
    const forged = [
      null,
      `${COOKIE_NAME}=`,
      `${COOKIE_NAME}=${hub.token}`,
      `${COOKIE_NAME}=${cookieValueOf("not-the-token")}`,
      `${COOKIE_NAME}=${cookieValueOf(hub.token).toUpperCase()}`,
      `${COOKIE_NAME}=${cookieValueOf(hub.token)}x`,
      `HUB_PHONE=${cookieValueOf(hub.token)}`,
      `x${COOKIE_NAME}=${cookieValueOf(hub.token)}`,
    ];
    for (const cookie of forged) {
      expect((await hub.call("GET", "/api/houses", undefined, { cookie })).status, String(cookie)).toBe(401);
      expect((await hub.call("POST", hub.houseUrl(P, "send"), { message: "hi" }, { cookie })).status, String(cookie)).toBe(401);
    }
    await hub.pair();
    const oldCookie = `${COOKIE_NAME}=${cookieValueOf(hub.token)}`;
    expect((await hub.call("GET", "/api/houses")).status).toBe(200);
    const fresh = newToken(hub.tokenFile);
    expect((await hub.call("GET", "/api/houses", undefined, { cookie: oldCookie })).status).toBe(401);
    expect((await hub.call("POST", "/api/pair", { token: hub.token })).status).toBe(403);
    expect((await hub.call("GET", "/api/houses", undefined, { cookie: `${COOKIE_NAME}=${cookieValueOf(fresh)}` })).status).toBe(200);
  });

  it("pairs with only the exact token: not padded, not a prefix, not a number, not missing", async () => {
    const hub = await phoneHub();
    for (const body of [{}, { token: "" }, { token: ` ${hub.token}` }, { token: `${hub.token}\n` }, { token: hub.token.slice(0, -1) }, { token: [hub.token] }, { token: 1 }, [hub.token]]) {
      const reply = await hub.call("POST", "/api/pair", body);
      expect(reply.status, JSON.stringify(body)).toBe(403);
      expect(reply.headers["set-cookie"]).toBeUndefined();
    }
    expect((await hub.call("POST", "/api/pair", `token=${hub.token}`, { "content-type": "application/x-www-form-urlencoded" })).status).toBe(403);
    expect((await hub.call("GET", `/api/pair?token=${hub.token}`)).status).toBe(401);
  });

  it("pairing again with the same token hands back the same cookie, so a replay gains nothing new", async () => {
    const hub = await phoneHub();
    const first = String((await hub.pair()).headers["set-cookie"]);
    const second = String((await hub.pair()).headers["set-cookie"]);
    expect(second).toBe(first);
    expect(first).toMatch(/HttpOnly/);
    expect(first).toMatch(/SameSite=Strict/);
    expect(first).toMatch(/Max-Age=31536000/);
  });

  it("with the token file gone everything is refused, and a new token works without a restart", async () => {
    const hub = await phoneHub();
    await hub.pair();
    rmSync(hub.tokenFile);
    expect((await hub.call("GET", "/api/houses")).status).toBe(401);
    expect((await hub.call("POST", "/api/pair", { token: hub.token })).status).toBe(403);
    writeFileSync(hub.tokenFile, "\n");
    expect((await hub.call("GET", "/api/houses")).status).toBe(401);
    expect((await hub.call("POST", "/api/pair", { token: "" })).status).toBe(403);
    const fresh = tokenOrNew(hub.tokenFile);
    expect((await hub.call("POST", "/api/pair", { token: fresh })).status).toBe(200);
  });

  it("never shows the token in a reply, a header or a log line", async () => {
    const hub = await phoneHub();
    const logged: string[] = [];
    for (const kind of ["log", "error", "warn"] as const) vi.spyOn(console, kind).mockImplementation((...words: unknown[]) => void logged.push(words.join(" ")));
    const replies = [
      await hub.call("POST", "/api/pair", { token: "wrong" }),
      await hub.call("POST", "/api/pair", "{not json"),
      await hub.pair(),
      await hub.call("GET", "/api/houses"),
      await hub.call("GET", hub.houseUrl(P)),
      await hub.call("GET", "/api/houses/%E0%A4%A"),
      await hub.call("GET", "/phone/%E0%A4%A"),
      await hub.call("GET", "/nope"),
      await hub.call("POST", hub.houseUrl(P, "send"), "[1,"),
    ];
    for (const reply of replies) {
      expect(reply.text).not.toContain(hub.token);
      expect(JSON.stringify(reply.headers)).not.toContain(hub.token);
    }
    expect(logged.join("\n")).not.toContain(hub.token);
  });
});

describe("the token file on disk", () => {
  it("new-token leaves a token file private even when it was world-readable before", () => {
    const file = join(breakFolder(), "phone-token");
    writeFileSync(file, "old\n", { mode: 0o644 });
    chmodSync(file, 0o644);
    newToken(file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("tokenOrNew makes a readable token file private, keeps its token, and says so", () => {
    const file = join(breakFolder(), "phone-token");
    writeFileSync(file, "kept\n");
    chmodSync(file, 0o644);
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(tokenOrNew(file)).toBe("kept");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(said).toHaveBeenCalledTimes(1);
    tokenOrNew(file);
    expect(said).toHaveBeenCalledTimes(1);
  });
});

describe("Host and Origin, against the real server", () => {
  it("refuses DNS-rebinding Hosts, lookalikes, and port tricks", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const port = hub.port;
    expect((await hub.call("GET", "/api/houses", undefined, { host: null })).status).toBe(400);
    for (const host of ["", "evil.example", `evil.example:${port}`, `127.0.0.1.evil.example:${port}`, `127.0.0.1:${port}.evil.example`, `127.0.0.1:${port + 1}`, "127.0.0.1", `127.0.0.1:0${port}`, `127.0.0.2:${port}`, `[::1]:${port}`, `localhost.:${port}`, `127.0.0.1:${port}@evil.example`, `0x7f000001:${port}`]) {
      expect((await hub.call("GET", "/api/houses", undefined, { host })).status, String(host)).toBe(403);
    }
    expect((await hub.call("GET", "/api/houses", undefined, { host: `LOCALHOST:${port}` })).status).toBe(200);
  });

  it("refuses a POST with no Origin, a null Origin, another scheme, port or site, even with a good cookie", async () => {
    const hub = await phoneHub();
    await hub.pair();
    for (const origin of [null, "", "null", "http://evil.example", `https://${hub.self}`, `http://127.0.0.1:${hub.port + 1}`, `http://localhost:${hub.port}`, `${hub.origin}/`, `${hub.origin}.evil.example`, `http://${hub.self}@evil.example`]) {
      expect((await hub.call("POST", hub.houseUrl(P, "send"), { message: "hi" }, { origin })).status, String(origin)).toBe(403);
      expect((await hub.call("POST", "/api/pair", { token: hub.token }, { origin })).status, String(origin)).toBe(403);
    }
    for (const method of ["PUT", "DELETE", "PATCH"]) expect((await hub.call(method, hub.houseUrl(P, "stop"), {}, { origin: null })).status, method).toBe(403);
    expect(hub.place.launches).toHaveLength(0);
  });

  it("a text/plain POST from another site (no preflight) is still refused", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const reply = await hub.call("POST", hub.houseUrl(P, "send"), JSON.stringify({ message: "hi" }), { origin: "http://evil.example", "content-type": "text/plain" });
    expect(reply.status).toBe(403);
    expect(hub.place.launches).toHaveLength(0);
  });

  it("works on [::1], and takes localhost there too", async () => {
    const hub = await phoneHub({ host: "::1" });
    expect(hub.self).toBe(`[::1]:${hub.port}`);
    expect((await hub.pair()).status).toBe(200);
    expect((await hub.call("GET", "/api/houses")).status).toBe(200);
    expect((await hub.call("GET", "/api/houses", undefined, { host: `localhost:${hub.port}` })).status).toBe(200);
    expect((await hub.call("GET", "/api/houses", undefined, { host: `127.0.0.1:${hub.port}` })).status).toBe(403);
  });

  it("a Tailscale IPv6 --host written in capitals or long form still answers the browser's Host", () => {
    for (const typed of ["FD7A:115C:A1E0::1", "fd7a:115c:a1e0:0:0:0:0:1"]) {
      expect(headerRefusal("GET", "[fd7a:115c:a1e0::1]:4180", undefined, allowedHostsOf(typed, 4180)), typed).toBeNull();
    }
  });

  it("refuses a scoped IPv6 --host", () => {
    expect(hostRefusal("::1%lo0")).toMatch(/zone/);
    expect(hostRefusal("fd7a:115c:a1e0::1%utun3")).toMatch(/zone/);
    expect(hostRefusal("FD7A:115C:A1E0::1")).toBeNull();
  });
});
