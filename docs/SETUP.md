# Setup and reference

You need macOS, Node 24 and [Claude Code](https://claude.com/claude-code), signed in.

## Try the demo

```bash
npm install
npm run hub:phone-demo
```

Made-up projects and a pretend `claude`, in a throwaway folder. It prints a link
to open. It never touches your real projects, and no AI runs. The 3D models
aren't in this repo, so projects show as plain blocks.

## Run the hub

It's a small web app that runs on the Mac and opens on the phone.

```bash
npm run hub:phone                 # serves it on http://127.0.0.1:4180 and prints a pair link
npm run hub:phone -- pair         # prints the pair link again
npm run hub:phone -- new-token    # new link; every paired phone has to pair again
```

Open the pair link once. It signs that browser in and drops the token from the
address bar.

### On your phone

<img src="screenshots/phone-home.png" alt="The hub on a phone: the Classroom and the Hall, the ten crew members, and three projects on round stands." width="260">

1. Put [Tailscale](https://tailscale.com) (a private network between your own
   devices) on the Mac and the phone.
2. On the Mac, run `npm run hub:install -- <mac>.<tailnet>.ts.net`. That keeps
   the hub up in the background, from a frozen copy of the code. Run it again
   after a change to put the change on the phone.
3. Open the pair link on the phone, then Share, Add to Home Screen.
4. The app offers to set up Face ID (a passkey). From then on nothing opens
   without it, and it asks again after 5 idle minutes. Lost the passkey? Pair
   again from the Mac and set up a new one.

The hub only listens on the Mac itself or a Tailscale address and refuses
anything else, including 0.0.0.0. Never put it behind a public tunnel: it can
approve commands on the Mac. The Mac has to stay awake.

### The crew's own time

```bash
npm run crew:clock:install        # the crew's clock: study, improvement rounds, checks
npm run hub:notebook-model        # the small model that searches the crew's shared notes
```

Both are optional. The clock starts Claude runs on your own plan.

## Project chats: what they can and can't do

Each message goes to one agent of the crew, the agents with a file in
`~/.claude/agents/`:

- **Named:** a message that starts with or names an agent goes to it
  ("mello, review it", "C, try to break this", "send Jig").
- **Matched:** otherwise, the agent whose description fits the words best
  ("build the login page" goes to the builder, "is this plan any good" to the
  skeptic).
- **Otherwise** the builder (Hexx) answers. No model is asked, so the
  chat shows who's on it the moment the message is sent.

The agent then runs as `claude -p --agent <name> --resume <its session for that
project>` in the project's folder, with no shell in between. Every reply starts
with the project's latest shared conversation (who said what), so each agent
knows what the others did. Every project gets a fixed rule, written in
`config/houses.ts`:

- **Can:** read, edit and write files in its own project folder, search, look at
  `git status`, `diff` and `log`, run `npm test`.
- **Can't:** force push, delete, `curl` or `wget`, fetch or search the web, or
  touch anything outside its folder. For anything bigger, it tells me to open
  the full view.
- **Asks me:** a plain `git push`, anything else the agent wants, and anything Claude Code's own
  safety checks stop, shows in the chat as Allow / Deny. Only my tap answers
  it; nothing is allowed by itself, and no answer in 15 minutes is a no. The
  chat's claude runs in the plain asking mode with the hub's own MCP server as
  its permission prompt tool (`mcp/permission-tool.ts`).
- One message at a time, up to 4000 characters. Closing the box only hides it:
  the reply keeps going, and opening the project again shows how far it got. Stop
  stops it, and a reply is cut off after 25 minutes (10 of work plus a whole approval wait).
- **Parallel** is the one exception, for that run only: it may also start
  subagents and use git worktree, checkout, switch, branch, merge, add, commit,
  rev-parse, `remote -v` and ls-remote, and gets 3 hours. A push still asks me,
  force pushes and branch deletes stay refused, and the strip shows
  "parallel · N working".

The tests run against a fake `claude` command; one real conversation has
been checked by hand.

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

## The desktop village

The first version of the hub: a pixel-art village on the desktop, one house per
project. It still works and reads the same record.

![The village: project houses with neon name signs, the owner at a desk in the middle, and the ledger underneath.](screenshots/widget-preview.png)

It runs in [Übersicht](https://tracesof.net/uebersicht/):

```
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

## Tests and the safety check

```
npm run typecheck
npm test
npm run e2e
npm run check:public
```

`npm run e2e` drives the phone app and the village in a browser against made-up
data; it never touches the real record.

`npm run check:public` looks through every file git tracks for things that must
never be published: keys and tokens, passwords in config, tracked `.env` files,
email addresses, phone numbers and home-folder paths. Names that can't be
listed in a public file are read from `private/banned-names.txt` (never
committed). Anything flagged on purpose goes in the `ALLOWED` list in
`scripts/check-public.ts`, with a reason.

The README's pictures come from the real app with made-up chats:

```
README_PICTURES=docs/screenshots npx playwright test e2e/versions/readme-pictures.spec.ts
```

The village's picture is taken by `e2e/widget-package.spec.ts`.
