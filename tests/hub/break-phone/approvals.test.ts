import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { cleanBreakFolders } from "../break/break-desk";
import { closePhoneServers, phoneHub } from "./phone-hub";

afterEach(async () => {
  await closePhoneServers();
  cleanBreakFolders();
});

const A = "kite-shop";
const B = "rope-shop";
const LONG = { command: `cat ${"deep/".repeat(800)}PLAN.md` };

describe("answering requests on the phone", () => {
  it("refuses an id never shown, even one that is really waiting, and the tool still waits", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const { id, answer } = await hub.ask(A, undefined, 300);
    await hub.restart();
    for (const choice of ["allow", "deny"]) expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice })).status).toBe(409);
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id: randomUUID(), choice: "allow" })).status).toBe(409);
    expect(await answer).toBe("timeout");
  });

  it("refuses another house's id, and fetching it from the wrong house doesn't open it", async () => {
    const hub = await phoneHub({ projects: [A, B] });
    await hub.pair();
    const inA = await hub.ask(A, LONG);
    const inB = await hub.ask(B);
    expect(inA.read.body.approvals[0]).toMatchObject({ truncated: true });
    expect((await hub.call("POST", hub.houseUrl(B, "answer"), { id: inA.id, choice: "allow" })).status).toBe(409);
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id: inB.id, choice: "deny" })).status).toBe(409);
    expect((await hub.call("GET", hub.houseUrl(B, `approvals/${inA.id}`))).status).toBe(404);
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id: inA.id, choice: "allow" })).body).toMatchObject({ answered: false, reason: expect.stringMatching(/Open the whole request/) });
    expect((await hub.call("POST", hub.houseUrl(B, "answer"), { id: inB.id, choice: "deny" })).body).toEqual({ answered: true });
    expect(await inB.answer).toBe("deny");
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id: inA.id, choice: "deny" })).body).toEqual({ answered: true });
    expect(await inA.answer).toBe("deny");
  });

  it("won't allow a cut request until fetched, takes no allow look-alike, then allows once fetched", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const { id, answer, read } = await hub.ask(A, LONG);
    expect(read.text).not.toContain("deep/".repeat(200));
    for (const choice of ["Allow", "ALLOW", " allow", "allow\u0000", "yes", ""]) {
      const reply = await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice });
      expect(reply.body.answered, choice).toBe(false);
    }
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).status).toBe(409);
    const whole = await hub.call("GET", hub.houseUrl(A, `approvals/${id}`));
    expect(whole.body.fullWords).toContain("deep/".repeat(200));
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).body).toEqual({ answered: true });
    expect(await answer).toBe("allow");
  });

  it("a second answer is refused and the first one stands", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const { id, answer } = await hub.ask(A);
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "deny" })).body).toEqual({ answered: true });
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).body.answered).toBe(false);
    expect(await answer).toBe("deny");
  });

  it("two answers at the same moment: exactly one counts", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const { id, answer } = await hub.ask(A);
    const replies = await Promise.all(["deny", "allow", "deny", "allow"].map((choice) => hub.call("POST", hub.houseUrl(A, "answer"), { id, choice })));
    const won = replies.filter((reply) => reply.body.answered === true);
    expect(won).toHaveLength(1);
    expect(await answer).toBe(["deny", "allow", "deny", "allow"][replies.indexOf(won[0])]);
  });

  it("an answer after the request timed out is refused", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const { id, answer } = await hub.ask(A, undefined, 150);
    expect(await answer).toBe("timeout");
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).body.answered).toBe(false);
  });

  it("a fetch of a request after a restart needs a fresh look first", async () => {
    const hub = await phoneHub();
    await hub.pair();
    const { id, answer } = await hub.ask(A, LONG);
    await hub.call("GET", hub.houseUrl(A, `approvals/${id}`));
    await hub.restart();
    expect((await hub.call("GET", hub.houseUrl(A, `approvals/${id}`))).status).toBe(404);
    await hub.call("GET", hub.houseUrl(A));
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).status).toBe(409);
    await hub.call("GET", hub.houseUrl(A, `approvals/${id}`));
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).body).toEqual({ answered: true });
    expect(await answer).toBe("allow");
  });

  it("a house taken off the street while open can't be answered, and is back when it returns", async () => {
    const hub = await phoneHub({ projects: [A, B] });
    await hub.pair();
    const { id, answer } = await hub.ask(A);
    const whole = hub.street.value;
    hub.street.value = whole.filter((house) => house.project !== A);
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).status).toBe(404);
    expect((await hub.call("GET", "/api/houses")).body.houses.map((house: { project: string }) => house.project)).toEqual([B]);
    hub.street.value = whole;
    expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).body).toEqual({ answered: true });
    expect(await answer).toBe("allow");
  });

  it("ids with traversal or junk are refused before they touch a file", async () => {
    const hub = await phoneHub();
    await hub.pair();
    await hub.ask(A);
    for (const id of ["../../phone-token", "..%2F..%2Fphone-token", "a\u0000b", "", " ", "__proto__"]) {
      expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).status, id).toBe(409);
    }
    for (const id of [42, null, ["x"], { id: "x" }]) expect((await hub.call("POST", hub.houseUrl(A, "answer"), { id, choice: "allow" })).status).toBe(400);
    for (const path of ["approvals/..%2F..%2Fphone-token", "approvals/__proto__"]) expect((await hub.call("GET", hub.houseUrl(A, path))).status, path).toBe(404);
  });
});
