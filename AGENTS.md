# AGENTS.md

Entry file for AI coding agents working on `@fabersep/board` (`fabersep/board`, private GitHub repository, not published to npm yet).

## Project

FaberSEP Board is a standalone, open-source **personal AI-agent task board** contract, CLI (`faber-board`), MCP server (`stdio` in `v0.1`; Streamable HTTP in `v0.2b`), and built-in **Executive Assistant ("Scout")** for a single manager directing AI coding agents and autonomous runners. It runs locally or on the user's own server—starting with built-in **Local SQLite** (behind a pluggable storage interface for future SQL/NoSQL drivers) and self-hosted **Vikunja**, followed by MIT-licensed alternatives (**Kanboard**, **WeKan**)—through one consistent, role-scoped, non-destructive interface. Optional **External Sync Bridges** (Jira, GitHub Issues, Linear, Trello) are planned as a final phase so agents work freely on the personal board without touching shared company trackers. Status: draft specs, no code.

## Map

- **Product:** [docs/master-prd.md](docs/master-prd.md)
- **Specs:** [docs/features/README.md](docs/features/README.md)
- **Research & Architecture Analysis:** [docs/research/](docs/research/) (including [2026-12-13-scout-assistant-plan.md](docs/research/2026-12-13-scout-assistant-plan.md))

## Gates

- Specs first: nothing is built before the project owner approves the Master PRD and feature PRD/acceptance criteria by name.
- Open-source hygiene: CI must include a denylist check scanning tracked files **and** git history (`git log` authors and commit messages) to ensure zero personal data, personal emails, private repo names, internal server names, or private card references appear before publishing.
- Private remote only: do not push, open pull requests, or make the repository public unless the project owner explicitly asks.

## Working here

- Keep all repository files, commit messages, and code comments in English.
- Follow FaberSEP documentation rules (`fabersep/spec` `rules/documentation-rules.md`): no internal code identifiers (class/variable/private function names) in PRDs or BDDs — public CLI commands, HTTP endpoints, and MCP tool names are permitted as user-facing touchpoints; atomic `AC-XX` scenarios; zero unresolved placeholders.
