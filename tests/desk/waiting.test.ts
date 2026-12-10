import { describe, expect, it } from "vitest";
import { deskItemsFrom } from "../../lib/desk";
import { waitingPapersOf } from "../../lib/village/delivery";
import { villageStateAt, type VillageProject, type VillageState } from "../../lib/village/state";
import { feedLine, momentAt } from "../feed/lines";

const projects: VillageProject[] = [
  { project: "garden" },
  { project: "bakery" },
  { project: "ledger" },
];

const NOW = momentAt("10:00");

function villageWith(lines: Parameters<typeof villageStateAt>[0]["lines"], unreadable: string[] = []): VillageState {
  return villageStateAt({ projects, lines, unreadable, now: NOW });
}

const threeHouses = (): VillageState =>
  villageWith([
    feedLine({ at: "02:00", project: "garden", agent: "helper", request: "TASK-1", status: "needs_human", what: "Buy more seeds?", id: "garden-ask" }),
    feedLine({ at: "01:00", project: "garden", agent: "digger", request: "TASK-2", status: "result_ready", what: "The beds are dug", id: "garden-result" }),
    feedLine({ at: "06:00", project: "bakery", agent: "baker", request: "ORDER-7", status: "needs_human", what: "Bake a second batch?", id: "bakery-ask" }),
    feedLine({ at: "09:00", project: "ledger", agent: "clerk", request: "BILL-3", status: "needs_human", what: "Pay the flour bill today?", id: "ledger-ask", urgent: true }),
    feedLine({ at: "09:30", project: "ledger", agent: "clerk", request: "BILL-4", status: "working", what: "Adding up the week", id: "ledger-work" }),
  ]);

describe("what lies on the desk", () => {
  it("lists every waiting decision and every ready result from all projects, with who sent it and what it is", () => {
    const items = deskItemsFrom(threeHouses());

    expect(items.map((item) => [item.project, item.line.agent, item.kind, item.line.what])).toEqual([
      ["ledger", "clerk", "decision", "Pay the flour bill today?"],
      ["garden", "helper", "decision", "Buy more seeds?"],
      ["bakery", "baker", "decision", "Bake a second batch?"],
      ["garden", "digger", "result", "The beds are dug"],
    ]);
    expect(new Set(items.map((item) => item.project)).size).toBe(3);
  });

  it("puts urgent first, then what needs an answer, then what is ready to read, the longest wait on top", () => {
    const items = deskItemsFrom(threeHouses());

    // The urgent one has waited the shortest and still leads.
    expect(items[0]).toMatchObject({ isUrgent: true, waitedMs: 60_000 });
    // The result has waited the longest of all and still comes after every decision.
    expect(items.at(-1)).toMatchObject({ kind: "result", waitedMs: 9 * 60_000 });
    const decisions = items.filter((item) => item.kind === "decision" && !item.isUrgent);
    expect(decisions.map((item) => item.waitedMs)).toEqual([8 * 60_000, 4 * 60_000]);
  });

  it("gives the same order every time, whatever order the projects come in", () => {
    const village = threeHouses();
    const turnedRound: VillageState = { ...village, projects: [...village.projects].reverse() };

    expect(deskItemsFrom(turnedRound).map((item) => item.key)).toEqual(deskItemsFrom(village).map((item) => item.key));
  });

  it("keeps each item's project and line id at hand, under the same key the plaza uses for its paperwork", () => {
    const village = threeHouses();
    const items = deskItemsFrom(village);

    expect(items[0]).toMatchObject({ project: "ledger", lineId: "ledger-ask", key: "ledger/ledger-ask" });
    expect(items.map((item) => item.key).sort()).toEqual(waitingPapersOf(village).map((paper) => paper.key).sort());
  });

  it("is empty when nothing waits", () => {
    expect(deskItemsFrom(villageWith([]))).toEqual([]);
  });

  it("H9: a project whose feed failed leaves the others' items all still there", () => {
    const village = villageWith(
      [
        feedLine({ at: "06:00", project: "bakery", status: "needs_human", id: "bakery-ask" }),
        feedLine({ at: "09:00", project: "ledger", status: "needs_human", id: "ledger-ask" }),
      ],
      ["garden"],
    );

    expect(deskItemsFrom(village).map((item) => item.project)).toEqual(["bakery", "ledger"]);
  });

  it("H9: a silent project keeps what it asked before, and silence alone is not a broken feed", () => {
    const village = villageWith([
      feedLine({ at: "02:00", project: "garden", status: "needs_human", id: "garden-ask" }),
      feedLine({ at: "09:00", project: "bakery", status: "working", id: "bakery-work" }),
      feedLine({ at: "09:00", project: "ledger", status: "working", id: "ledger-work" }),
    ]);

    expect(deskItemsFrom(village).map((item) => item.project)).toEqual(["garden"]);
  });
});
