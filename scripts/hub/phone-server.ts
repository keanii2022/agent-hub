// The hub on the phone (step 61). Run it with `npm run hub:phone`.
//   npm run hub:phone [-- --host <ip>] [-- --port <n>]   serves the phone page and prints its pair link
//   npm run hub:phone -- pair [--host <ip>] [--port <n>]       prints the pair link again, and a one-time code for the Home Screen app
//   npm run hub:phone -- new-token [--host <ip>] [--port <n>]  a new token: every paired phone has to pair again
//   npm run hub:phone -- --served-name <mac>.<tailnet>.ts.net  also answers that HTTPS name, from `tailscale serve` (or HUB_SERVED_NAME)
//   npm run hub:phone -- --served-name <name> [--preview-port <n>]  plus the dev server preview on 127.0.0.1:<n> (4181), for `tailscale serve --https=8443`
// Binds 127.0.0.1 unless --host names another loopback or a Tailscale address.
// Under launchd the pair link stays out of the log (it holds the pair secret): `pair` prints it.

import { join } from "node:path";
import { hubDatabasePath } from "../../lib/hub";
import { PHONE_PACKAGE_FOLDER, buildWidgetPackage } from "../widget-build/package";
import { deskNow } from "./chat-read";
import { HUB_AGENT_LABEL } from "./hub-agent";
import { neverWaitForMeaning } from "./note-meaning";
import {
  PAIR_CODE_MINUTES,
  PHONE_HOST,
  PHONE_PORT,
  SERVED_NAME_VARIABLE,
  createPhoneServer,
  hostAndPort,
  hostRefusal,
  newPairCode,
  newToken,
  pairCodeFileOf,
  pairLinkOf,
  servedNameRefusal,
  tokenFileOf,
  tokenOrNew,
} from "./phone-api";
import { phoneLockOf } from "./phone-lock";
import { PREVIEW_PORT, PREVIEW_PUBLIC_PORT, createPreviewServer, previewsOf } from "./phone-preview";

type Asked = { command: "serve" | "pair" | "new-token"; host: string; port: number; placeGiven: boolean; servedName: string | null; previewPort: number | null };

/** launchd names the job it started in XPC_SERVICE_NAME. */
const isHubAgent = (environment: Record<string, string | undefined> = process.env): boolean => environment.XPC_SERVICE_NAME === HUB_AGENT_LABEL;

const stamp = (): string => new Date().toISOString();

/** launchd restarts the hub whenever it ends, so each end says why in the log. */
function logWhyItEnds(): void {
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.once(signal, () => {
      console.log(`${stamp()} Phone hub stopping: got ${signal}.`);
      process.exit(0);
    });
  }
  process.once("uncaughtException", (problem) => {
    console.error(`${stamp()} Phone hub stopping: ${problem.stack ?? problem.message}`);
    process.exit(1);
  });
  process.once("exit", (code) => console.log(`${stamp()} Phone hub ended (exit code ${code}).`));
}

const isPortWord = (word: string | undefined): boolean => /^\d+$/.test(word ?? "") && Number(word) > 0 && Number(word) < 65536;

function askedFrom(args: readonly string[], environment: Record<string, string | undefined> = process.env): Asked | string {
  const fromEnvironment = environment[SERVED_NAME_VARIABLE]?.trim().toLowerCase();
  const asked: Asked = { command: "serve", host: PHONE_HOST, port: PHONE_PORT, placeGiven: false, servedName: fromEnvironment ? fromEnvironment : null, previewPort: null };
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at];
    if (word === "pair" || word === "new-token") asked.command = word;
    else if (word === "--host" && args[at + 1] !== undefined) {
      asked.host = args[++at];
      asked.placeGiven = true;
    } else if (word === "--port" && isPortWord(args[at + 1])) {
      asked.port = Number(args[++at]);
      asked.placeGiven = true;
    } else if (word === "--served-name" && args[at + 1] !== undefined) asked.servedName = args[++at].toLowerCase();
    else if (word === "--preview-port" && isPortWord(args[at + 1])) asked.previewPort = Number(args[++at]);
    else return `hub:phone doesn't understand "${word}". Try: pair, new-token, --host <ip>, --port <n>, --served-name <name>, --preview-port <n>.`;
  }
  if (asked.previewPort !== null && asked.servedName === null) return "--preview-port needs --served-name: the preview only runs behind tailscale serve.";
  if (asked.servedName !== null) asked.previewPort ??= PREVIEW_PORT;
  if (asked.previewPort !== null && (asked.previewPort < 1024 || asked.previewPort === asked.port)) return `--preview-port ${asked.previewPort} can't be used: pick a free port from 1024 up, not the hub's own.`;
  return hostRefusal(asked.host) ?? (asked.servedName === null ? null : servedNameRefusal(asked.servedName, asked.host)) ?? asked;
}

