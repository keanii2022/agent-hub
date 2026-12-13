// Installs the floating village as an Übersicht widget (run by run-install.mjs,
// see there). Like the other scripts, it works from the repo's top folder.
//
// The widget it writes is small: the drawing code and the island stay in this
// repo, and the widget reaches them through links in its lib/ folder
// (Übersicht never treats files under lib/ as widgets of their own).

import { existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const WIDGET_FOLDER_NAME = "agent-hub.widget";
/** How Übersicht names the widget in AppleScript: its file's path in the widgets folder, with "." and "/" made "-". */
export const WIDGET_ID = "agent-hub-widget-index-jsx";
export const REFRESH_EVERY_MS = 20000;
export const FRESH_PREFIX = "fresh-";
export const DEFAULT_WIDGETS_FOLDER = join(homedir(), "Library", "Application Support", "Übersicht", "widgets");

const REPO = process.cwd();

export type WidgetInstall = {
  widgetsFolder: string;
  repo?: string;
  /** Where node and npm live. Übersicht runs commands without the owner's shell setup, so the widget names it. */
  nodeFolder?: string;
};

function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/**
 * The shell command the widget runs on every refresh: step 19's catch-up, then
 * the village as one line of JSON, in one Node process. It calls node itself
 * with the same flags as the npm scripts: npm would start Node twice more.
 */
export function widgetCommand(repo: string, nodeFolder: string): string {
  const node = shellQuoted(join(nodeFolder, "node"));
  return `cd ${shellQuoted(repo)} && ${node} --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning --import ./scripts/hub/find-typescript.ts scripts/hub/refresh.ts`;
}

/**
 * The start of the shell command a decision runs: float.js adds what the
 * button sent, quoted, as the one argument of `npm run hub:decide`.
 */
export function widgetDecideCommand(repo: string, nodeFolder: string): string {
  return [`export PATH=${shellQuoted(nodeFolder)}:"$PATH"`, `cd ${shellQuoted(repo)} && npm run --silent hub:decide --`].join("; ");
}

/** The start of the shell command a run button runs: run.js adds the house's name, quoted, as the one argument of `npm run hub:run`. */
export function widgetRunCommand(repo: string, nodeFolder: string): string {
  return [`export PATH=${shellQuoted(nodeFolder)}:"$PATH"`, `cd ${shellQuoted(repo)} && npm run --silent hub:run --`].join("; ");
}

/** The start of the shell command the "+" and "move out" run: street.js adds what to do and to which house, quoted. */
export function widgetHousesCommand(repo: string, nodeFolder: string): string {
  return [`export PATH=${shellQuoted(nodeFolder)}:"$PATH"`, `cd ${shellQuoted(repo)} && npm run --silent hub:houses --`].join("; ");
}

/** The start of the shell command a mailbox's "Send the bots" runs: the widget adds the house's name, quoted. */
export function widgetMailCommand(repo: string, nodeFolder: string): string {
  return [`export PATH=${shellQuoted(nodeFolder)}:"$PATH"`, `cd ${shellQuoted(repo)} && npm run --silent hub:mail --`].join("; ");
}

/** What the widget's restart button runs before it reloads: rebuild and relink, so the reload picks up the repo as it is now. */
export function widgetRestartCommand(repo: string, nodeFolder: string): string {
  return [`export PATH=${shellQuoted(nodeFolder)}:"$PATH"`, `cd ${shellQuoted(repo)} && npm run --silent widget:install`].join("; ");
}

/**
 * The start of the shell command the chat box runs: chat.js adds what to do,
 * the house's name and, for a send, the message as base64. It calls node
 * itself, like the refresh: the box asks every half second while a reply streams.
 */
export function widgetChatCommand(repo: string, nodeFolder: string): string {
  const node = shellQuoted(join(nodeFolder, "node"));
  return `cd ${shellQuoted(repo)} && ${node} --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning --import ./scripts/hub/find-typescript.ts scripts/hub/house-chat.ts`;
}

/** The start of the shell command the community hall runs (step 77c): chat.js adds what to do and, for a send, the message as base64. */
export function widgetHallCommand(repo: string, nodeFolder: string): string {
  const node = shellQuoted(join(nodeFolder, "node"));
  return `cd ${shellQuoted(repo)} && ${node} --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning --import ./scripts/hub/find-typescript.ts scripts/hub/hall-chat.ts`;
}

function widgetSource(repo: string, nodeFolder: string, freshFolder: string, soundsFolder: string): string {
  return `// Agent Hub's floating village. Written by \`npm run widget:install\` in
// ${repo}
// Run that again to update it; the drawing code lives in the repo.

import { React, run } from "uebersicht";

export const command = ${JSON.stringify(widgetCommand(repo, nodeFolder))};
const DECIDE_COMMAND = ${JSON.stringify(widgetDecideCommand(repo, nodeFolder))};
const RUN_COMMAND = ${JSON.stringify(widgetRunCommand(repo, nodeFolder))};
const HOUSES_COMMAND = ${JSON.stringify(widgetHousesCommand(repo, nodeFolder))};
const CHAT_COMMAND = ${JSON.stringify(widgetChatCommand(repo, nodeFolder))};
const HALL_COMMAND = ${JSON.stringify(widgetHallCommand(repo, nodeFolder))};
const RESTART_COMMAND = ${JSON.stringify(widgetRestartCommand(repo, nodeFolder))};
const MAIL_COMMAND = ${JSON.stringify(widgetMailCommand(repo, nodeFolder))};
// The chat's WAV files, played by afplay outside the web view, so a full path.
const SOUNDS_FOLDER = ${JSON.stringify(soundsFolder)};
export const refreshFrequency = ${REFRESH_EVERY_MS};
// float.js places the island itself (place.js), so the widget only pins its corner.
// The island is position: fixed, so this box stays empty; zero size keeps it from
// ever catching clicks meant for the desktop or the build-board widget.
export const className = "left: 0; top: 0; width: 0; height: 0;";

// Übersicht bundles this file with browserify, which would turn a plain
// import() into require(). Built this way, the browser loads the modules itself.
const loadModule = new Function("address", "return import(address)");
const LIB = "/${WIDGET_FOLDER_NAME}/lib/${freshFolder}";
let loading = null;

function floatingVillage() {
  loading = loading || Promise.all([loadModule(LIB + "/float.js"), loadModule(LIB + "/village/index.js")]);
  return loading;
}

class Village extends React.Component {
  componentDidMount() { this.show(); }
  componentDidUpdate() { this.show(); }
  show() {
    const { output, error } = this.props;
    floatingVillage()
      .then(([float, village]) => float.showFloatingVillage(this.host, village, { output, error }, { run, decideCommand: DECIDE_COMMAND, runCommand: RUN_COMMAND, housesCommand: HOUSES_COMMAND, chatCommand: CHAT_COMMAND, hallCommand: HALL_COMMAND, restartCommand: RESTART_COMMAND, mailCommand: MAIL_COMMAND, soundsFolder: SOUNDS_FOLDER }))
      .catch(() => {
        loading = null;
        this.host.textContent = "The village couldn't load. Run npm run widget:install in agent-hub again.";
      });
  }
  render() { return <div ref={(host) => { this.host = host; }} />; }
}

export const render = ({ output, error }) => <Village output={output} error={error} />;
`;
}

function linkFresh(link: string, target: string): void {
  if (lstatSync(link, { throwIfNoEntry: false })) unlinkSync(link);
  symlinkSync(target, link);
}

/** Writes the widget into `widgetsFolder` and returns its folder. Touches nothing else. */
export function installWidget({ widgetsFolder, repo = REPO, nodeFolder = dirname(process.execPath) }: WidgetInstall): string {
  const drawingCode = join(repo, "dist", "widget");
  if (!existsSync(join(drawingCode, "index.js"))) {
    throw new Error(`The drawing code isn't built yet. Run npm run build:widget in ${repo} first.`);
  }
  const widgetFolder = join(widgetsFolder, WIDGET_FOLDER_NAME);
  const lib = join(widgetFolder, "lib");
  mkdirSync(lib, { recursive: true });
  const widgetFiles = ["float.js", "ask.js", "run.js", "place.js", "ledger.js", "street.js", "chat.js", "sounds.js", "qr.js", "typing-pulse.js", "make-space.js", "approval-popup.js", "camera.js", "mailbox.js", "sounds"];
  // Links to files a later version deleted would still load in Übersicht, so they go.
  for (const name of readdirSync(lib)) {
    if (name !== "village" && !widgetFiles.includes(name)) unlinkSync(join(lib, name));
  }
  for (const name of widgetFiles) linkFresh(join(lib, name), join(repo, "widget", name));
  linkFresh(join(lib, "village"), drawingCode);
  // Übersicht's web view keeps its HTTP cache across app restarts, so the same URLs
  // would serve the old code. Each install loads through a new path that links back
  // to lib itself; relative imports inside the modules then resolve under it too.
  const freshFolder = `${FRESH_PREFIX}${Date.now().toString(36)}`;
  symlinkSync(".", join(lib, freshFolder));
  writeFileSync(join(widgetFolder, "index.jsx"), widgetSource(repo, nodeFolder, freshFolder, join(lib, freshFolder, "sounds")));
  return widgetFolder;
}
