// One widget refresh in one Node process: a catch-up (like hub:catch-up),
// then the village as one line of JSON (like hub:village-state). The widget
// runs this directly with node, not through npm, so a refresh starts Node once.
// A catch-up that fails prints nothing on stdout, like the old `a && b`.
// Each project's asks command is run to the end first, so the answer is fresh.

import { spawn } from "node:child_process";
import { hubDatabasePath, hubFrozenAt } from "../../lib/hub";
import { claimDailyRound, mailFolderOf } from "../../lib/hub/mailboxes";
import { widgetRefreshAnswer } from "./village-answer";

// Once a day, the first refresh sends the bots out for every house. Left alone in a frozen hub (tests), or with HUB_MAIL_DAILY=off.
function startDailyMailRound(): void {
  if (hubFrozenAt() !== null || process.env.HUB_MAIL_DAILY === "off") return;
  if (!claimDailyRound(mailFolderOf(hubDatabasePath()), new Date())) return;
  const round = spawn(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/mail.ts", "all"],
    { detached: true, stdio: "ignore" },
  );
  round.unref();
}

async function refresh(): Promise<void> {
  console.log(await widgetRefreshAnswer());
  startDailyMailRound();
}

refresh().catch((problem: unknown) => {
  console.error(problem instanceof Error ? problem.message : String(problem));
  process.exitCode = 1;
});
