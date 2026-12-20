import { connect } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanBreakFolders } from "../break/break-desk";
import { closePhoneServers, phoneHub } from "./phone-hub";

afterEach(async () => {
  vi.restoreAllMocks();
  await closePhoneServers();
  cleanBreakFolders();
});

const P = "kite-shop";
const BODY_LIMIT = 128 * 1024;

describe("what the phone sends", () => {
  it("house names with traversal, encoded slashes, NUL or another case reach no house", async () => {
    const hub = await phoneHub();
    await hub.pair();
    for (const path of ["/api/houses/..%2F..%2Fdata/send", "/api/houses/%2e%2e/send", "/api/houses/kite-shop%00/send", "/api/houses/kite-shop%2Fsend", "/api/houses/KITE-SHOP/send", "/api/houses/kite-shop/send/more", "/api/houses//send", "/api/houses/%20kite-shop/send"]) {
      expect((await hub.call("POST", path, { message: "hi" })).status, path).toBeGreaterThanOrEqual(400);
    }
    expect(hub.place.launches).toHaveLength(0);
    expect((await hub.call("POST", "/api/houses/kite%2Dshop/send", { message: "hi" })).body).toMatchObject({ sent: true });
  });

  it("a broken %-escape in a house name or a page path is a 400 \"bad address\", not a 500, and logs nothing", async () => {
    const hub = await phoneHub();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await hub.call("GET", "/phone/%E0%A4%A")).toMatchObject({ status: 400, body: { reason: "bad address" } });
    await hub.pair();
    expect(await hub.call("GET", "/api/houses/%E0%A4%A")).toMatchObject({ status: 400, body: { reason: "bad address" } });
    expect(logged).not.toHaveBeenCalled();
  });

  it("bad JSON, a non-object body, or the wrong field type is a 400 and sends nothing", async () => {
    const hub = await phoneHub();
    await hub.pair();
    for (const body of ["{", "[]", "null", "42", '"hi"', "{\"message\":", "\u0000", "", "{}"]) {
      expect((await hub.call("POST", hub.houseUrl(P, "send"), body)).status, JSON.stringify(body)).toBe(400);
    }
    for (const message of [42, null, ["hi"], { text: "hi" }]) expect((await hub.call("POST", hub.houseUrl(P, "send"), { message })).status).toBe(400);
    expect(hub.place.launches).toHaveLength(0);
  });

  it("holds the hub's 4000-letter cap, counted after trimming, even for 20000 letters the full view allows", async () => {
    const hub = await phoneHub();
    await hub.pair();
    for (const message of ["a".repeat(4001), "a".repeat(20_000), "😀".repeat(2001)]) {
      expect((await hub.call("POST", hub.houseUrl(P, "send"), { message })).body).toMatchObject({ sent: false, reason: expect.stringMatching(/too long/) });
    }
    expect(hub.place.launches).toHaveLength(0);
    expect((await hub.call("POST", hub.houseUrl(P, "send"), { message: `   ${"a".repeat(4000)}\n\n` })).body).toMatchObject({ sent: true });
  });

  it("passes unicode and bidi controls through as plain words", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const message = "fix ‮gnp.exe‬ and 漢字 ✓";
    expect((await hub.call("POST", hub.houseUrl(P, "send"), { message })).body).toMatchObject({ sent: true });
    expect(hub.place.launches[0].command.join("\n")).toContain(message);
  });

  it("a body right at 128 KB is read; the cap is the hub's 4000 letters, not the reader", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const body = JSON.stringify({ message: "a".repeat(BODY_LIMIT - '{"message":""}'.length) });
    expect(Buffer.byteLength(body)).toBe(BODY_LIMIT);
    expect((await hub.call("POST", hub.houseUrl(P, "send"), body)).body).toMatchObject({ sent: false, reason: expect.stringMatching(/too long/) });
  });

  it("a body over 128 KB gets a 413 with a reason, not a dropped connection", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const reply = await hub.call("POST", hub.houseUrl(P, "send"), JSON.stringify({ message: "a".repeat(BODY_LIMIT) }));
    expect(reply.status).toBe(413);
    expect(reply.body.reason).toMatch(/too much/);
  });

  it("a body over 128 KB never reaches the house, and the server keeps answering", async () => {
    const hub = await phoneHub();
    await hub.pair();
    await hub.call("POST", hub.houseUrl(P, "send"), JSON.stringify({ message: "a".repeat(BODY_LIMIT * 4) })).catch(() => undefined);
    await hub.call("POST", "/api/pair", JSON.stringify({ token: hub.token, pad: "a".repeat(BODY_LIMIT) })).catch(() => undefined);
    expect(hub.place.launches).toHaveLength(0);
    expect((await hub.call("GET", "/api/houses")).status).toBe(200);
  });

  it("Parallel runs only on confirm: true, nothing truthy-looking", async () => {
    const hub = await phoneHub();
    await hub.pair();
    for (const body of [{}, { confirm: "true" }, { confirm: 1 }, { confirm: [true] }, { confirm: false }]) {
      expect((await hub.call("POST", hub.houseUrl(P, "parallel"), body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(hub.place.launches).toHaveLength(0);
    expect((await hub.call("POST", hub.houseUrl(P, "parallel"), { confirm: true })).status).toBe(200);
  });
});

describe("page files", () => {
  it("serves the page with the CSP and nosniff, and the cookie isn't needed for it", async () => {
    const hub = await phoneHub();
    for (const path of ["/pair", "/phone/versions/stage/index.html", "/phone/phone.js", "/village/village.js"]) {
      const reply = await hub.call("GET", path);
      expect(reply.status, path).toBe(200);
      expect(reply.headers["content-security-policy"]).toMatch(/default-src 'self'.*script-src 'self'.*frame-ancestors 'none'/);
      expect(reply.headers["x-content-type-options"]).toBe("nosniff");
      expect(reply.headers["referrer-policy"]).toBe("no-referrer");
    }
    expect((await hub.call("GET", "/api/houses")).headers["content-security-policy"]).toBeDefined();
  });

  it("serves no source map, source file, folder, token, or anything outside its roots", async () => {
    const hub = await phoneHub();
    for (const path of [
      "/phone/phone.js.map",
      "/phone/phone.ts",
      "/phone/",
      "/phone",
      "/data/phone-token",
      "/phone/..%2F..%2Fdata%2Fphone-token",
      "/phone/%2e%2e%2f%2e%2e%2fdata%2fphone-token",
      "/village/..%2F..%2Fdata/phone-token",
      "/widget/..%2F..%2F..%2Fetc%2Fpasswd",
      "/phone/..%5C..%5Cdata%5Cphone-token",
      "/phone/phone.js%00.html",
      "/phone/%00",
      "/phone/..%2Fphone%2Fphone.js.map",
      "/PHONE/phone.js",
    ]) {
      const reply = await hub.call("GET", path);
      expect(reply.status, path).toBe(404);
      expect(reply.text).not.toContain(hub.token);
    }
  });

  it("pages are only read", async () => {
    const hub = await phoneHub();
    expect((await hub.call("POST", "/phone/phone.js", {})).status).toBe(405);
    expect((await hub.call("HEAD", "/pair")).status).toBe(200);
  });

  it("sends / and every old hub page to the stage, the only hub, and keeps their files for the stage", async () => {
    const hub = await phoneHub();
    for (const path of ["/", "/phone/index.html", "/phone/versions/index.html", "/phone/versions/home/index.html", "/phone/versions/party/index.html", "/phone/versions/wild/index.html", "/phone/versions/world/index.html"]) {
      const reply = await hub.call("GET", path);
      expect(reply.status, path).toBe(302);
      expect(reply.headers.location, path).toBe("/phone/versions/stage/index.html");
    }
    expect((await hub.call("GET", "/?open=kite%20shop")).headers.location).toBe("/phone/versions/stage/index.html?open=kite%20shop");
    expect((await hub.call("GET", "/phone/versions/home/api.js")).status).toBe(200);
  });
});

describe("staying up", () => {
  it("a client stuck mid-headers or mid-body doesn't hold up the next one", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const stuckHeaders = connect(hub.port, "127.0.0.1");
    stuckHeaders.write(`GET /api/houses HTTP/1.1\r\nHost: ${hub.self}\r\n`);
    const stuckBody = connect(hub.port, "127.0.0.1");
    stuckBody.write(`POST /api/pair HTTP/1.1\r\nHost: ${hub.self}\r\nOrigin: ${hub.origin}\r\nContent-Length: 1000\r\n\r\n{"tok`);
    expect((await hub.call("GET", "/api/houses")).status).toBe(200);
    expect((await hub.call("POST", hub.houseUrl(P, "stop"), {})).status).toBe(200);
    stuckHeaders.destroy();
    stuckBody.destroy();
  });

  it("answers 200 calls at once", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const replies = await Promise.all(Array.from({ length: 200 }, (_, at) => hub.call("GET", at % 10 ? "/api/houses" : hub.houseUrl(P))));
    expect(replies.every((reply) => reply.status === 200)).toBe(true);
  }, 30_000);

  it("ten house reads in flight don't hold up a Stop for a second", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const reads = Array.from({ length: 10 }, () => hub.call("GET", hub.houseUrl(P)));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const started = Date.now();
    await hub.call("POST", hub.houseUrl(P, "stop"), {});
    const waited = Date.now() - started;
    await Promise.all(reads);
    expect(waited).toBeLessThan(300);
  }, 30_000);

  it("a cookie still works after a restart, and a desk that throws gives a 500 without its insides", async () => {
    const hub = await phoneHub();
    await hub.pair();
    await hub.restart();
    expect((await hub.call("GET", "/api/houses")).status).toBe(200);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    hub.street.value = null as never;
    const reply = await hub.call("GET", hub.houseUrl(P));
    expect(reply.status).toBe(500);
    expect(reply.text).not.toMatch(/TypeError|at |\/Users\//);
  });
});
