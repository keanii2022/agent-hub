import { describe, expect, it } from "vitest";
import { askerReach, askersInVillage, asksFrom, stampsFor } from "../../../lib/village/asks";
import { villageHouses } from "../../../lib/village/houses";
import { NOTES_NEEDED_FOR, type FeedChoice } from "../../../lib/feed/format";
import { feedLine } from "../../feed/lines";
import { TEAM_PROJECT, villageWith } from "../delivery/helpers";

// Trying to break step 46's asks: odd choice lists, odd text, crowded houses.

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("stamps for odd choice lists", () => {
  it("an ask with no choices gets no stamps, never an invented one", () => {
    expect(stampsFor({ choices: [], details: {} }, "email")).toEqual([]);
    expect(stampsFor({ details: {} }, "money")).toEqual([]);
  });

  it("six choices give six stamps in the line's order, each its own choice once, in its own words", () => {
    const choices: FeedChoice[] = ["approve", "edit", "reject", "later", "split", "forward"].map((id) => ({ id, label: `Do ${id}` }));
    const stamps = stampsFor({ choices, details: {} }, "email");
    expect(stamps.map((stamp) => stamp.choice.id)).toEqual(choices.map((choice) => choice.id));
    expect(stamps.map((stamp) => stamp.words)).toEqual(choices.map((choice) => choice.label.toUpperCase()));
  });

  it("two no-choices never both turn into HOLD", () => {
    const stamps = stampsFor({ choices: [{ id: "send", label: "Send" }, { id: "reject", label: "Reject" }, { id: "hold", label: "Hold" }], details: {} }, "email");
    expect(new Set(stamps.map((stamp) => stamp.words)).size).toBe(3);
  });

  it("a needsNote choice with an odd id still opens the note box and reads as an edit", () => {
    const [stamp] = stampsFor({ choices: [{ id: "tweak-it", label: "Tweak" }], details: { [NOTES_NEEDED_FOR]: ["tweak-it"] } }, "post");
    expect(stamp).toMatchObject({ needsNote: true, role: "edit" });
  });

  it("€, emoji and ß labels keep their characters when shouted", () => {
    const stamps = stampsFor({ choices: [{ id: "pay", label: "Pay €12 🙂" }, { id: "nope", label: "Straße" }], details: {} }, "email");
    expect(stamps.map((stamp) => stamp.words)).toEqual(["PAY €12 🙂", "STRASSE"]);
  });
});

describe("long and unusual ask text", () => {
  it("keeps a very long title and text with € and emoji whole for the letter", () => {
    const title = `Refund €49,99 🙂 ${"very long ".repeat(60)}`.trim();
    const text = `Pay back 💸 ${"line of text ".repeat(400)}`.trim();
    const village = villageWith(
      [feedLine({ at: "01:00", project: TEAM_PROJECT, agent: "checker", status: "needs_human", what: "Short", id: "long", details: { title, text } })],
      "02:00",
    );
    const [ask] = asksFrom(village);
    expect(ask.title).toBe(title);
    expect(ask.fullText).toBe(text);
    expect(ask.preview).toBe(text);
  });
});

describe("crowded houses", () => {
  it("two askers and then a 4th and 5th agent at one house: still three figures, the extra asks with the last one, in order", () => {
    const village = villageWith(
      [
        feedLine({ at: "01:00", project: TEAM_PROJECT, agent: "one", status: "needs_human", what: "1", id: "1", request: "1" }),
        feedLine({ at: "01:01", project: TEAM_PROJECT, agent: "two", status: "needs_human", what: "2", id: "2", request: "2" }),
        feedLine({ at: "01:02", project: TEAM_PROJECT, agent: "one", status: "needs_human", what: "1b", id: "1b", request: "1b" }),
        feedLine({ at: "01:03", project: TEAM_PROJECT, agent: "three", status: "needs_human", what: "3", id: "3", request: "3" }),
        feedLine({ at: "01:04", project: TEAM_PROJECT, agent: "four", status: "needs_human", what: "4", id: "4", request: "4" }),
        feedLine({ at: "01:05", project: TEAM_PROJECT, agent: "five", status: "needs_human", what: "5", id: "5", request: "5" }),
      ],
      "02:00",
    );
    const askers = askersInVillage(village).filter((asker) => asker.project === TEAM_PROJECT);
    expect(askers.map((asker) => asker.agent)).toEqual(["one", "two", "three"]);
    expect(askers.map((asker) => asker.asks.map((ask) => ask.lineId))).toEqual([["1", "1b"], ["2"], ["3", "4", "5"]]);
    expect(new Set(askers.map((asker) => asker.at.x)).size).toBe(3);

    // Once the 4th's neighbour is answered, the 4th gets its own figure.
    const after = askersInVillage(village, new Set([`${TEAM_PROJECT}/3`])).filter((asker) => asker.project === TEAM_PROJECT);
    expect(after.map((asker) => asker.agent)).toEqual(["one", "two", "four"]);
  });

  it("three askers at every house never stand on any house, and every house still has one", () => {
    const lines = villageHouses.filter((house) => typeof house.project === "string" && house.project !== "").flatMap((house, h) =>
      ["a", "b", "c"].map((agent, i) =>
        feedLine({ at: `01:${h}${i}`, project: house.project as string, agent, status: "needs_human", what: "x", id: `${h}-${agent}`, request: `${h}-${agent}` }),
      ),
    );
    const askers = askersInVillage(villageWith(lines, "03:00"));
    expect(askers.length).toBeGreaterThan(0);
    const onAHouse = askers.flatMap((asker) =>
      villageHouses.filter((house) => overlaps(askerReach(asker), house.body)).map((house) => `${asker.key} on ${house.project}`),
    );
    expect(onAHouse).toEqual([]);
    const asking = new Set(lines.map((line) => line.project));
    expect(new Set(askers.map((asker) => asker.project))).toEqual(asking);
    expect(askers.flatMap((asker) => asker.asks)).toHaveLength(lines.length);
  });
});
