# Agent Hub

A pixel-art village for the projects I'm building with AI agents. Each project
is a house. When an agent is working you see it; when it needs me, a "!" pops
up over its house; and I can click any house to talk to that project's Claude
without leaving the desktop.

![The plaza at dusk: five project houses with neon name signs on the upper streets, a "!" by the boxcutter house, an empty lot for sale, the owner at his desk in the middle, and the crew's cottages along the streets below.](docs/screenshots/plaza.png)

## What it does

- **One house per project.** I pick the houses: click the "+" on an empty lot
  and choose a project folder, right-click a house to move it out. Moving out
  never touches the project itself, and the street closes the gap.
- **Talk to a house's Claude.** In the desktop widget, click a house and a chat
  box opens: the project's plan on top (steps done, now, next), then the
  conversation, streaming in as Claude answers. It is the same chat Claude Code
  saves, so "Open the full view" picks it up in Terminal.
- **The "!" when an agent needs me.** Click it and the ask opens as an RPG
  dialog: who is asking, what they want, and approve or reject. Urgent asks get
  a red "!". The hub never answers for me.
- **The ledger.** Under the village in the widget: every house's plan progress
  and today's commits. In the web hub, press **C** for the full build board.
- **MCP tools.** A Claude session can ask the hub where things stand, who on
  the crew is working, see what is waiting for me, add a line to its house,
  and tick a plan step.

![The widget with boxcutter's chat box open: the plan on top, a short conversation, a text field and a button for the full view. The ledger runs under the village.](docs/screenshots/widget-chat.png)

![An agent's ask over the dimmed village: its pixel portrait, two lines of the request and big rubber-stamp buttons.](docs/screenshots/ask-dialog.png)

## Run it

You need Node 24 and macOS for the widget.

```
npm install
npm run hub
```

Then open http://localhost:4040. **P** pauses and plays the village, **C**
opens the build board, **Esc** goes back. Tab and Enter reach everything.

The desktop widget runs in [Übersicht](https://tracesof.net/uebersicht/):

```
npm run widget:install
```

That writes a small widget into Übersicht's widgets folder that draws with this
repo's code (`npm run widget:install -- <folder>` for another folder). Run it
again after pulling to update. The house chat and the "+" live only in the
widget; the web page can't start programs, so it shows the street and plans
read-only.

## The house chat: what it can and can't do

Each message runs `claude -p --resume <that house's session>` in the project's
folder, with no shell in between. The widget can't show permission prompts, so
every house gets a fixed rule, written per house in `config/houses.ts`:

- **Can:** read, edit and write files in its own project folder, search, look at
  `git status`, `diff` and `log`, run `npm test`.
- **Can't:** push, delete, `curl` or `wget`, fetch or search the web, or touch
  anything outside its folder. For anything bigger, it tells me to open the full
  view.
- One message at a time, up to 4000 characters. Closing the box stops a running
  reply, and a reply is cut off after 10 minutes.

The tests run against a fake `claude` command; one real conversation has
been checked by hand.

## What the hub promises

- **It never decides by itself.** A decision exists only when I click it.
- **It never changes another project.** It reads their news. A decision goes to
  the project's own door, the project checks it with its own rules, and it may
  say no. The house chat is the one way in, and only inside the fixed rule above.
- **Its record is add-only.** What the hub has seen and what I decided is
  written down and never changed or deleted.

The full list is in [RULES.md](RULES.md).

## Settings

All optional. Set them when starting the hub, for example
`HUB_PLANS_FOLDER=/path/to/projects npm run hub`.

| Setting | What it does |
|---------|--------------|
| `HUB_PLANS_FOLDER` | A folder whose subfolders each hold a `PLAN.md`, for the plans and the build board. Unset, only this hub's own plan shows. |
| `HUB_PROJECTS_FOLDERS` | Folders the "+" offers projects from, joined like `PATH`. Unset, it is `HUB_PLANS_FOLDER`, else `~/Projects`. Set it empty to offer none. |
| `HUB_DATABASE_PATH` | Where the hub keeps its record. Defaults to `data/hub.sqlite`, which git ignores. The street (which houses are up) is saved next to it. |
| `HUB_CREW_FILE` | The crew file the crew hook writes and the village reads. Defaults to `data/crew.json`, which git ignores. Set it empty to turn the crew off. |

## Hook up a Claude session

```
claude mcp add agent-hub -- npm run --silent --prefix /path/to/agent-hub mcp
```

| Tool | What it does |
|------|--------------|
| `village_houses` | What each house is doing right now. Only reads. |
| `waiting_for_owner` | Everything waiting for me. Only reads. |
| `board` | Every project's progress and current step. Only reads. |
| `steps` | One project's full step list. Only reads. |
| `report` | Adds one line to the village for the session's project. Can't ask or decide anything. |
| `crew` | Who on the crew is working, on what, and how each one's last job went. Only reads (and closes runs that were stopped). |
| `tick` | Ticks a step done in a project's `PLAN.md`, or puts it back. Changes nothing else. |

### Hooking it up

The crew (any agent with a file in `~/.claude/agents/`) shows up once Claude
Code tells the hub when a subagent starts and stops. Add this to
`~/.claude/settings.json`, with your path:

```json
"hooks": {
  "SubagentStart": [{ "hooks": [{ "type": "command", "command": "node /path/to/agent-hub/scripts/hub/crew-hook.mjs start" }] }],
  "SubagentStop": [{ "hooks": [{ "type": "command", "command": "node /path/to/agent-hub/scripts/hub/crew-hook.mjs stop" }] }]
}
```

The MCP server, as `claude mcp add` writes it into `~/.claude.json`:

```json
"mcpServers": {
  "agent-hub": { "type": "stdio", "command": "npm", "args": ["run", "--silent", "--prefix", "/path/to/agent-hub", "mcp"] }
}
```

The hook is plain Node with nothing to install, and never fails a session.

## How it's built

Next.js and TypeScript, with the village drawn on a plain canvas (no game
library). Each project's activity is read from disk, checked against one shared
feed format, and kept in an add-only SQLite record; the village only draws what
that record says. The widget is the same drawing code, bundled for Übersicht.
The house chat is a small script that runs the `claude` command. More in
[ARCHITECTURE.md](ARCHITECTURE.md).

## Tests and the safety check

```
npm run typecheck
npm test
npm run e2e
npm run check:public
```

`npm run e2e` starts its own hub, frozen at one moment, so stop any hub you
already have running first.

`npm run check:public` looks through every file git tracks for things that must
never be published: keys and tokens, passwords in config, tracked `.env` files,
email addresses, phone numbers and home-folder paths. Names that can't be
listed in a public file are read from `private/banned-names.txt` (never
committed). Anything flagged on purpose goes in the `ALLOWED` list in
`scripts/check-public.ts`, with a reason.

The pictures here come from the tests' frozen hub. The plaza is a copy of the
plaza test's own picture under `e2e/`; `npm run screenshots` retakes the ask
dialog and the build board.

## Where things are

- [PLAN.md](PLAN.md): the build steps and where each one stands.
- [ARCHITECTURE.md](ARCHITECTURE.md): the parts, the feed format and the tests.
- [RULES.md](RULES.md): the hard rules and open questions.
- [DECISIONS.md](DECISIONS.md): what was decided at each step, and why.
