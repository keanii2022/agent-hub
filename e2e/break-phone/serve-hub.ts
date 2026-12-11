// The phone server for the break-phone tests: what scripts/hub/phone-server.ts
// does when serving, except the village package is built into the folder
// given (once), not dist/phone-village. Each hub:phone start wipes and rebuilds
// dist/phone-village, so parallel spec files starting servers break each
// other's pages mid-test.
//   node --import ./scripts/hub/find-typescript.ts e2e/break-phone/serve-hub.ts <port> <village folder>

import { existsSync } from "node:fs";
import { join } from "node:path";
import { hubDatabasePath } from "../../lib/hub";
import { buildWidgetPackage } from "../../scripts/widget-build/package";
import { deskNow } from "../../scripts/hub/chat-read";
import { PHONE_HOST, createPhoneServer, pairLinkOf, tokenFileOf, tokenOrNew } from "../../scripts/hub/phone-api";

async function main(): Promise<void> {
  const [port, village] = [Number(process.argv[2]), process.argv[3]];
  if (!existsSync(join(village, "index.js"))) await buildWidgetPackage(village);
  const tokenFile = tokenFileOf(hubDatabasePath());
  const token = tokenOrNew(tokenFile);
  const repo = process.cwd();
  const server = createPhoneServer({ host: PHONE_HOST, port, tokenFile, deskNow, files: { phone: join(repo, "phone"), widget: join(repo, "widget"), village } });
  server.listen(port, PHONE_HOST, () => console.log(`Pair a phone: ${pairLinkOf(PHONE_HOST, port, token)}`));
}

main().catch((problem: unknown) => {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
});
