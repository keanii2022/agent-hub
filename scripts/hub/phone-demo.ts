import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHONE_PROJECT, writeFakeHub } from "../../tests/hub/phone-fixture";

// A demo of the phone hub to show off over a public tunnel: an invented street on
// the fake claude, in a throwaway folder. It never sees the real hub, crew, data/
// or ~/.claude, so nothing tapped on it can touch the Mac.
//
// The real server only takes its own loopback Host and Origin, so a small
// front door on DEMO_PORT rewrites both before passing requests on. That door
// lives here, in the demo only; the real hub:phone keeps its checks.

const REPO = join(import.meta.dirname, "..", "..");
const SERVER_PORT = 4280;
const DEMO_PORT = 4281;
const NODE_FLAGS = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts"];
const KNOCK_EVERY_MS = 45_000;
const BUSY_EVERY_MS = 70_000;

const DEMO_HOUSES: { project: string; done: number; total: number }[] = [
  { project: PHONE_PROJECT, done: 3, total: 9 },
  { project: "bakery", done: 0, total: 4 },
  { project: "garden", done: 6, total: 8 },
  { project: "rocket", done: 5, total: 5 },
  { project: "arcade", done: 2, total: 12 },
];

function planOf(done: number, total: number): string {
  const steps = Array.from({ length: total }, (_, at) => {
    const state = at < done ? "done" : at === done ? "current" : "not started";
    return `### ${at + 1}. Step ${at + 1}\n- **Status:** ${state}\n- Goal: demo step ${at + 1}.\n`;
  });
  return `# Plan\n\n${steps.join("\n")}`;
}

const root = mkdtempSync(join(tmpdir(), "agent-hub-phone-demo-"));
const hub = writeFakeHub(root, join(REPO, "tests", "hub", "fake-claude.mjs"));
const street = DEMO_HOUSES.map(({ project, done, total }) => {
  const folder = join(root, "Projects", project);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "PLAN.md"), planOf(done, total));
  return { project, folder };
});
writeFileSync(join(root, "data", "street.json"), JSON.stringify({ street }));

const server = spawn(process.execPath, [...NODE_FLAGS, "scripts/hub/phone-server.ts", "--port", String(SERVER_PORT)], {
  cwd: REPO,
  env: { ...process.env, ...hub.environment },
  stdio: ["ignore", "pipe", "inherit"],
});

const local = `127.0.0.1:${SERVER_PORT}`;
const frontDoor = createServer((incoming, outgoing) => {
  const headers = { ...incoming.headers, host: local };
  if (headers.origin !== undefined) headers.origin = `http://${local}`;
  const passOn = httpRequest({ host: "127.0.0.1", port: SERVER_PORT, method: incoming.method, path: incoming.url, headers }, (answer) => {
    outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(outgoing);
  });
  passOn.on("error", () => outgoing.writeHead(502).end());
  incoming.pipe(passOn);
});

let cookie = "";
async function call(method: string, path: string, body?: unknown): Promise<any> {
  const answer = await fetch(`http://${local}${path}`, {
    method,
    headers: { cookie, origin: `http://${local}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = answer.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  return answer.json().catch(() => null);
}

/** Keeps the street lively: a crew member comes to knock when fewer than two are waiting, and one house keeps busy. */
async function knockSoon(): Promise<void> {
  const { houses } = await call("GET", "/api/houses");
  const waiting = houses.filter((house: any) => house.light === "needs-you").length;
  const resting = houses.filter((house: any) => house.light !== "needs-you" && house.light !== "working");
  if (waiting >= 2 || resting.length === 0) return;
  const pick = resting[Math.floor(Math.random() * resting.length)];
  await call("POST", `/api/houses/${pick.project}/send`, { message: Math.random() < 0.3 ? "read the long plan" : "read the plan" });
}
async function keepBusy(): Promise<void> {
  const { houses } = await call("GET", "/api/houses");
  const idle = houses.filter((house: any) => house.light !== "needs-you" && house.light !== "working");
  if (idle.length > 0) await call("POST", `/api/houses/${idle[0].project}/send`, { message: "slow" });
}

let said = "";
server.stdout?.on("data", async (part: Buffer) => {
  said += part.toString("utf8");
  const link = /Pair a phone: \S+#(\S+)/.exec(said);
  if (link === null || cookie !== "") return;
  await call("POST", "/api/pair", { token: link[1] });
  frontDoor.listen(DEMO_PORT, "127.0.0.1", () => {
    console.log(`Demo street on http://127.0.0.1:${DEMO_PORT}`);
    console.log(`Pair path: /pair#${link[1]}`);
  });
  await keepBusy();
  await knockSoon();
  setInterval(() => knockSoon().catch(() => {}), KNOCK_EVERY_MS);
  setInterval(() => keepBusy().catch(() => {}), BUSY_EVERY_MS);
});

function shutDown(): void {
  server.kill();
  frontDoor.close();
  rmSync(root, { recursive: true, force: true });
  process.exit(0);
}
process.on("SIGINT", shutDown);
process.on("SIGTERM", shutDown);
server.on("exit", shutDown);
