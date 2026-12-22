# Security policy

## Reporting a vulnerability

Please report security problems privately through [GitHub private vulnerability reporting](https://github.com/fabersep/board/security/advisories/new) (the **Report a vulnerability** button on the repository's Security tab). Do not open a public issue for them.

Include the version (`faber-board --version`), your provider (SQLite or Vikunja), AI tool and operating system, and the smallest steps that show the problem. Use made-up cards: leave out tokens, private card text, server addresses, file paths and account names.

## Supported versions

Fixes go into the latest release.

## What is in scope

The `faber-board` CLI, its local MCP server, the local Vikunja installers and the documents in this repository. Problems in Vikunja, Docker, the AI tools or their model providers belong with those projects. What Board stores and sends is described in [Trust, privacy and cost](docs/trust-privacy-cost.md).
