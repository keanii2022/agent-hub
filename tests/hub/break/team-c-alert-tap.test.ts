import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// Break team C (docs/break-log/team-c.md): phone/sw.js's alert tap when the app is already open,
// but on a page that never listens for the worker's message. Loaded with a stand-in `self`, as
// tests/hub/phone-alert-tap.test.ts does. it.fails marks the logged problem; drop it once fixed.
const WORKER = readFileSync(join(__dirname, "..", "..", "..", "phone", "sw.js"), "utf8");
const ORIGIN = "http://hub.test";

type Tapped = { opened: string[]; navigated: string[]; messages: unknown[] };

async function tapWhileOn(page: string, house: string): Promise<Tapped> {
  const tapped: Tapped = { opened: [], navigated: [], messages: [] };
  const handlers = new Map<string, (event: unknown) => void>();
  const app = {
    url: `${ORIGIN}${page}`,
    focus: async () => app,
    navigate: async (address: string) => tapped.navigated.push(address),
    postMessage: (message: unknown) => tapped.messages.push(message),
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    clients: { matchAll: async () => [app], openWindow: async (address: string) => tapped.opened.push(address) },
  };
  runInNewContext(WORKER, { self, caches: {}, fetch: () => {}, URL });
  let work: Promise<unknown> = Promise.resolve();
  handlers.get("notificationclick")!({ notification: { close: () => {}, data: { house } }, waitUntil: (promise: Promise<unknown>) => (work = promise) });
  await work;
  return tapped;
}

// Pages under phone/versions/ other than Home register no message listener, so a posted message is lost.
const listens = (page: string) => page === "/" || page.startsWith("/phone/versions/home/");
const landsSomewhere = (page: string, tapped: Tapped) => tapped.opened.length + tapped.navigated.length > 0 || (listens(page) && tapped.messages.length > 0);

describe("C6 an alert tapped while the app sits on the hub picker", () => {
  it.fails("opens the report card, not just the picker again", async () => {
    const page = "/phone/versions/index.html";
    expect(landsSomewhere(page, await tapWhileOn(page, "classroom"))).toBe(true);
  });

  it.fails("opens a waiting house, not just the picker again", async () => {
    const page = "/phone/versions/index.html";
    expect(landsSomewhere(page, await tapWhileOn(page, "kite-shop"))).toBe(true);
  });

  it("holds on the street page, which listens (control)", async () => {
    expect(landsSomewhere("/", await tapWhileOn("/", "kite-shop"))).toBe(true);
  });
});
