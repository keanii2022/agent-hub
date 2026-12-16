import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type Gate = typeof import("../../phone/send-gate.js");
type Kept = typeof import("../../phone/offline-street.js");

const body = { dataset: {} as Record<string, string> };
let gate: Gate;
let kept: Kept;

beforeAll(async () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", { body, querySelectorAll: () => [], addEventListener: () => {} });
  vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
  gate = await import("../../phone/send-gate.js");
  kept = await import("../../phone/offline-street.js");
});

afterAll(() => vi.unstubAllGlobals());

describe("the resting strip's words", () => {
  const now = new Date(2026, 11, 16, 10, 0);

  it("names the clock and the limit, and the day when it isn't today", () => {
    expect(gate.restingWordsOf({ until: new Date(2026, 11, 16, 18, 0).toISOString(), limit: "weekly", reason: "" }, now)).toBe("Resting till 6pm (weekly limit)");
    expect(gate.restingWordsOf({ until: new Date(2026, 11, 16, 14, 30).toISOString(), limit: "5-hour", reason: "" }, now)).toBe("Resting till 2:30pm (5-hour limit)");
    expect(gate.restingWordsOf({ until: new Date(2026, 11, 18, 9, 0).toISOString(), limit: "weekly", reason: "" }, now)).toBe("Resting till Fri 9am (weekly limit)");
  });

  it("says a time it can't read as given", () => {
    expect(gate.restingWordsOf({ until: "6pm", limit: "weekly", reason: "" }, now)).toBe("Resting till 6pm (weekly limit)");
  });
});

describe("the send gate", () => {
  it("closes while the Mac is quiet or the crew rests, says why once per change, and marks the body", () => {
    const heard: { canSend: boolean; why: string | null }[] = [];
    const stop = gate.onSendGate((change: { canSend: boolean; why: string | null }) => heard.push(change));
    expect(gate.canSendNow()).toBe(true);
    gate.setMacQuiet(true);
    gate.setMacQuiet(true);
    expect(gate.canSendNow()).toBe(false);
    expect(body.dataset).toMatchObject({ offline: "yes", cantSend: "yes" });
    gate.setMacQuiet(false);
    const rest = { until: "6pm", limit: "weekly" as const, reason: "used up" };
    gate.setResting(rest);
    gate.setResting({ ...rest });
    expect(body.dataset).toEqual({ resting: "yes", cantSend: "yes" });
    gate.setResting(null);
    stop();
    expect(body.dataset).toEqual({});
    expect(heard).toEqual([
      { canSend: false, why: "The Mac is asleep." },
      { canSend: true, why: null },
      { canSend: false, why: "The crew's resting till 6pm (weekly limit)." },
      { canSend: true, why: null },
    ]);
  });
});

describe("the street kept for offline opens", () => {
  it("keeps only how the houses look, and gives them back at rest", () => {
    kept.keepStreet([{ project: "hub", build: "heart", light: "needs-you", answering: { display: "C" }, steps: { done: 2, total: 5 }, working: "testing" }], 1000);
    expect(kept.lastStreet()).toEqual({ at: new Date(1000), houses: [{ project: "hub", build: "heart", steps: { done: 2, total: 5 }, light: "idle", answering: null, lastAgent: null, working: null }] });
    kept.forgetStreet();
    expect(kept.lastStreet()).toBeNull();
  });
});
