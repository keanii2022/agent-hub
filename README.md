# Agent Hub

A pixel-art village for the projects I'm building with AI agents. Each project
is a house. When an agent is working you see it; when it needs me, a "!" pops
up over its house; and I can click any house to talk to my agent crew about
that project without leaving the desktop.

![The widget's island over the wallpaper: the project houses with their neon name signs, the owner at his desk in the middle, and the ledger underneath.](docs/screenshots/widget-preview.png)

## What it does

- **One house per project.** I pick the houses: click the "+" on an empty lot
  and choose a project folder, right-click a house to move it out. Moving out
  never touches the project itself, and the street closes the gap.
- **Talk to a house's crew.** In the desktop widget, click a house and a chat
  box opens: the project's plan on top (steps done, now, next), then the
  conversation, streaming in as the crew answers. Each message goes to the
  agent whose job fits it, and each reply is signed, like "Hexx · builder".
  The crew shares one thread per house, so Mello sees what Hexx did. When an
  agent needs a yes, the panel shows "Jig wants to read PLAN.md" with Allow and
  Deny. Every agent keeps its own Claude Code chat per house, so "Open the full
  view" picks it up in Terminal.
  Sounds played with macOS's afplay: a blip on send, a chime when a reply
  lands, a soft knock when an agent needs a yes. The speaker button in the header opens a
  volume slider (0 is off).
  One tap for the usual asks: Next step, What's left, Commit + push (the push
  still waits for my Allow) and Phone link, plus Resume after a reply that was
  stopped or cut short. Under each reply, Simplify and Elaborate ask that same
  agent again. A strip under the header says the step, whether the work is
  pushed, and whether a server is running from the project. A tunnel link a
  reply gives is pinned on top with a QR code to scan with my phone.
  Parallel asks once, then runs my /parallel on that house's plan: Hexx builds
  every step left in waves, and each wave's push waits for my Allow.
- **The "!" when an agent needs me.** Click it and the ask opens as an RPG
  dialog: who is asking, what they want, and approve or reject. Urgent asks get
  a red "!". The hub never answers for me.
- **The ledger.** Under the village in the widget: every house's plan progress
  and today's commits.
- **Mailboxes.** Each house has one. Once a day, or when I press send, a bot
  walks out and comes back with a letter: what the project is, what I can do
  with it now, what it can't do yet, the steps waiting on me ("Your turn"),
  and how far the plan has come. The step facts come from the plan; a cheap
  model (Haiku, through my own Claude login) writes the plain words from the
  plan and the latest commits, with no tools. If it can't be reached, the last
  good letter stays. Frozen projects get a letter from the plan alone.
  `npm run hub:mail -- <project>` or `-- all` sends the bots by hand.
- **MCP tools.** A Claude session can ask the hub where things stand, who on
  the crew is working, see what is waiting for me, add a line to its house,
  and tick a plan step.

