import { describe, expect, it } from "vitest";
import { chatCommandFor, screenshotCommandsFor, screenshotIdFrom } from "../../widget/chat.js";

// Step 60: a screenshot reaches the hub as shell commands, so each must stay small and quoted.
describe("the chat box's commands for a screenshot", () => {
  it("hands a big screenshot over in whole-base64 pieces, numbered in order, each well under a shell command's limit", () => {
    const base64 = "A".repeat(1_500_000);
    const commands = screenshotCommandsFor("chat", "kite-shop", "33333333-2222-4333-8444-555555555555", base64);
    expect(commands).toHaveLength(3);
    expect(commands.map((command) => command.split(" ")[4])).toEqual(["0", "1", "2"]);
    const pieces = commands.map((command) => command.split(" ")[5].slice(1, -1));
    expect(pieces.join("")).toBe(base64);
    expect(pieces.every((piece) => piece.length % 4 === 0 && piece.length <= 600_000)).toBe(true);
    expect(commands[0].startsWith("chat screenshot 'kite-shop' '33333333-2222-4333-8444-555555555555' 0 '")).toBe(true);
  });

  it("sends the screenshot's id after the message, and nothing extra without one", () => {
    expect(chatCommandFor("chat", "send", "it's", "", "33333333-2222-4333-8444-555555555555")).toBe("chat send 'it'\\''s' '' '33333333-2222-4333-8444-555555555555'");
    expect(chatCommandFor("chat", "send", "kite-shop", "hi")).toBe("chat send 'kite-shop' 'aGk='");
  });
});

describe("a screenshot's id", () => {
  it("is a uuid the hub takes, made without crypto.randomUUID", () => {
    const ids = Array.from({ length: 20 }, () => screenshotIdFrom(globalThis.crypto));
    expect(ids.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(20);
  });
});
