import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { CLASSROOM_HOUSE } from "../../lib/hub/street-file";

// phone/sw.js runs in the browser, so it is loaded here with a stand-in `self`
// and only its notificationclick handler is driven.
const WORKER = readFileSync(join(__dirname, "..", "..", "phone", "sw.js"), "utf8");

type Tapped = { opened: string[]; messages: unknown[] };

async function tap(house: string, appOpen: boolean): Promise<Tapped> {
  const tapped: Tapped = { opened: [], messages: [] };
  const handlers = new Map<string, (event: unknown) => void>();
  const app = { url: "http://hub.test/", focus: async () => {}, postMessage: (message: unknown) => tapped.messages.push(message) };
  const self = {
    addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    clients: { matchAll: async () => (appOpen ? [app] : []), openWindow: async (address: string) => tapped.opened.push(address) },
  };
  runInNewContext(WORKER, { self, caches: {}, fetch: () => {}, URL });
  let work: Promise<unknown> = Promise.resolve();
  handlers.get("notificationclick")!({ notification: { close: () => {}, data: { house } }, waitUntil: (promise: Promise<unknown>) => (work = promise) });
  await work;
  return tapped;
}

describe("tapping a phone alert", () => {
  it("opens a house's chat on the street page", async () => {
    expect(await tap("kite-shop", false)).toEqual({ opened: ["/#kite-shop"], messages: [] });
    expect(await tap("kite-shop", true)).toEqual({ opened: [], messages: [{ open: "kite-shop" }] });
  });

  it("opens Home's classroom for the report card, never the street's chat of that name", async () => {
    expect(await tap(CLASSROOM_HOUSE, false)).toEqual({ opened: ["/phone/versions/home/index.html#classroom"], messages: [] });
    expect(await tap(CLASSROOM_HOUSE, true)).toEqual({ opened: [], messages: [{ open: CLASSROOM_HOUSE }] });
  });
});