![The widget with the boxcutter crew's chat box open: the status strip and plan on top, messages answered by Hexx the builder, Jig the skeptic and Mello the reviewer with Simplify and Elaborate under each, the quick buttons, a text field and a button for the full view. The ledger runs under the village.](docs/screenshots/widget-chat.png)

## Run it

You need Node 24 and macOS for the widget.

The hub lives in a desktop widget that runs in [Übersicht](https://tracesof.net/uebersicht/):

```
npm install
npm run widget:install
```

That writes a small widget into Übersicht's widgets folder that draws with this
repo's code (`npm run widget:install -- <folder>` for another folder). Run it
again after pulling to update.

The widget sits under every window. `npm run hub:show` shows the desktop
(Mission Control's Show Desktop, like F11) and opens the widget's close look.
To put it on a key, in the Shortcuts app:

1. New shortcut, add the **Run Shell Script** action with
   `export PATH=<node folder>:$PATH; cd <path to agent-hub> && npm run hub:show`,
   where `<node folder>` is what `dirname $(which node)` prints in your
   terminal (Shortcuts doesn't load your shell setup).
2. In the shortcut's details (the ⓘ panel), **Add Keyboard Shortcut** and
   press the keys you want.

The first press, macOS asks whether Shortcuts may control Übersicht; allow it
so the widget zooms at once. Without it the close look still opens at the
widget's next refresh, within 20 seconds. Pressing again brings the windows back.

## The house chat: what it can and can't do

Each message goes to one agent of the crew, the agents with a file in
`~/.claude/agents/`:

- **Named:** a message that starts with or names an agent goes to it
  ("mello, review it", "C, try to break this", "send Jig").
- **Matched:** otherwise, the agent whose description fits the words best
  ("build the login page" goes to the builder, "is this plan any good" to the
  skeptic).
- **Otherwise** the builder (Hexx) answers. No model is asked, so the panel
  says "Hexx is on it..." the moment the message is sent, and while the reply
  runs, that crew member walks over and works in the house.

The agent then runs as `claude -p --agent <name> --resume <its session for that
house>` in the project's folder, with no shell in between. Every reply starts
with the house's latest shared conversation (who said what), so each agent
knows what the others did. Every house gets a fixed rule, written per house in
`config/houses.ts`:

- **Can:** read, edit and write files in its own project folder, search, look at
  `git status`, `diff` and `log`, run `npm test`.
- **Can't:** force push, delete, `curl` or `wget`, fetch or search the web, or
  touch anything outside its folder. For anything bigger, it tells me to open
  the full view.
- **Asks me:** a plain `git push`, anything else the agent wants, and anything Claude Code's own
  safety checks stop, shows in the panel as Allow / Deny. Only my click answers
  it; nothing is allowed by itself, and no answer in 15 minutes is a no. The
  chat's claude runs in the plain asking mode with the hub's own MCP server as
  its permission prompt tool (`mcp/permission-tool.ts`).
- One message at a time, up to 4000 characters. Closing the box only hides it:
  the reply keeps going, and opening the house again shows how far it got. Stop
  stops it, and a reply is cut off after 25 minutes (10 of work plus a whole approval wait).
- **Parallel** is the one exception, for that run only: it may also start
  subagents and use git worktree, checkout, switch, branch, merge, add, commit,
  rev-parse, `remote -v` and ls-remote, and gets 3 hours. A push still asks me,
  force pushes and branch deletes stay refused, and the strip shows
  "parallel · N working".

The tests run against a fake `claude` command; one real conversation has
been checked by hand.

## Phone

The same house chats on a phone: tap a house card, talk to its crew, Allow or
Deny, with the quick buttons, the status strip and sounds. It runs on the Mac.

```bash
npm run hub:phone                 # serves it on http://127.0.0.1:4180 and prints a pair link
npm run hub:phone -- pair         # prints the pair link again
npm run hub:phone -- new-token    # new link; every paired phone has to pair again
```

Open the pair link once on the phone (Safari in the iPhone Simulator reaches
the Mac's 127.0.0.1 as is). It signs that browser in and drops the token from
the address bar. Then Share, Add to Home Screen for the app.

Later, over Tailscale: start it on the Mac's Tailscale address,
`npm run hub:phone -- --host 100.x.y.z`, and pair from the phone. It only
listens on loopback or a Tailscale address and refuses anything else,
including 0.0.0.0. Never put it behind a public tunnel: it can approve
commands on the Mac.

The Mac must stay awake (Settings → Battery → prevent sleep when plugged in), and `npm run hub:install -- <mac>.<tailnet>.ts.net` keeps the hub up.

Face ID lock: right after pairing on the `.ts.net` name, the app offers to set up Face ID (a passkey); from then on the hub and the preview refuse everything until a Face ID check, and ask again after 5 idle minutes. Lost the passkey? Pair again from the Mac (`npm run hub:phone -- pair`) and set up a new one.

## What the hub promises

- **It never decides by itself.** A decision exists only when I click it.
- **It never changes another project.** It reads their news. A decision goes to
  the project's own door, the project checks it with its own rules, and it may
  say no. The house chat is the one way in, and only inside the fixed rule above.
- **Its record is add-only.** What the hub has seen and what I decided is
  written down and never changed or deleted.

The full list is in [RULES.md](RULES.md).

## Settings

All optional. Set them in the environment the widget and the `hub:*` commands
run in, for example `HUB_PLANS_FOLDER=/path/to/projects npm run hub:village-state`.

| Setting | What it does |
|---------|--------------|
| `HUB_PLANS_FOLDER` | A folder whose subfolders each hold a `PLAN.md`, for the plans and the ledger. Unset, only this hub's own plan shows. |
| `HUB_PROJECTS_FOLDERS` | Folders the "+" offers projects from, joined like `PATH`. Unset, it is `HUB_PLANS_FOLDER`, else `~/Projects`. Set it empty to offer none. |
| `HUB_DATABASE_PATH` | Where the hub keeps its record. Defaults to `data/hub.sqlite`, which git ignores. The street (which houses are up) is saved next to it. |
| `HUB_MAIL_MODEL` | The model that writes the mailbox letters. Defaults to `haiku`. |
| `HUB_FROZEN_PROJECTS` | More projects, comma-separated, whose letters come from the plan alone, with no crew run in their folder. Adds to the built-in frozen list. |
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
| `crew_notes` | Searches the crew notebook, the short lessons the whole crew shares, for the few that fit a job. Only reads. |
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

TypeScript, with the village drawn on a plain canvas (no game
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

`npm run e2e` drives the widget in a browser against an invented, frozen
village; it never touches the real record.

`npm run check:public` looks through every file git tracks for things that must
never be published: keys and tokens, passwords in config, tracked `.env` files,
email addresses, phone numbers and home-folder paths. Names that can't be
listed in a public file are read from `private/banned-names.txt` (never
committed). Anything flagged on purpose goes in the `ALLOWED` list in
`scripts/check-public.ts`, with a reason.

The pictures here are taken by the widget test (`e2e/widget-package.spec.ts`)
from its invented village, so `npm run e2e` retakes them.

## Where things are

- [PLAN.md](PLAN.md): the build steps and where each one stands.
- [ARCHITECTURE.md](ARCHITECTURE.md): the parts, the feed format and the tests.
- [RULES.md](RULES.md): the hard rules and open questions.
- [DECISIONS.md](DECISIONS.md): what was decided at each step, and why.
