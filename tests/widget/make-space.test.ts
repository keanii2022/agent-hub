import { describe, expect, it } from "vitest";
import { makeSpace, spacesOf, withSpaceAfter } from "../../widget/make-space.js";

function memory() {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
}

describe("make space", () => {
  it("adds room after the newest turn once, per house, and survives a fresh read", () => {
    const storage = memory();
    expect(makeSpace(storage, "rocket", 4)).toEqual([4]);
    expect(makeSpace(storage, "rocket", 4)).toEqual([4]);
    expect(makeSpace(storage, "rocket", 6)).toEqual([4, 6]);
    expect(spacesOf(storage, "rocket", 6)).toEqual([4, 6]);
    expect(spacesOf(storage, "garden", 6)).toEqual([]);
  });

  it("does nothing on an empty chat, drops room the thread no longer reaches, and shrugs off junk", () => {
    const storage = memory();
    expect(makeSpace(storage, "rocket", 0)).toEqual([]);
    makeSpace(storage, "rocket", 5);
    expect(spacesOf(storage, "rocket", 3)).toEqual([]);
    storage.setItem("agent-hub-space:rocket", "not json");
    expect(spacesOf(storage, "rocket", 3)).toEqual([]);
    expect(makeSpace(null, "rocket", 2)).toEqual([2]);
  });

  it("puts a spacer after each turn that has room, skipping items that close no turn", () => {
    const spacer = () => "~";
    expect(withSpaceAfter(["a", "b", "c"], [2], spacer)).toEqual(["a", "b", "~", "c"]);
    const upTo = (item: string) => (item === "note" ? null : Number(item));
    expect(withSpaceAfter(["1", "2", "note", "3"], [2, 3], spacer, upTo)).toEqual(["1", "2", "~", "note", "3", "~"]);
  });
});
