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

- [Product and scope](docs/master-prd.md)
- [Feature index](docs/features/README.md)
- [Setup and task behavior](docs/features/01-core-board-and-mcp/prd.md)
- [Acceptance criteria](docs/features/01-core-board-and-mcp/acceptance_criteria.md)
- [Local Vikunja without Docker: install, status, stop and resume](docs/local-vikunja.md)
- [Local Vikunja with Docker Compose: install, status, stop and resume](docs/local-vikunja-compose.md)
- [Local MCP server and client registration](docs/mcp.md)
- [Backup and recovery guidance](docs/backups.md)
- [Provider comparison and selection criteria](docs/research/2026-12-19-provider-selection.md)
