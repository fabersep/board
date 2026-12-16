# AGENTS.md

Entry file for AI coding agents working on `@fabersep/board` (`fabersep/board`, local draft, not published yet).

## Project

FaberSEP Board is a standalone, provider-agnostic task board contract, CLI (`faber-board`), MCP server (`stdio` in `v0.1`; Streamable HTTP in `v0.2`), and built-in **Executive Assistant ("Scout")** for a single manager directing AI coding agents and autonomous runners. It connects any supported backend (Local SQLite, GitHub Issues/Projects, Vikunja, Trello, Jira, Linear) through one consistent, role-scoped, non-destructive interface with tiered board rule profiles (Level 0/1/2) and a two-way assistant engine. Status: draft specs, no code.

## Map

- **Product:** [docs/master-prd.md](docs/master-prd.md)
- **Specs:** [docs/features/README.md](docs/features/README.md)
- **Research & Architecture Analysis:** [docs/research/](docs/research/) (including [2026-12-13-scout-assistant-plan.md](docs/research/2026-12-13-scout-assistant-plan.md))

## Gates

- Specs first: nothing is built before the project owner approves the Master PRD and feature PRD/acceptance criteria by name.
- Open-source hygiene: CI must include a denylist check scanning tracked files **and** git history (`git log` authors and commit messages) to ensure zero personal data, personal emails, private repo names, internal server names, or private card references appear before publishing.
- No remote yet: do not push until explicitly instructed.

## Working here

- Keep all repository files, commit messages, and code comments in English.
- Follow FaberSEP documentation rules (`fabersep/spec` `rules/documentation-rules.md`): no internal code identifiers (class/variable/private function names) in PRDs or BDDs — public CLI commands, HTTP endpoints, and MCP tool names are permitted as user-facing touchpoints; atomic `AC-XX` scenarios; zero unresolved placeholders.
