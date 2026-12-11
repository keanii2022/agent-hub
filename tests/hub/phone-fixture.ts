import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeInventedCrew } from "./crew-fixture";

// A whole invented hub for the phone tests (step 61): one house on the street,
// a fake `claude` first on PATH, an invented crew, and no notices. It never
// reads the owner's real hub, crew or ~/.claude.

export const PHONE_PROJECT = "kite-shop";

export type FakeHub = { root: string; projectFolder: string; databasePath: string; environment: Record<string, string> };

/** `fakeClaude` is tests/hub/fake-claude.mjs, passed in: vitest and playwright load this file as different module kinds. */
export function writeFakeHub(root: string, fakeClaude: string): FakeHub {
  const projectFolder = join(root, "Projects", PHONE_PROJECT);
  const claudeHome = join(root, "claude-home");
  const bin = join(root, "bin");
  const data = join(root, "data");
  for (const folder of [projectFolder, claudeHome, bin, data]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(bin, "claude"), `#!${process.execPath}\nimport(${JSON.stringify(fakeClaude)});\n`);
  chmodSync(join(bin, "claude"), 0o755);
  writeInventedCrew(claudeHome);
  writeFileSync(join(data, "street.json"), JSON.stringify({ street: [{ project: PHONE_PROJECT, folder: projectFolder }] }));
  const databasePath = join(data, "hub.sqlite");
  return {
    root,
    projectFolder,
    databasePath,
    environment: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: root,
      CLAUDE_CONFIG_DIR: claudeHome,
      HUB_DATABASE_PATH: databasePath,
      HUB_PROJECTS_FOLDERS: join(root, "Projects"),
      HUB_NOTIFIER: "",
    },
  };
}
