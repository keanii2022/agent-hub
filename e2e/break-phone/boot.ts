import { devices } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHONE_PROJECT, writeFakeHub } from "../../tests/hub/phone-fixture";

// Boots the real phone server on an invented hub with the fake claude (as
// e2e/phone.spec.ts does), with extra houses on the street if asked.
// Never the real data/ folder, never the real claude, no notices.

export const REPO = join(__dirname, "..", "..");
export { PHONE_PROJECT };
const { defaultBrowserType: _a, ...iPhone15 } = devices["iPhone 15"];
const { defaultBrowserType: _b, ...iPhoneSE } = devices["iPhone SE"];
const { defaultBrowserType: _c, ...iPhone15Landscape } = devices["iPhone 15 landscape"];
export { iPhone15, iPhoneSE, iPhone15Landscape };

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

const NODE_FLAGS = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts"];

export type BootedHub = {
  pairLink: string;
  origin: string;
  root: string;
  stop: () => Promise<void>;
  restart: () => Promise<void>;
  rotateToken: () => void;
  pairCode: () => string;
  close: () => Promise<void>;
};

export async function bootHub(extraHouses: string[] = []): Promise<BootedHub> {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-phone-break-"));
  const hub = writeFakeHub(root, join(REPO, "tests", "hub", "fake-claude.mjs"));
  if (extraHouses.length > 0) {
    const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
    for (const name of extraHouses) {
      const folder = join(root, "Projects", name);
      mkdirSync(folder, { recursive: true });
      street.push({ project: name, folder });
    }
    writeFileSync(join(root, "data", "street.json"), JSON.stringify({ street }));
  }
  const port = await freePort();
  const env = { ...process.env, ...hub.environment };
  let server: ChildProcess | null = null;
  let pairLink = "";

  async function start(): Promise<void> {
    const child = spawn(process.execPath, [...NODE_FLAGS, "scripts/hub/phone-server.ts", "--port", String(port)], { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"] });
    server = child;
    pairLink = await new Promise<string>((done, fail) => {
      let said = "";
      child.stdout?.on("data", (part: Buffer) => {
        said += part.toString("utf8");
        const link = /Pair a phone: (\S+)/.exec(said);
        if (link) done(link[1]);
      });
      child.stderr?.on("data", (part: Buffer) => (said += part.toString("utf8")));
      child.on("exit", () => fail(new Error(`hub:phone stopped: ${said}`)));
    });
  }

  async function stop(): Promise<void> {
    const child = server;
    server = null;
    if (child === null || child.exitCode !== null) return;
    await new Promise<void>((done) => {
      child.once("exit", () => done());
      child.kill();
    });
  }

  await start();
  return {
    get pairLink() {
      return pairLink;
    },
    origin: `http://127.0.0.1:${port}`,
    root,
    stop,
    restart: start,
    rotateToken() {
      const said = spawnSync(process.execPath, [...NODE_FLAGS, "scripts/hub/phone-server.ts", "new-token", "--port", String(port)], { cwd: REPO, env, encoding: "utf8" }).stdout;
      pairLink = /Pair again: (\S+)/.exec(said)?.[1] ?? pairLink;
    },
    /** `hub:phone -- pair` while the server runs, and the one-time code it prints. */
    pairCode() {
      const said = spawnSync(process.execPath, [...NODE_FLAGS, "scripts/hub/phone-server.ts", "pair", "--port", String(port)], { cwd: REPO, env, encoding: "utf8" }).stdout;
      const code = /the code (\d{6}) /.exec(said)?.[1];
      if (code === undefined) throw new Error(`hub:phone -- pair printed no code: ${said}`);
      return code;
    },
    async close() {
      await stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
