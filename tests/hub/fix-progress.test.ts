import { expect, it } from "vitest";
import { fixProgressOf, readRun } from "../../lib/hub/fix-progress";

const does = (name: string, input: object = {}) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
const says = (text: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } });
const run = (...lines: string[]) => readRun(lines.join("\n"));
const NOW = new Date(2026, 11, 24, 0, 33);

it("H10: only what the run really did moves it along", () => {
  expect(run()).toEqual({ step: "looking", doing: null });
  expect(run(does("Read"), does("Grep"))).toMatchObject({ step: "looking" });
  expect(run(does("Bash", { command: "npx tsc --noEmit -p ." }))).toMatchObject({ step: "looking" });
  expect(run(does("Read"), does("Edit"))).toMatchObject({ step: "building" });
  expect(run(does("Write"), does("Bash", { command: "git status" }))).toMatchObject({ step: "building" });
  expect(run(does("Write"), does("Bash", { command: "npx vitest run tests/hub" }))).toMatchObject({ step: "checking" });
});

it("never goes back when a check sends the crew back to building", () => {
  expect(run(does("Edit"), does("Bash", { command: "npx playwright test" }), does("Edit"))).toMatchObject({ step: "checking" });
});

it("shows the newest thing said, short and plain, and never the lines for the records", () => {
  expect(run(says("Looking."), says("**Found it** in `ring`.\nMore."))).toMatchObject({ doing: "Found it in ring." });
  expect(run(says("Building it."), says("FIXED: the ring is blue"))).toMatchObject({ doing: "Building it." });
  expect(run(says("a".repeat(400))).doing).toHaveLength(140);
});

it("reads past a line that's still being written", () => {
  expect(run(does("Edit"), does("Write").slice(0, -9))).toMatchObject({ step: "building" });
});

it("counts the minutes and the unread lines, and only for the run that's this fix's own", () => {
  const fix = { state: "working" as const, runId: "a", unheard: ["Hello?", "More"] };
  const started = { runId: "a", startedAt: new Date(NOW.getTime() - 150_000).toISOString() };
  expect(fixProgressOf(fix, started, () => does("Edit"), NOW)).toEqual({ step: "building", doing: null, minutes: 2, unread: 2 });
  expect(fixProgressOf(fix, { ...started, runId: "b" }, () => "", NOW)).toBeNull();
  expect(fixProgressOf(fix, null, () => "", NOW)).toBeNull();
  expect(fixProgressOf({ ...fix, state: "ready" }, started, () => "", NOW)).toBeNull();
});

it("another job can say what counts as its check", () => {
  const steps = ['{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit"}]}}', '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"node ready"}}]}}'].join("\n");
  expect(readRun(steps).step).toBe("building");
  expect(readRun(steps, (command) => command === "node ready").step).toBe("checking");
});
