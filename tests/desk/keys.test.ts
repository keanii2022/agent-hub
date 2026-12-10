import { describe, expect, it } from "vitest";
import { isInAField } from "../../lib/desk";

describe("a key pressed in a field", () => {
  it("belongs to the field while the owner is typing or picking in it", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT", "textarea"]) expect(isInAField({ tagName })).toBe(true);
    expect(isInAField({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isInAField({ tagName: "BUTTON" })).toBe(false);
    expect(isInAField(null)).toBe(false);
  });
});
