import { describe, expect, it } from "vitest";
import { replyLinesOf } from "../../widget/chat.js";

// Step 60e: a reply shows **bold**, `code` and "- " bullets; everything else stays plain text.
describe("a reply's little markdown", () => {
  it("reads bold, code and bullets, and leaves the rest as it was written", () => {
    expect(replyLinesOf("**No single current step:** run `npm test`\n- one\n- **two**\nplain *star* and # hash")).toEqual([
      { bullet: false, parts: [{ kind: "bold", text: "No single current step:" }, { kind: "text", text: " run " }, { kind: "code", text: "npm test" }] },
      { bullet: true, parts: [{ kind: "text", text: "one" }] },
      { bullet: true, parts: [{ kind: "bold", text: "two" }] },
      { bullet: false, parts: [{ kind: "text", text: "plain *star* and # hash" }] },
    ]);
  });

  it("keeps markup-looking letters as text, never as anything the page would run", () => {
    const [line] = replyLinesOf('<img src=x onerror="alert(1)"> **<b>hi</b>**');
    expect(line.parts).toEqual([
      { kind: "text", text: '<img src=x onerror="alert(1)"> ' },
      { kind: "bold", text: "<b>hi</b>" },
    ]);
  });

  it("leaves an unclosed mark, an empty one and a dash with no space alone, and keeps blank lines", () => {
    expect(replyLinesOf("**open\n``\n-not a bullet\n")).toEqual([
      { bullet: false, parts: [{ kind: "text", text: "**open" }] },
      { bullet: false, parts: [{ kind: "text", text: "``" }] },
      { bullet: false, parts: [{ kind: "text", text: "-not a bullet" }] },
      { bullet: false, parts: [] },
    ]);
  });
});
