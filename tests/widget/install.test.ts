import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { REFRESH_EVERY_MS, WIDGET_FOLDER_NAME, installWidget, widgetCommand } from "../../widget/install";

// Inside the repo's git-ignored test output, so a test run writes nothing anywhere else.
const SCRATCH = join(import.meta.dirname, "..", "..", "test-results");
const temporaryFolders: string[] = [];

function temporaryFolder(): string {
  mkdirSync(SCRATCH, { recursive: true });
  const folder = mkdtempSync(join(SCRATCH, "widget-install-"));
  temporaryFolders.push(folder);
  return folder;
}

/** A stand-in repo with a built widget package, and an empty widgets folder next to it. */
function setUp(): { repo: string; widgetsFolder: string } {
  const folder = temporaryFolder();
  const repo = join(folder, "it's the repo");
  mkdirSync(join(repo, "dist", "widget"), { recursive: true });
  writeFileSync(join(repo, "dist", "widget", "index.js"), "export {};\n");
  const widgetsFolder = join(folder, "widgets");
  mkdirSync(widgetsFolder);
  return { repo, widgetsFolder };
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the widget install command", () => {
  it("writes one small widget that points back at the repo, and nothing else", () => {
    const { repo, widgetsFolder } = setUp();

    const widgetFolder = installWidget({ widgetsFolder, repo, nodeFolder: "/opt/node/bin" });

    expect(widgetFolder).toBe(join(widgetsFolder, WIDGET_FOLDER_NAME));
    expect(readdirSync(widgetsFolder)).toEqual([WIDGET_FOLDER_NAME]);
    expect(readdirSync(widgetFolder).sort()).toEqual(["index.jsx", "lib"]);
    expect(readdirSync(join(widgetFolder, "lib")).sort()).toEqual(["float.js", "village"]);
    expect(readlinkSync(join(widgetFolder, "lib", "float.js"))).toBe(join(repo, "widget", "float.js"));
    expect(readlinkSync(join(widgetFolder, "lib", "village"))).toBe(join(repo, "dist", "widget"));

    const widget = readFileSync(join(widgetFolder, "index.jsx"), "utf8");
    expect(widget).toContain(`export const command = ${JSON.stringify(widgetCommand(repo, "/opt/node/bin"))};`);
    expect(widget).toContain(`export const refreshFrequency = ${REFRESH_EVERY_MS};`);
    expect(widget).toContain(`"/${WIDGET_FOLDER_NAME}/lib"`);
  });

  it("runs step 19's two commands from the repo, even with a quote in its path", () => {
    const { repo } = setUp();
    const command = widgetCommand(repo, "/opt/node/bin");

    expect(command).toContain("npm run --silent hub:catch-up >/dev/null && npm run --silent hub:village-state");
    // The shell sees the path exactly as it is.
    const seen = execFileSync("/bin/sh", ["-c", command.replace(/ && npm run.*$/, " && pwd -P")], { encoding: "utf8" });
    expect(seen.trim().endsWith("it's the repo")).toBe(true);
  });

  it("can be run again to update the widget", () => {
    const { repo, widgetsFolder } = setUp();
    installWidget({ widgetsFolder, repo, nodeFolder: "/old/node" });

    const widgetFolder = installWidget({ widgetsFolder, repo, nodeFolder: "/new/node" });

    expect(readFileSync(join(widgetFolder, "index.jsx"), "utf8")).toContain("/new/node");
    expect(readlinkSync(join(widgetFolder, "lib", "village"))).toBe(join(repo, "dist", "widget"));
  });

  it("refuses, and writes nothing, before the drawing code is built", () => {
    const { repo, widgetsFolder } = setUp();
    rmSync(join(repo, "dist"), { recursive: true });

    expect(() => installWidget({ widgetsFolder, repo })).toThrow(/npm run build:widget/);
    expect(existsSync(join(widgetsFolder, WIDGET_FOLDER_NAME))).toBe(false);
  });
});
