import { describe, expect, it } from "vitest";
import {
  ASKERS_PER_HOUSE,
  askTypeOf,
  askerDrawables,
  askerReach,
  askersInVillage,
  asksFrom,
  stampsFor,
  wordsAfterAnswer,
} from "../../../lib/village/asks";
import { colourAt, createSurface } from "../../../lib/village/engine";
import { NOTES_NEEDED_FOR, SYSTEM_AGENT, type FeedChoice, type JsonValue } from "../../../lib/feed/format";
import type { DeskAnswer } from "../../../lib/decisions";
import { villageStateAt } from "../../../lib/village/state";
import { feedLine, momentAt } from "../../feed/lines";
import { APPROVAL_DESK, TEAM_PROJECT, approvalDeskHouse, villageWith } from "../delivery/helpers";

function lineWith(choices: FeedChoice[], details: JsonValue = {}) {
  return { choices, details };
}

const approveOrReject: FeedChoice[] = [
  { id: "approve", label: "Approve" },
  { id: "reject", label: "Reject" },
];

describe("what kind of ask it is", () => {
  it("reads the line's own kind, else an amount makes it money, else it is a letter", () => {
    expect(askTypeOf({ details: { kind: "client outreach" } })).toBe("outreach");
    expect(askTypeOf({ details: { kind: "public_post" } })).toBe("post");
    expect(askTypeOf({ details: { amount: 12, currency: "EUR" } })).toBe("money");
    expect(askTypeOf({ details: { kind: "something new" } })).toBe("email");
    expect(askTypeOf({})).toBe("email");
  });
});

describe("the stamps", () => {
  it("say the type's own words, go, edit, no, each sending the line's own choice", () => {
    const line = lineWith(
      [
        { id: "reject", label: "Reject" },
        { id: "approve", label: "Approve" },
        { id: "edit", label: "Make changes" },
      ],
      { [NOTES_NEEDED_FOR]: ["edit"] },
    );
    const stamps = stampsFor(line, "post");
    expect(stamps.map((stamp) => [stamp.words, stamp.role, stamp.choice.id, stamp.needsNote])).toEqual([
      ["POST", "go", "approve", false],
      ["EDIT", "edit", "edit", true],
      ["NOT YET", "no", "reject", true],
    ]);
    expect(stampsFor(line, "email").map((stamp) => stamp.words)).toEqual(["SEND", "EDIT", "HOLD"]);
    expect(stampsFor(line, "outreach").map((stamp) => stamp.words)).toEqual(["SEND", "EDIT", "SKIP"]);
  });

  it("never add a choice the line doesn't list: with no edit choice there is no EDIT stamp", () => {
    expect(stampsFor(lineWith(approveOrReject), "email").map((stamp) => stamp.words)).toEqual(["SEND", "HOLD"]);
  });

  it("use the money words only for a cancel, and the line's own labels otherwise", () => {
    const cancel = lineWith([
      { id: "cancel_one", label: "Cancel one" },
      { id: "keep_both", label: "Keep both" },
    ]);
    expect(stampsFor(cancel, "money").map((stamp) => stamp.words)).toEqual(["CANCEL IT", "KEEP BOTH"]);
    expect(stampsFor(lineWith(approveOrReject), "money").map((stamp) => stamp.words)).toEqual(["APPROVE", "REJECT"]);
  });

  it("show the line's own labels when its choices don't fall one each onto the three stamps", () => {
    const line = lineWith([
      { id: "small", label: "Print 100" },
      { id: "big", label: "Print 500" },
      { id: "reject", label: "Reject" },
    ]);
    expect(stampsFor(line, "email").map((stamp) => [stamp.words, stamp.role])).toEqual([
      ["PRINT 100", "go"],
      ["PRINT 500", "go"],
      ["REJECT", "no"],
    ]);
  });
});

