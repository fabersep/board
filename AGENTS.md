# AGENTS.md

Entry file for AI coding agents working on `@fabersep/board` (`fabersep/board`, public GitHub repository).

## Project

FaberSEP Board is a standalone personal task board for developers and their chosen agents. The v0.1 specification covers a CLI and local stdio MCP, built-in SQLite, an existing Vikunja connection and automatic local Vikunja setup via a verified native executable or Docker Compose. Scout and Loop are separate projects. Status: Board v0.1 is implemented as a release candidate; release readiness awaits the project owner's review ([report](docs/release/v0.1-readiness.md)).

## Map

- **Product:** [docs/master-prd.md](docs/master-prd.md)
- **Specs:** [docs/features/README.md](docs/features/README.md)
- **Provider selection:** [Current assessment](docs/research/2026-12-19-provider-selection.md). Earlier research describes a superseded combined scope.

## Gates

- Specs first: nothing is built before the project owner approves the Master PRD and feature PRD/acceptance criteria by name.
- Open-source hygiene: CI runs `npm run check:privacy` over tracked files **and** git history (authors, committers and commit messages) with built-in patterns for personal emails, home paths, private keys and tokens. A private term list is optional (`--denylist-file` or `PRIVACY_DENYLIST`) and is never stored in the repository. Commits use the GitHub noreply identity; personal emails must never appear.
- The repository is public. Push your own branch and open a pull request when the work is ready. Merging, publishing, tagging and making the repository public need the project owner's explicit word.

## Working here

- Pull request titles follow Conventional Commits. release-please owns the version and `CHANGELOG.md`; never edit them by hand (see [CONTRIBUTING.md](CONTRIBUTING.md#releases)).
- Keep all repository files, commit messages, and code comments in English.
- Follow FaberSEP documentation rules (`fabersep/spec` `rules/documentation-rules.md`): no internal code identifiers (class/variable/private function names) in PRDs or BDDs — public CLI commands, HTTP endpoints, and MCP tool names are permitted as user-facing touchpoints; atomic `AC-XX` scenarios; zero unresolved placeholders.
