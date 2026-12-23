# Changelog

## 0.1.0 (2026-12-23)

First public release.

- Cards and epics with stages, priorities, labels, dates, dependencies, comments, links and checkpoints that a new session can continue from.
- Board providers: Local SQLite, and Vikunja, either your own or installed by Board on a Mac with Apple silicon.
- The `faber-board` command: guided setup, everyday card commands, `doctor`, and `--json` output.
- A local MCP server with read-only or write access, and setup for Claude Code, Codex and Antigravity.
- Workflow pins: short rules that setup can install. They tell an agent when to move a card and what to save on it.
- Board refuses to start or close a card while a dependency is open.

Windows is experimental and works with Local SQLite only. See the [supported platforms](docs/guide.md#supported-platforms).
