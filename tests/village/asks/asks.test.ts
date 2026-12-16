import { describe, expect, it } from "vitest";
import {
  ASKERS_PER_HOUSE,
  houseAgentOf,
  answerIsOnRecord,
  askTypeOf,
  askerDrawables,
  askerIsUrgent,
  askerReach,
  askersInVillage,
  asksFrom,
  redraftWords,
  stampRoleOf,
  stampsFor,
  wordsAfterAnswer,
  type Asker,
} from "../../../lib/village/asks";
import { colourAt, createSurface, type ColourName } from "../../../lib/village/engine";
import { NOTES_NEEDED_FOR, SYSTEM_AGENT, type FeedChoice, type JsonValue } from "../../../lib/feed/format";
import type { DeskAnswer } from "../../../lib/decisions";
import { villageStateAt } from "../../../lib/village/state";
import { feedLine, momentAt } from "../../feed/lines";
import { TEAM_PROJECT, teamHouse, villageWith } from "../delivery/helpers";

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
    expect(asks.map((ask) => [ask.from, ask.title, ask.preview, ask.type])).toEqual([
      ["checker", "poster", "Send the poster?", "email"],
    ]);
  });

  it("are every waiting ask in the village, each with its own title", () => {
    const projects = [
      { project: "garden" },
      { project: "ledger" },
    ];
    const seeds = feedLine({ at: "01:00", project: "garden", agent: "helper", status: "needs_human", what: "Buy seeds?", id: "seeds" });
    const real = feedLine({
      at: "02:00",
      project: "ledger",
      agent: SYSTEM_AGENT,
      status: "needs_human",
      what: "Refund: Pay back the invented teapot?",
      id: "real-ask",
      details: { title: "Refund", what: "Pay back the invented teapot?" },
    });
    const at = (lines: ReturnType<typeof feedLine>[]) =>
      asksFrom(villageStateAt({ projects, lines, unreadable: [], now: momentAt("03:00") }));
    expect(at([seeds]).map((ask) => ask.lineId)).toEqual(["seeds"]);
    expect(at([seeds, real]).map((ask) => [ask.lineId, ask.from, ask.title, ask.preview])).toEqual([
      ["seeds", "helper", null, "Buy seeds?"],
      ["real-ask", "ledger agent", "Refund", "Pay back the invented teapot?"],
    ]);
  });
});

