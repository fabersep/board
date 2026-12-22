<h1><img src="docs/assets/logo.svg" alt="" width="28" height="28" align="absmiddle"> FaberSEP Board</h1>

[![CI](https://github.com/fabersep/board/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/fabersep/board/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

**A personal task board for you and your AI agents.** Follow all your projects in one place, hand a task to an agent by its key, and pick it up later in any session. Your cards stay with the board provider you choose, starting with a local file.

Pre-1.0 and used daily. Feedback is welcome.

<p align="center">
  <img src="docs/assets/board-hero.svg" alt="You talk a feature through and say: write the details to a card. In a new session you say: do DEMO-1, then: open the PR and update the card. The card collects its status and comments." width="920">
</p>

---

## Why it exists

You have several projects, dozens of tasks and many agent sessions. Which ones are finished? Where did you stop on Friday? What did that agent already test?

The answers sit in old chats, so you search for them and explain the work again to each new session.

With Board, the task keeps its own state, and a few sentences run the whole loop:

1. You talk a feature through, then say: *"Write the details to a card."*
2. In a new session: *"Do DEMO-1."* The agent reads the card and starts.
3. *"Open the PR and update the card."* The card keeps what was done, what was checked and what remains.

Any session or tool can continue from there. You see everything in one list.

**Bigger plans** become one main card with a card for each task. Do them one by one, and the main card shows how far you are.

<p align="center">
  <img src="docs/assets/plan-cards.svg" alt="You say: write this plan to cards. A main card, New login, has three task cards under it: one done, one in progress, one ready. The main card shows 1 of 3." width="920">
</p>

## How it differs

| | Chat history or a notes file | An agent's own to-do list | FaberSEP Board |
| :--- | :--- | :--- | :--- |
| **Covers** | One chat or one repository | Usually one session | All your projects |
| **Who can use it** | Whoever finds the right chat or file | The tool that made it | You, Claude Code, Codex and Antigravity |
| **Continue in a new session** | Search, then explain again | Depends on the tool | Give the card key |
| **What the next session gets** | Whatever was written down | Open items | Goal, checks, remaining work, next step, code location |
| **Where it lives** | In each tool or repository | In that tool | With the [provider](#board-providers) you choose |

**You may not need it** if you work on one small project in one session at a time, or if your team already runs its work in GitHub Issues, Linear or Jira and your agents can reach it. Board is personal: it has no team administration, and it does not start agents for you.

## Does it work?

We stopped three small tasks halfway and let fresh sessions finish them, 9 sessions per row:

| The new session got | Words from you | Requirements met |
| :--- | ---: | ---: |
| **Only the card key** | **2** | **42 of 42** |
| A complete hand-written note | 130 | 42 of 42 |
| One vague sentence | 8 | 11 of 42 |

**It saves your words, not tokens.** Reading and updating the card took about three more turns, 1.9 times the total tokens and a third more cost than the note. The tasks were tiny and ran on one small model. [Method, limits and raw numbers](docs/benchmark.md)

Claude Code, Codex CLI and Antigravity CLI each read a real card on macOS, and one shared test suite passes on every available provider. [Readiness report](docs/release/v0.1-readiness.md)

## Get started

You need Node.js 24 or newer. macOS on Apple silicon and Linux are tested. Windows is experimental and works with the local provider only. See [supported platforms](docs/guide.md#supported-platforms).

**1. Install.**

```sh
npm install -g @fabersep/board
```

**2. Set up.** Pick a board provider (the local one needs no server), choose **write** access, and tick the AI tools you use:

```sh
faber-board init
```

**3. Add a card.** Board prints its key:

```sh
faber-board add "Fix the login redirect" --description "Return to the page the user came from."
```

**4. Give it to an agent.** Restart your AI tool and write, with your own key:

> Do DEMO-1. Then open the PR and update the card.

Stopped halfway? In any new session: *"Continue DEMO-1."*

**What setup changes:** Board's own private folders, and one `faber-board` entry in each AI tool you ticked. You see the plan before anything is written. To take it back, follow [Undo and uninstall](docs/guide.md#undo-and-uninstall).

## Everyday commands

| You want to | Run |
| :--- | :--- |
| See what is active | `faber-board list --active` |
| Read a card and its latest checkpoint | `faber-board show <key>` |
| Move a card | `faber-board move <key> in_review` |
| Attach a pull request | `faber-board link <key> <url> --kind pr` |
| Check that everything is connected | `faber-board doctor` |

Your agents have the same operations as MCP tools. Nothing in Board deletes a card.

---

## Board providers

A provider is where your cards live. Commands and agent tools stay the same.

| Provider | Good for | Server |
| :--- | :--- | :--- |
| **Local SQLite** | Starting now, on one computer | None |
| **[Vikunja](docs/guide.md#connect-an-existing-vikunja)** | A visual board, on more than one computer | Yours, or [installed by Board](docs/local-vikunja.md) on a Mac with Apple silicon |

More providers are planned.

## Learn more

- **[How it works](docs/how-it-works.md):** one card from start to finish, and what is sent where.
- **[User guide](docs/guide.md):** every command, provider setup, files, updating, removing and troubleshooting.
- **[Benchmark](docs/benchmark.md):** how the handoff was tested, what it costs and the limits.
- **[Trust, privacy and cost](docs/trust-privacy-cost.md):** who can see your cards and what an agent may do.
- **[MCP server](docs/mcp.md)**, **[Backups](docs/backups.md)**, **[Product scope](docs/master-prd.md)**, **[Contributing](CONTRIBUTING.md)**, **[Security](SECURITY.md)**.

Free and open source, runs on your computer, no account and no telemetry. Part of [FaberSEP](https://github.com/fabersep).

## License

[Apache-2.0](LICENSE)
