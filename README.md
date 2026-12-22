<h1><img src="docs/assets/logo.svg" alt="" width="28" height="28" align="absmiddle"> FaberSEP Board</h1>

[![CI](https://github.com/fabersep/board/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/fabersep/board/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

**A personal task board for you and your AI agents.** Follow all your projects in one place, hand a task to an agent by its key, and pick it up later in any session. Your cards stay in a local SQLite file or in your own Vikunja.

Pre-1.0 and used daily. Feedback is welcome.

<p align="center">
  <img src="docs/assets/board-hero.svg" alt="A Claude Code session saves a checkpoint on card DEMO-1 and ends. The card holds what is done, checked and remaining. A new Codex session continues from the card key alone." width="920">
</p>

---

## Why it exists

You have several projects, dozens of tasks and many agent sessions. Which ones are finished? Where did you stop on Friday? What did that agent already test?

The answers sit in old chats, so you search for them and explain the work again to each new session.

With Board, the task keeps its own state. An agent reads the card, does the work and leaves a checkpoint: what is done, what was checked, what remains and where the code is. The next session needs only the key. You see everything in one list.

## How it differs

| | Chat history or a notes file | An agent's own to-do list | FaberSEP Board |
| :--- | :--- | :--- | :--- |
| **Covers** | One chat or one repository | Usually one session | All your projects |
| **Who can use it** | Whoever finds the right chat or file | The tool that made it | You, Claude Code, Codex and Antigravity |
| **Continue in a new session** | Search, then explain again | Depends on the tool | Give the card key |
| **What the next session gets** | Whatever was written down | Open items | Goal, checks, remaining work, next step, code location |
| **Where it lives** | In each tool or repository | In that tool | A local SQLite file or your own Vikunja |

**You may not need it** if you work on one small project in one session at a time, or if your team already runs its work in GitHub Issues, Linear or Jira and your agents can reach it. Board is personal: it has no team administration, and it does not start agents for you.

## What was verified

| Checked | Result |
| :--- | :--- |
| Handoff by key | A new MCP session given only the card key read the checkpoint, checked the reported commit, added a link and closed the card, on both SQLite and Vikunja |
| Agents | Claude Code, Codex CLI and Antigravity CLI each read a real card on macOS |
| Same behavior | One shared test suite passes on SQLite and Vikunja |

The handoff run used a scripted client, not a model. It does not measure how many tokens or how much time Board saves. Details: [daily-use run](docs/release/v0.1-daily-use.md) and [readiness report](docs/release/v0.1-readiness.md).

## Get started

You need Node.js 24 or newer. macOS on Apple silicon and Linux are tested. Windows is experimental and works with SQLite only. See [supported platforms](docs/guide.md#supported-platforms).

**1. Install.** Board is not on npm yet, so install it from a clone:

```sh
git clone https://github.com/fabersep/board.git
cd board
npm ci
npm pack
npm install -g ./fabersep-board-*.tgz
```

**2. Set up.** Choose Local SQLite to start without a server, choose **write** access, and tick the AI tools you use:

```sh
faber-board init
```

**3. Add a card.** Board prints its key:

```sh
faber-board add "Fix the login redirect" --description "Return to the page the user came from."
```

**4. Give it to an agent.** Restart your AI tool and write, with your own key:

> Work on DEMO-1. Leave a checkpoint on the card when you stop.

Later, in any new session: *"Continue DEMO-1."*

**What setup changes:** Board's own private folders, and one `faber-board` entry in each AI tool you ticked. You see the plan before anything is written. To take it back, follow [Undo and uninstall](docs/guide.md#undo-and-uninstall).

Want a visual board? Connect [your Vikunja](docs/guide.md#connect-an-existing-vikunja). On a Mac with Apple silicon, Board can also install one for you.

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

## Learn more

- **[How it works](docs/how-it-works.md):** one card from start to finish, and what is sent where.
- **[User guide](docs/guide.md):** every command, Vikunja, files, updating, removing and troubleshooting.
- **[Trust, privacy and cost](docs/trust-privacy-cost.md):** who can see your cards and what an agent may do.
- **[MCP server](docs/mcp.md)**, **[Backups](docs/backups.md)**, **[Product scope](docs/master-prd.md)**, **[Contributing](CONTRIBUTING.md)**, **[Security](SECURITY.md)**.

Free and open source, runs on your computer, no account and no telemetry. Part of [FaberSEP](https://github.com/fabersep).

## License

[Apache-2.0](LICENSE)