async function main(): Promise<void> {
  const asked = askedFrom(process.argv.slice(2));
  if (typeof asked === "string") {
    console.error(asked);
    process.exitCode = 1;
    return;
  }
  const tokenFile = tokenFileOf(hubDatabasePath());
  if (asked.command !== "serve" && !asked.placeGiven) {
    console.log(`(The link below uses the default ${hostAndPort(PHONE_HOST, PHONE_PORT)}. If the hub runs elsewhere, add --host <ip> and/or --port <n>.)`);
  }
  if (asked.command === "new-token") {
    console.log(`New token. Pair again: ${pairLinkOf(asked.host, asked.port, newToken(tokenFile))}`);
    return;
  }
  const token = tokenOrNew(tokenFile);
  if (asked.command === "pair") {
    console.log(pairLinkOf(asked.host, asked.port, token));
    const { code } = newPairCode(pairCodeFileOf(tokenFile));
    console.log(`In the Home Screen app, type the code ${code} instead (works once, for ${PAIR_CODE_MINUTES} minutes).`);
    return;
  }
  console.log(`${stamp()} Phone hub starting (pid ${process.pid}).`);
  logWhyItEnds();
  // The page imports the village's drawing code as plain modules, built fresh like the widget's.
  await buildWidgetPackage(PHONE_PACKAGE_FOLDER);
  const repo = process.cwd();
  const hubPorts = asked.previewPort === null ? [asked.port] : [asked.port, asked.previewPort];
  const previews = asked.servedName === null ? undefined : previewsOf({ hubPorts });
  const lock = asked.servedName === null ? undefined : phoneLockOf({ servedName: asked.servedName, tokenFile });
  neverWaitForMeaning();
  const server = createPhoneServer({
    host: asked.host,
    port: asked.port,
    tokenFile,
    deskNow,
    servedName: asked.servedName,
    previews,
    lock,
    files: { phone: join(repo, "phone"), widget: join(repo, "widget"), village: PHONE_PACKAGE_FOLDER },
  });
  server.on("error", (problem: NodeJS.ErrnoException) => {
    console.error(problem.code === "EADDRINUSE" ? `Port ${asked.port} is taken. Try --port <another>.` : problem.message);
    process.exitCode = 1;
  });
  server.listen(asked.port, asked.host, () => {
    console.log(`Phone hub on http://${hostAndPort(asked.host, asked.port)}`);
    if (asked.servedName !== null) console.log(`And on https://${asked.servedName} through tailscale serve: open that in Safari, pair, then Add to Home Screen for alerts.`);
    if (isHubAgent()) console.log("To pair a phone, run: npm run hub:phone -- pair");
    else console.log(`Pair a phone: ${pairLinkOf(asked.host, asked.port, token)}`);
  });
  if (asked.servedName === null || asked.previewPort === null || previews === undefined) return;
  const { servedName, previewPort } = asked;
  const preview = createPreviewServer({ servedName, tokenFile, previews, hubPorts, lock });
  preview.on("error", (problem: NodeJS.ErrnoException) => {
    console.error(problem.code === "EADDRINUSE" ? `Preview port ${previewPort} is taken. Try --preview-port <another>.` : problem.message);
    process.exitCode = 1;
  });
  preview.listen(previewPort, "127.0.0.1", () => {
    console.log(`Dev server preview on http://127.0.0.1:${previewPort}, for: tailscale serve --bg --https=${PREVIEW_PUBLIC_PORT} http://127.0.0.1:${previewPort}`);
  });
}

main().catch((problem: unknown) => {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
});
