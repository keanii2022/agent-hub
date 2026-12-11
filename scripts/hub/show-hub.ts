// What `npm run hub:show` does (step 56), with the two macOS commands handed in
// so the tests never move the owner's windows.

import { requestShow } from "../../lib/hub/show-request";
import { WIDGET_ID } from "../../widget/install";

export type ShellCommand = { file: string; args: string[] };
export type RunCommand = (command: ShellCommand) => Promise<void>;

/**
 * Mission Control's "Show Desktop", the same thing its F11 key and hot corner do.
 * It needs no permission. Apple doesn't document the "1", but Mission Control has
 * taken it since OS X 10.7. A second press brings the windows back.
 */
export const SHOW_DESKTOP: ShellCommand = {
  file: "/System/Applications/Mission Control.app/Contents/MacOS/Mission Control",
  args: ["1"],
};

/**
 * Übersicht's own AppleScript command, so the widget reads the request now
 * instead of at its next 20 s poll. Only while Übersicht runs: a plain `tell`
 * would start it. The first time, macOS asks whether the app running this may control Übersicht.
 */
export const REFRESH_WIDGET: ShellCommand = {
  file: "/usr/bin/osascript",
  args: [
    "-e",
    'if application id "tracesOf.Uebersicht" is running then',
    "-e",
    `tell application id "tracesOf.Uebersicht" to refresh widget id "${WIDGET_ID}"`,
    "-e",
    "end if",
  ],
};

export const REFRESH_FAILED_WORDS = "Couldn't wake the widget at once; it opens the close look at its next refresh, within 20 seconds.";
export const DESKTOP_FAILED_WORDS = "Couldn't show the desktop; the widget still opens the close look.";

/** Leaves the request, then wakes the widget and shows the desktop. Returns what went wrong, if anything; the request stands either way. */
export async function showHub({ requestFile, now, run }: { requestFile: string; now: Date; run: RunCommand }): Promise<string[]> {
  requestShow(requestFile, now);
  const problems: string[] = [];
  await run(REFRESH_WIDGET).catch(() => problems.push(REFRESH_FAILED_WORDS));
  await run(SHOW_DESKTOP).catch(() => problems.push(DESKTOP_FAILED_WORDS));
  return problems;
}
