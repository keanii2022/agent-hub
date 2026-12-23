# Agent Hub

A desktop app where I chat with my Claude Code agents and approve what they ask for. Each project is a house in a pixel-art village. Also works from my phone.

![The widget's island over the wallpaper: the project houses with their neon name signs, the owner at his desk in the middle, and the ledger underneath.](docs/screenshots/widget-preview.png)

## What it does

- Click a house to chat with the agents on that project.
- When an agent needs approval, a "!" shows over its house. I click Allow or Deny. No answer is a no.
- Shows each project's plan, progress and today's commits.
- A daily letter per project says what's done and what's waiting on me.
- An MCP server lets Claude Code read the board and tick off steps.

![The widget with the boxcutter crew's chat box open: the status strip and plan on top, messages answered by Hexx the builder, Jig the skeptic and Mello the reviewer with Simplify and Elaborate under each, the quick buttons, a text field and a button for the full view. The ledger runs under the village.](docs/screenshots/widget-chat.png)

## Limits

- Agents only work inside their own project folder.
- Every `git push` needs my click. Force push and delete are blocked.
- The hub's record is add-only.

All rules: [RULES.md](RULES.md)

## Run it

Needs macOS, Node 24 and [Übersicht](https://tracesof.net/uebersicht/).

```bash
npm install
npm run widget:install
```

Phone, settings, MCP and tests: [docs/SETUP.md](docs/SETUP.md)

## Built with

TypeScript, canvas, SQLite, MCP, Claude Code.

[Architecture](ARCHITECTURE.md) · [Plan](PLAN.md) · [Decisions](DECISIONS.md)
