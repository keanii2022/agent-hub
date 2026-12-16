import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SHELL_STYLE_HASH } from "../../scripts/hub/phone-api";

describe("the dark first-load shell (step 143)", () => {
  it("is allowed by the page's CSP hash, so editing the shell style without the hash fails here", () => {
    const page = readFileSync(join(import.meta.dirname, "../../phone/index.html"), "utf8");
    const styles = [...page.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1]);
    expect(styles).toHaveLength(1);
    expect(`sha256-${createHash("sha256").update(styles[0]).digest("base64")}`).toBe(SHELL_STYLE_HASH);
  });
});