describe("the asks in the village", () => {
  it("are the waiting decisions only, from the agent, with the project's own title and text for a printed ask", () => {
    const village = villageWith(
      [
        feedLine({ at: "01:00", project: TEAM_PROJECT, agent: "checker", status: "needs_human", what: "Send the poster?", id: "poster", details: { job: "poster" } }),
        feedLine({ at: "02:00", project: TEAM_PROJECT, agent: "checker", status: "result_ready", what: "The flyer is done", id: "flyer" }),
      ],
      "03:00",
    );
    const asks = asksFrom(village);
    expect(asks.map((ask) => [ask.from, ask.title, ask.preview, ask.type, ask.isDemo])).toEqual([
      ["checker", "poster", "Send the poster?", "email", true],
    ]);
  });

  it("let the scripted asks step aside once a real one is waiting (H10)", () => {
    const projects = [
      { project: "garden", data: "demo" as const },
      { project: "ledger", data: "real" as const },
    ];
    const scripted = feedLine({ at: "01:00", project: "garden", agent: "helper", status: "needs_human", what: "Buy seeds?", id: "seeds" });
    const real = feedLine({
      at: "02:00",
      project: "ledger",
      agent: SYSTEM_AGENT,
      status: "needs_human",
      what: "Refund: Pay back the invented teapot?",
      id: "real-ask",
      demo: false,
      details: { title: "Refund", what: "Pay back the invented teapot?" },
    });
    const at = (lines: ReturnType<typeof feedLine>[]) =>
      asksFrom(villageStateAt({ projects, lines, unreadable: [], now: momentAt("03:00") }));
    expect(at([scripted]).map((ask) => ask.lineId)).toEqual(["seeds"]);
    expect(at([scripted, real]).map((ask) => [ask.lineId, ask.from, ask.title, ask.preview, ask.isDemo])).toEqual([
      ["real-ask", "ledger", "Refund", "Pay back the invented teapot?", false],
    ]);
  });
});

describe("the agents with an ask", () => {
  const village = villageWith(
    [
      feedLine({ at: "01:00", project: APPROVAL_DESK, agent: "refunds", status: "needs_human", what: "Refund A?", id: "a", request: "A" }),
      feedLine({ at: "01:10", project: APPROVAL_DESK, agent: "refunds", status: "needs_human", what: "Refund B?", id: "b", request: "B" }),
      ...["one", "two", "three", "four"].map((agent, index) =>
        feedLine({ at: `02:0${index}`, project: TEAM_PROJECT, agent, status: "needs_human", what: `Ask from ${agent}`, id: agent, request: agent }),
      ),
    ],
    "03:00",
  );

  it("stand one per agent outside their own house, its asks in the desk's order, never more than three per house", () => {
    const askers = askersInVillage(village);
    const atTheDesk = askers.filter((asker) => asker.project === APPROVAL_DESK);
    expect(atTheDesk).toHaveLength(1);
    expect(atTheDesk[0].asks.map((ask) => ask.lineId)).toEqual(["a", "b"]);
    expect(atTheDesk[0].at.x).toBeGreaterThan(approvalDeskHouse.body.x + approvalDeskHouse.body.width);

    const atTheTeam = askers.filter((asker) => asker.project === TEAM_PROJECT);
    expect(atTheTeam).toHaveLength(ASKERS_PER_HOUSE);
    // The fourth agent's ask waits with the last one standing.
    expect(atTheTeam.at(-1)?.asks.map((ask) => ask.lineId)).toEqual(["three", "four"]);
  });

  it("leave out an ask that already has its one answer (H6)", () => {
    const askers = askersInVillage(village, new Set([`${APPROVAL_DESK}/a`, `${APPROVAL_DESK}/b`]));
    expect(askers.some((asker) => asker.project === APPROVAL_DESK)).toBe(false);
  });

  it("each wear a yellow mark over the head, which goes once it walks up", () => {
    const [asker] = askersInVillage(village);
    const reach = askerReach(asker);
    const yellowIn = (walkingUp: { key: string; walkedMs: number } | null): boolean => {
      const surface = createSurface();
      askerDrawables([asker], 0, walkingUp).forEach((drawable) => drawable.draw(surface));
      for (let y = reach.y; y < reach.y + 14; y += 1) {
        for (let x = reach.x; x < reach.x + reach.width; x += 1) if (colourAt(surface, x, y) === "lamp") return true;
      }
      return false;
    };
    expect(yellowIn(null)).toBe(true);
    expect(yellowIn({ key: asker.key, walkedMs: 100 })).toBe(false);
  });
});

describe("what the agent says once a stamp is pressed", () => {
  const answer: DeskAnswer = {
    project: "garden",
    lineId: "x",
    choice: "approve",
    note: null,
    decidedAt: "2026-10-05T14:00:00Z",
    projectSaid: "refused",
    reason: "The shop is shut today.",
  };

  it("shows a no in the project's own words, and a shut door as nothing sent", () => {
    expect(wordsAfterAnswer({ outcome: "refused_by_project", words: "", answer }, "garden")).toEqual({
      words: "garden said no: The shop is shut today.",
      wasTaken: false,
    });
    expect(wordsAfterAnswer({ outcome: "door_down", words: "", answer }, "garden").words).toBe(
      "garden's door is shut. Nothing was sent; decide it in garden itself.",
    );
    expect(wordsAfterAnswer({ outcome: "accepted", words: "", answer }, "garden")).toEqual({
      words: "Done. garden took it.",
      wasTaken: true,
    });
    expect(wordsAfterAnswer("unreachable", "garden").words).toBe("Can't reach the hub. Nothing was sent.");
  });
});
