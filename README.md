<h1><img src="docs/assets/logo.svg" alt="" width="28" height="28" align="absmiddle"> FaberSEP Board</h1>

[![npm](https://img.shields.io/npm/v/@fabersep/board.svg)](https://www.npmjs.com/package/@fabersep/board)
[![CI](https://github.com/fabersep/board/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/fabersep/board/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

**Give your agent a card number. Any session picks up where the last one stopped.**

FaberSEP Board is a personal task board for you and your AI agents, with all your projects in one place. Your cards stay with the board provider you choose, starting with a local file.

*Pre-1.0. We run our own projects on it every day; feedback is welcome.*

<p align="center">
  <img src="docs/assets/board-hero.svg" alt="You talk a feature through and say: write the details to a card. In a new session you say: do DEMO-1, then: open the PR and update the card. The card collects its status and comments." width="920">
</p>

---

## Why it exists

You have several projects, dozens of tasks and many agent sessions. Which ones are finished? Where did you stop on Friday? What did that agent already test?

The answers sit in old chats, so you explain the work again to each new session. With Board, the task keeps its own state:

1. You talk a feature through, then say: *"Write the details to a card."*
2. In a new session: *"Do DEMO-1."* The agent reads the card and starts.
3. *"Open the PR and update the card."* The card keeps what was done, what was checked and what remains.

**Bigger plans** become one main card with a card for each task. The main card shows how far you are.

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

**You may not need it** if you work on one small project in one session at a time, or if your team's tracker already works well for you and your agents. Board is personal: it has no team administration, and it does not start agents for you. It can keep your cards in [GitHub Issues](#board-providers), but only in a private repository.

## Does it work?

We gave 100 tasks to a chain of nine new agent sessions, then checked whether the record was still right. Thirteen checks per chain:

| The sessions were told | Board | Markdown files | One JSON file |
| :--- | ---: | ---: | ---: |
| Only where the tasks are and the stage names | **13** | 11 | 11 |
| The full process rules, in every session | 13 | 13 | 13 |

**Board brings the process with it.** Without rules, the file sessions left half-finished work marked as not started and closed finished work without asking. With the same written rules in every session, files did just as well; Board's setup installs [short rules](docs/guide.md#workflow-pins) like these for you.

This was one small model and few runs, and Board does not promise to save tokens. [Method, limits and raw numbers](docs/benchmark.md)

Claude Code, Codex CLI and Antigravity CLI each read a real card on macOS, and one shared test suite passes on every available provider. [v0.1 readiness report](docs/release/v0.1-readiness.md)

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

**5. Continue in any session.** Stopped halfway? Open a new chat, in the same tool or another one, and write *"Continue DEMO-1."* The agent reads what the last session left on the card:

```text
Completed:   The redirect keeps the return address
Checks:
  - passed: npm test
Remaining:   Open the pull request
Next action: Push the branch
```

`faber-board show DEMO-1` shows you the same.

**What setup changes:** Board's own private folders, one `faber-board` entry in each AI tool you ticked, and—if you keep the workflow pins selected—one marked block in the global instruction file of each ticked tool (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`). You see the plan before anything is written. Run `faber-board pins off all` to remove the rules, or follow [Undo and uninstall](docs/guide.md#undo-and-uninstall) to take everything back.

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
| **[GitHub Issues](docs/guide.md#connect-github-issues)** | Cards in the browser, on more than one computer | None: one private repository on github.com |

## Learn more

- **[How it works](docs/how-it-works.md):** one card from start to finish, and what is sent where.
- **[User guide](docs/guide.md):** every command, provider setup, files, updating, removing and troubleshooting.
- **[Benchmark](docs/benchmark.md):** Board against task files over many sessions, and the limits.
- **[Trust, privacy and cost](docs/trust-privacy-cost.md):** who can see your cards and what an agent may do.
- **[MCP server](docs/mcp.md)**, **[Backups](docs/backups.md)**, **[Product scope](docs/master-prd.md)**, **[Contributing](CONTRIBUTING.md)**, **[Security](SECURITY.md)**.

Free and open source, runs on your computer, no FaberSEP account and no telemetry. Part of [FaberSEP](https://github.com/fabersep).

## License

[Apache-2.0](LICENSE)
