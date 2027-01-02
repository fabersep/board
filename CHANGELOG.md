# Changelog

## [0.2.2](https://github.com/fabersep/board/compare/v0.2.1...v0.2.2) (2027-01-02)


### Bug Fixes

* make the profile's access a ceiling and check project keys ([#55](https://github.com/fabersep/board/issues/55)) ([35ed553](https://github.com/fabersep/board/commit/35ed553198b73d6332951b4e46f89ad4830eee44))

## [0.2.1](https://github.com/fabersep/board/compare/v0.2.0...v0.2.1) (2026-12-25)


### Bug Fixes

* explain an old Node.js version before loading anything ([#53](https://github.com/fabersep/board/issues/53)) ([baaa149](https://github.com/fabersep/board/commit/baaa14998defa1283df31d3d976e15bdc05dddc4))

## [0.2.0](https://github.com/fabersep/board/compare/v0.1.0...v0.2.0) (2026-12-25)


### Features

* add GitHub Issues as a board provider ([#49](https://github.com/fabersep/board/issues/49)) ([96818eb](https://github.com/fabersep/board/commit/96818eba67224a2b68350fb9502605c15253d892))
* let any card be the parent of other cards ([#50](https://github.com/fabersep/board/issues/50)) ([576b8c4](https://github.com/fabersep/board/commit/576b8c4854d72c5e4ca2dc07a9bb3faf7810c25a))

## 0.1.0 (2026-12-23)

First public release.

- Cards and epics with stages, priorities, labels, dates, dependencies, comments, links and checkpoints that a new session can continue from.
- Board providers: Local SQLite, and Vikunja, either your own or installed by Board on a Mac with Apple silicon.
- The `faber-board` command: guided setup, everyday card commands, `doctor`, and `--json` output.
- A local MCP server with read-only or write access, and setup for Claude Code, Codex and Antigravity.
- Workflow pins: short rules that setup can install. They tell an agent when to move a card and what to save on it.
- Board refuses to start or close a card while a dependency is open.

Windows is experimental and works with Local SQLite only. See the [supported platforms](docs/guide.md#supported-platforms).
