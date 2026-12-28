import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { CLASSROOM_HOUSE } from "../../lib/hub/street-file";

// phone/sw.js runs in the browser, so it is loaded here with a stand-in `self`
// and only its notificationclick handler is driven.
const WORKER = readFileSync(join(__dirname, "..", "..", "phone", "sw.js"), "utf8");

type Tapped = { opened: string[]; navigated: string[] };

async function tap(house: string, appOpen: boolean, post?: string): Promise<Tapped> {
  const tapped: Tapped = { opened: [], navigated: [] };
  const handlers = new Map<string, (event: unknown) => void>();
  const app = { url: "http://hub.test/", focus: async () => {}, navigate: async (address: string) => tapped.navigated.push(address) };
  const self = {
    addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    clients: { matchAll: async () => (appOpen ? [app] : []), openWindow: async (address: string) => tapped.opened.push(address) },
  };
  runInNewContext(WORKER, { self, caches: {}, fetch: () => {}, URL });
  let work: Promise<unknown> = Promise.resolve();
  handlers.get("notificationclick")!({ notification: { close: () => {}, data: { house, post } }, waitUntil: (promise: Promise<unknown>) => (work = promise) });
  await work;
  return tapped;
}

describe("tapping a phone alert", () => {
  it("opens a house's room on the stage", async () => {
    expect(await tap("kite shop", false)).toEqual({ opened: ["/phone/versions/stage/index.html?open=kite%20shop"], navigated: [] });
    expect(await tap("kite shop", true)).toEqual({ opened: [], navigated: ["/phone/versions/stage/index.html?open=kite%20shop"] });
  });

  it("opens the post itself when that's what the alert is about", async () => {
    expect(await tap("kettle", false, "kettle/kettle-thursday")).toEqual({ opened: ["/phone/versions/stage/index.html?post=kettle%2Fkettle-thursday"], navigated: [] });
  });

  it("opens the stage itself for the report card, never a room of that name", async () => {
    expect(await tap(CLASSROOM_HOUSE, false)).toEqual({ opened: ["/phone/versions/stage/index.html"], navigated: [] });
    expect(await tap(CLASSROOM_HOUSE, true)).toEqual({ opened: [], navigated: ["/phone/versions/stage/index.html"] });
  });
});
