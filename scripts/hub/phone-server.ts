// The hub on the phone (step 61). Run it with `npm run hub:phone`.
//   npm run hub:phone [-- --host <ip>] [-- --port <n>]   serves the phone page and prints its pair link
//   npm run hub:phone -- pair [--host <ip>] [--port <n>]       prints the pair link again, and a one-time code for the Home Screen app
//   npm run hub:phone -- new-token [--host <ip>] [--port <n>]  a new token: every paired phone has to pair again
//   npm run hub:phone -- --served-name <mac>.<tailnet>.ts.net  also answers that HTTPS name, from `tailscale serve` (or HUB_SERVED_NAME)
// Binds 127.0.0.1 unless --host names another loopback or a Tailscale address.

import { join } from "node:path";
import { hubDatabasePath } from "../../lib/hub";
import { PHONE_PACKAGE_FOLDER, buildWidgetPackage } from "../widget-build/package";
import { deskNow } from "./chat-read";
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

type Asked = { command: "serve" | "pair" | "new-token"; host: string; port: number; placeGiven: boolean; servedName: string | null };

function askedFrom(args: readonly string[], environment: Record<string, string | undefined> = process.env): Asked | string {
  const fromEnvironment = environment[SERVED_NAME_VARIABLE]?.trim().toLowerCase();
  const asked: Asked = { command: "serve", host: PHONE_HOST, port: PHONE_PORT, placeGiven: false, servedName: fromEnvironment ? fromEnvironment : null };
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at];
    if (word === "pair" || word === "new-token") asked.command = word;
    else if (word === "--host" && args[at + 1] !== undefined) {
      asked.host = args[++at];
      asked.placeGiven = true;
    } else if (word === "--port" && /^\d+$/.test(args[at + 1] ?? "") && Number(args[at + 1]) > 0 && Number(args[at + 1]) < 65536) {
      asked.port = Number(args[++at]);
      asked.placeGiven = true;
    } else if (word === "--served-name" && args[at + 1] !== undefined) asked.servedName = args[++at].toLowerCase();
    else return `hub:phone doesn't understand "${word}". Try: pair, new-token, --host <ip>, --port <n>, --served-name <name>.`;
  }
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
  // The page imports the village's drawing code as plain modules, built fresh like the widget's.
  await buildWidgetPackage(PHONE_PACKAGE_FOLDER);
  const repo = process.cwd();
  const server = createPhoneServer({
    host: asked.host,
    port: asked.port,
    tokenFile,
    deskNow,
    servedName: asked.servedName,
    files: { phone: join(repo, "phone"), widget: join(repo, "widget"), village: PHONE_PACKAGE_FOLDER },
  });
  server.on("error", (problem: NodeJS.ErrnoException) => {
    console.error(problem.code === "EADDRINUSE" ? `Port ${asked.port} is taken. Try --port <another>.` : problem.message);
    process.exitCode = 1;
  });
  server.listen(asked.port, asked.host, () => {
    console.log(`Phone hub on http://${hostAndPort(asked.host, asked.port)}`);
    if (asked.servedName !== null) console.log(`And on https://${asked.servedName} through tailscale serve: open that in Safari, pair, then Add to Home Screen for alerts.`);
    console.log(`Pair a phone: ${pairLinkOf(asked.host, asked.port, token)}`);
  });
}

main().catch((problem: unknown) => {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
});
