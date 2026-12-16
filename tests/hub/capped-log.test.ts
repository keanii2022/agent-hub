import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { trimInPlace } from "../../lib/hub/capped-log";
import { LAUNCHD_LOG_NAMES, trimLaunchdLogs } from "../../scripts/hub/crew-clock";

const linesOf = (count: number) => Array.from({ length: count }, (_, index) => `line ${String(index).padStart(4, "0")}`).join("\n") + "\n";

describe("trimInPlace", () => {
  it("leaves a small log alone", () => {
    const file = join(mkdtempSync(join(tmpdir(), "trim-")), "small.log");
    writeFileSync(file, linesOf(5));
    expect(trimInPlace(file, 1024)).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(linesOf(5));
  });

  it("keeps only the newer half, whole lines, past the cap", () => {
    const file = join(mkdtempSync(join(tmpdir(), "trim-")), "big.log");
    writeFileSync(file, linesOf(500));
    expect(trimInPlace(file, 1024)).toBe(true);
    const kept = readFileSync(file, "utf8");
    expect(kept.length).toBeLessThanOrEqual(512);
    expect(kept.endsWith("line 0499\n")).toBe(true);
    expect(kept.split("\n").filter(Boolean).every((line) => /^line \d{4}$/.test(line))).toBe(true);
  });

  it("never throws on a missing file", () => {
    expect(trimInPlace(join(tmpdir(), "no-such-folder-xyz", "gone.log"), 10)).toBe(false);
  });
});

describe("trimLaunchdLogs", () => {
  it("trims only the launchd logs that are over the cap", () => {
    const folder = mkdtempSync(join(tmpdir(), "launchd-"));
    expect(LAUNCHD_LOG_NAMES).toEqual(["crew-clock.log", "phone-hub.log"]);
    writeFileSync(join(folder, "crew-clock.log"), "x\n".repeat(1_100_000 + 10));
    writeFileSync(join(folder, "phone-hub.log"), "small\n");
    writeFileSync(join(folder, "other.log"), "x\n".repeat(1_100_000 + 10));
    expect(trimLaunchdLogs(folder)).toEqual(["crew-clock.log"]);
    expect(readFileSync(join(folder, "phone-hub.log"), "utf8")).toBe("small\n");
    expect(readFileSync(join(folder, "other.log"), "utf8").length).toBeGreaterThan(2 * 1024 * 1024);
  });
});
