# FaberSEP Board (`@fabersep/board`)

A personal task board for developers and AI agents. Create a card in the terminal, continue from its key in an MCP client, and leave a checkpoint for the next session.

**v0.1 release candidate.** Implemented and awaiting the owner's release review. Not published to npm yet. See the [release readiness report](docs/release/v0.1-readiness.md).

## Quick start

Install once with Node.js 24 or newer. Run setup from any directory.

```sh
npm install -g @fabersep/board
faber-board init
```

Choose embedded SQLite, connect an existing Vikunja server, or start Vikunja locally. The installer offers the native executable and Docker Compose where each route has been tested. Only the Compose route needs Docker. Board can be used independently of Scout, Loop and other FaberSEP tools.

## Connect an existing Vikunja

1. In Vikunja, open **Settings > API Tokens** and create a token with access to your project and Kanban view. Give the token write permissions only if Board should make changes.
2. Run `faber-board init` in your terminal and choose **Connect existing Vikunja**. Enter the server URL and paste the token at the hidden prompt. Use HTTPS for remote servers.
3. Choose the project and Kanban view by ID, then a profile and access level. Read is the default for a new profile.
4. Check the stage-to-bucket mapping and override any row you want to change. Keep the offered project key or enter your own. Reconnecting a profile to the same server, project and view offers its saved mapping and key.
5. Select any MCP clients you want to configure, review the plan, and confirm.

For an explicit connection in a script or agent terminal, specify the provider and project. The API token comes from the hidden prompt or `FABER_BOARD_VIKUNJA_TOKEN` in a noninteractive environment.

```sh
faber-board init --provider vikunja --url https://vikunja.example.org \
  --project 12 --view 3 --project-key TEAM --map 'in_progress=Doing' \
  --profile vikunja --access read --mcp-client codex
```

Use `--map` once for each override, with a bucket ID or exact title. Use `--access write` when you want Board to write and the token allows it. Omit `--mcp-client` to leave client configuration alone. Run `faber-board init --help` for all options.

## Documentation

- [Product and scope](docs/master-prd.md)
- [Feature index](docs/features/README.md)
- [Setup and task behavior](docs/features/01-core-board-and-mcp/prd.md)
- [Acceptance criteria](docs/features/01-core-board-and-mcp/acceptance_criteria.md)
- [Local Vikunja without Docker: install, status, stop and resume](docs/local-vikunja.md)
- [Local Vikunja with Docker Compose: install, status, stop and resume](docs/local-vikunja-compose.md)
- [Local MCP server and client registration](docs/mcp.md)
- [Backup and recovery guidance](docs/backups.md)
- [Provider comparison and selection criteria](docs/research/2026-12-19-provider-selection.md)
