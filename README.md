# Agent Hub

I run a crew of ten Claude Code agents. This is where I run them from: an app on my phone where I can see who's working, talk to them, and say yes or no when they need me.

![The hub on a wide screen: a small schoolhouse and a community hall with their lights on, the ten crew members standing in front, and three projects below them as objects on round stands: a clapperboard, a cardboard box and a safe.](docs/screenshots/home.png)

| The Hall | A yes or no | The Classroom |
|---|---|---|
| ![The Hall on a phone: the crew's group chat about a booking page.](docs/screenshots/phone-hall.png) | ![A project's room on a phone: Hexx asks to push the booking page to GitHub, with Deny and Allow.](docs/screenshots/phone-approve.png) | ![The Classroom on a phone: three crew members, what each is learning and how far along they are.](docs/screenshots/phone-classroom.png) |
| The whole crew in one chat | Nothing gets pushed without my tap | What each one is learning |

The app is real. The chats and scores in these pictures are made up, so nothing private shows.

## What it does

- **Talk to anyone.** One agent, one project's crew, or all ten in the Hall. I can show them a picture or a video in the Hall or one on one.
- **Tap a project.** See what's being built, what's next, what just got finished and what's waiting on me.
- **Approve from anywhere.** My phone buzzes when an agent needs something. I tap Allow or Deny. No answer is a no.
- **Teach them.** Agents study, get tested, and keep the lessons that help. A thumbs up or a "That's off" on anything they say goes into their training.
- **Check the posts.** Social posts for my business wait here with their picture and words. They go out only if I OK them.
- **Fix it from inside.** If something in the app bugs me, I type a line about it. The fix gets built on a copy, I look at it, then it goes live.

## The crew

| | |
|---|---|
| **Hexx** builds | **Maya** researches |
| **C** tests and tries to break it | **Mars** writes the posts |
| **Mello** reviews | **Neo** teaches me how it works |
| **Jig** pokes holes in the plan | **Benjamin** watches the money |
| **Sora** designs | **Big Bro** runs my inbox and my day |

## Limits

- An agent only works inside the project it's on.
- Every `git push` needs my tap. Force push and delete are blocked.
- The hub never decides anything by itself. It carries my answer to the project, and the project can still refuse.
- Its record can be added to, never edited.
- It runs on my Mac and answers only my own devices, behind Face ID.

All rules: [RULES.md](RULES.md)

## Run it

Needs macOS, Node 24 and [Claude Code](https://claude.com/claude-code).

```bash
npm install
npm run hub:phone-demo
```

That's a safe demo: made-up projects and a pretend Claude, in a folder that gets thrown away. To run the real one and put it on your phone: [docs/SETUP.md](docs/SETUP.md)

## Built with

TypeScript, Three.js, SQLite, MCP and Claude Code. A small model on the Mac searches the crew's shared notes. About 2,900 tests.

It started as a pixel-art village on my desktop, and [that still works](docs/SETUP.md#the-desktop-village).

[How it fits together](ARCHITECTURE.md) · [Plan](PLAN.md) · [Decisions](DECISIONS.md)
