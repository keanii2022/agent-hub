import { existsSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  SCREENSHOT_BYTES_AT_MOST,
  addScreenshotPart,
  ownerTurnOf,
  screenshotOf,
  screenshotsFolderOf,
  sendToHouse,
} from "../../../scripts/hub/talk-to-house";
import { argAfter, breakPlace, cleanBreakFolders } from "./break-desk";

afterEach(cleanBreakFolders);

const P = "kite-shop";
const ID = "33333333-2222-4333-8444-555555555555";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function base64Of(bytes: Buffer): string {
  return bytes.toString("base64");
}

/** A PNG-looking file of `size` bytes, sent in base64 pieces whose length is a multiple of 4. */
function sendPng(chatsFolder: string, size: number, id = ID) {
  const bytes = Buffer.alloc(size, 7);
  PNG.copy(bytes);
  const piece = 3 * 200_000;
  const outcomes = [];
  for (let at = 0; at === 0 || at * piece < size; at += 1) outcomes.push(addScreenshotPart(chatsFolder, P, id, String(at), base64Of(bytes.subarray(at * piece, (at + 1) * piece))));
  return outcomes;
}

describe("screenshot size and type", () => {
  it("takes exactly 5 MB and sends it", () => {
    const place = breakPlace();
    expect(sendPng(place.desk.chatsFolder, SCREENSHOT_BYTES_AT_MOST).every((outcome) => outcome.added)).toBe(true);
    expect(sendToHouse(place.desk, P, "look", { screenshots: [ID] })).toMatchObject({ sent: true });
  });

  it("refuses one byte over 5 MB as it arrives, and leaves no piece behind", () => {
    const place = breakPlace();
    const outcomes = sendPng(place.desk.chatsFolder, SCREENSHOT_BYTES_AT_MOST + 1);
    expect(outcomes.at(-1)).toMatchObject({ added: false, reason: expect.stringMatching(/too big/) });
    expect(readdirSync(screenshotsFolderOf(place.desk.chatsFolder, P))).toEqual([]);
    expect(sendToHouse(place.desk, P, "look", { screenshots: [ID] })).toMatchObject({ sent: false });
    expect(place.launches).toHaveLength(0);
  });

  it("refuses a zero-byte screenshot at send time", () => {
    const place = breakPlace();
    expect(addScreenshotPart(place.desk.chatsFolder, P, ID, "0", "")).toEqual({ added: true });
    expect(sendToHouse(place.desk, P, "", { screenshots: [ID] })).toMatchObject({ sent: false, reason: expect.stringMatching(/PNG or JPG/) });
    expect(place.launches).toHaveLength(0);
  });

  it("refuses a GIF, an SVG with a script and a text file pretending to be one", () => {
    for (const bytes of [Buffer.from("GIF89a....."), Buffer.from("<svg onload=alert(1)>"), Buffer.from("hello there")]) {
      const place = breakPlace();
      const padded = Buffer.concat([bytes, Buffer.alloc((3 - (bytes.length % 3)) % 3)]);
      expect(addScreenshotPart(place.desk.chatsFolder, P, ID, "0", base64Of(padded))).toEqual({ added: true });
      expect(sendToHouse(place.desk, P, "x", { screenshots: [ID] })).toMatchObject({ sent: false, reason: expect.stringMatching(/PNG or JPG/) });
    }
  });

  it("refuses bad ids, piece numbers, broken base64 and a piece before the first", () => {
    const place = breakPlace();
    const chats = place.desk.chatsFolder;
    expect(addScreenshotPart(chats, P, "../../x", "0", "AAAA")).toMatchObject({ added: false });
    expect(addScreenshotPart(chats, P, ID, "1000", "AAAA")).toMatchObject({ added: false });
    expect(addScreenshotPart(chats, P, ID, "-1", "AAAA")).toMatchObject({ added: false });
    expect(addScreenshotPart(chats, P, ID, "0", "AA$(id)A")).toMatchObject({ added: false });
    expect(addScreenshotPart(chats, P, ID, "0", "AAA")).toMatchObject({ added: false });
    expect(addScreenshotPart(chats, P, ID, "1", "AAAA")).toMatchObject({ added: false, reason: expect.stringMatching(/broken/) });
    expect(sendToHouse(place.desk, P, "x", { screenshots: ["../../../etc/passwd"] })).toMatchObject({ sent: false });
  });

  it("show-screenshot never reads outside the house's images", () => {
    const place = breakPlace();
    for (const file of ["../sessions.json", `${ID}.png/../../x`, `${ID}.gif`, "/etc/passwd"]) expect(screenshotOf(place.desk.chatsFolder, P, file)).toEqual({ screenshot: null });
  });
});

describe("a screenshot kept in a folder with spaces, quotes and shell letters", () => {
  it("reaches claude whole, gets a read rule, and shows on the owner's turn", () => {
    const place = breakPlace([P], { chatsFolderName: `chats with 'quotes' "and" $(dollars) \`ticks\`` });
    sendPng(place.desk.chatsFolder, 64);
    expect(sendToHouse(place.desk, P, "what's wrong?", { screenshots: [ID] })).toMatchObject({ sent: true, answering: { agent: "hexx" } });
    const command = place.launches[0].command;
    const message = command.at(-1)!;
    const path = /screenshot: (\/.*\.png)\./.exec(message)?.[1];
    expect(path).toBeDefined();
    expect(existsSync(path!)).toBe(true);
    expect(path).toContain("'quotes'");
    expect(command.some((word) => word.startsWith("Read(//") && word.includes("$(dollars)"))).toBe(true);
    expect(ownerTurnOf(message)).toEqual({ who: "you", text: "what's wrong?", screenshot: `${ID}.png`, screenshots: [`${ID}.png`] });
    expect(argAfter(command, "--agent")).toBe("hexx");
  });
});