describe("the agents with an ask", () => {
  const village = villageWith(
    [
      feedLine({ at: "01:00", project: TEAM_PROJECT, agent: "refunds", status: "needs_human", what: "Refund A?", id: "a", request: "A" }),
      feedLine({ at: "01:10", project: TEAM_PROJECT, agent: "refunds", status: "needs_human", what: "Refund B?", id: "b", request: "B" }),
      ...["one", "two", "three", "four"].map((agent, index) =>
        feedLine({ at: `02:0${index}`, project: TEAM_PROJECT, agent, status: "needs_human", what: `Ask from ${agent}`, id: agent, request: agent }),
      ),
    ],
    "03:00",
  );

  it("stand one per agent outside their own house, its asks in the desk's order, never more than three per house", () => {
    const askers = askersInVillage(village);
    expect(askers.every((asker) => asker.project === TEAM_PROJECT)).toBe(true);
    expect(askers).toHaveLength(ASKERS_PER_HOUSE);
    expect(askers[0].asks.map((ask) => ask.lineId)).toEqual(["a", "b"]);
    expect(askers[0].at.x).toBeGreaterThan(teamHouse.body.x + teamHouse.body.width);
    // The agents past the third wait with the last one standing.
    expect(askers.at(-1)?.asks.map((ask) => ask.lineId)).toEqual(["two", "three", "four"]);
  });

  it("leave out an ask that already has its one answer (H6)", () => {
    const answered = new Set([`${TEAM_PROJECT}/a`, `${TEAM_PROJECT}/b`]);
    const askers = askersInVillage(village, answered);
    expect(askers.flatMap((asker) => asker.asks).some((ask) => answered.has(`${TEAM_PROJECT}/${ask.lineId}`))).toBe(false);
  });

  /** Whether `colour` shows in the mark over the asker's head. */
  const markShows = (asker: Asker, colour: ColourName, walkingUp: { key: string; walkedMs: number } | null = null): boolean => {
    const reach = askerReach(asker);
    const surface = createSurface();
    askerDrawables([asker], 0, walkingUp).forEach((drawable) => drawable.draw(surface));
    for (let y = reach.y; y < reach.y + 14; y += 1) {
      for (let x = reach.x; x < reach.x + reach.width; x += 1) if (colourAt(surface, x, y) === colour) return true;
    }
    return false;
  };

  it("each wear a yellow mark over the head, which goes once it walks up", () => {
    const [asker] = askersInVillage(village);
    expect(markShows(asker, "lamp")).toBe(true);
    expect(markShows(asker, "ember")).toBe(false);
    expect(markShows(asker, "lamp", { key: asker.key, walkedMs: 100 })).toBe(false);
  });

  it("wear a red mark instead when an ask is urgent", () => {
    const urgent = villageWith(
      [feedLine({ at: "01:00", project: TEAM_PROJECT, agent: "refunds", status: "needs_human", what: "Refund now?", id: "u", request: "U", urgent: true })],
      "03:00",
    );
    const [asker] = askersInVillage(urgent);
    expect(askerIsUrgent(asker)).toBe(true);
    expect(markShows(asker, "ember")).toBe(true);
    expect(markShows(asker, "lamp")).toBe(false);
  });

  it("bring a project's own printed ask as the house's own agent, never as \"system\"", () => {
    const printed = villageWith(
      [feedLine({ at: "01:00", project: TEAM_PROJECT, agent: SYSTEM_AGENT, status: "needs_human", what: "Refund this?", id: "p", request: "P" })],
      "03:00",
    );
    const [asker] = askersInVillage(printed);
    expect(asker).toMatchObject({ key: `${TEAM_PROJECT}/${TEAM_PROJECT} agent`, agent: `${TEAM_PROJECT} agent` });
    expect(asker.asks[0].from).toBe(houseAgentOf(TEAM_PROJECT));
  });
});

describe("an answer on the hub's record", () => {
  const answer: DeskAnswer = {
    project: "garden",
    lineId: "x",
    choice: "approve",
    note: null,
    decidedAt: "2026-10-05T14:00:00Z",
    projectSaid: null,
    reason: null,
  };

  it("clears the ask whatever the project said, and only when the hub wrote it down (H6)", () => {
    for (const outcome of ["accepted", "refused_by_project", "no_answer", "door_down", "already_decided"] as const) {
      expect(answerIsOnRecord({ outcome, words: "", answer }), outcome).toBe(true);
    }
    for (const outcome of ["note_needed", "not_recorded", "no_door", "not_waiting", "not_offered", "not_understood"] as const) {
      expect(answerIsOnRecord({ outcome, words: "" }), outcome).toBe(false);
    }
    expect(answerIsOnRecord("unreachable")).toBe(false);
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

  it("step 136: says who a note went back to, and a fresh card says its version and the note", () => {
    const sentBack = { words: "Sent back to Big Bro — rewriting." };
    expect(wordsAfterAnswer({ outcome: "accepted", words: "", answer, sentBack }, "garden")).toEqual({ words: sentBack.words, wasTaken: true });
    expect(redraftWords({ version: 2, note: "Too AI generated" })).toBe("v2, from your note: Too AI generated");
    expect(redraftWords(null)).toBe("");
  });

  it("step 136: knows an edit and a no among a line's own choices", () => {
    const line = { details: {}, choices: [{ id: "send", label: "I'll send it" }, { id: "reply-changes", label: "Make changes" }, { id: "skip", label: "Skip" }] };
    expect(["send", "reply-changes", "skip", "nope"].map((id) => stampRoleOf({ ...line, details: { [NOTES_NEEDED_FOR]: ["reply-changes"] } }, id))).toEqual(["go", "edit", "no", null]);
  });
});
