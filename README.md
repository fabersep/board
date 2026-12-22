# FaberSEP Board (`@fabersep/board`)

A personal task board for developers and AI agents. Create a card in the terminal, continue from its key in an MCP client, and leave a checkpoint for the next session.

**v0.1 release candidate.** Implemented and awaiting the owner's release review. Not published to npm yet. See the [release readiness report](docs/release/v0.1-readiness.md).

## Support

| Platform | Local SQLite | Existing Vikunja | Automatic Vikunja install |
| --- | --- | --- | --- |
| macOS arm64 | Yes | Yes | Native and Docker Compose |
| macOS x64 | Untested | Untested | Not offered |
| Linux | Yes | Yes | Not offered |
| Windows | Experimental: CLI and local MCP only | Refused | Refused |

On Windows, private storage permissions are not verified and `faber-board doctor` warns. Board offers an automatic install only where a full round trip passed. Details are in the [release readiness report](docs/release/v0.1-readiness.md).

MCP clients tried: Claude Code, Codex CLI and Antigravity CLI, all on macOS. No client has been tried on Linux or Windows.

## Quick start

Requires Node.js 24 or newer. Board is not on npm yet, so `npm install -g @fabersep/board` does not work today. Install from a clone instead:

```sh
git clone https://github.com/fabersep/board.git
cd board
npm ci
npm pack
npm install -g ./fabersep-board-*.tgz
faber-board init
```

Once the package is published, the install becomes `npm install -g @fabersep/board`. Run `faber-board init` from any directory.

Move with the arrow keys and press Enter to choose. The first screen offers Local SQLite and Vikunja. Vikunja then lets you connect an existing server or install one locally. The installer offers the native executable and Docker Compose where each route has been tested. Only the Compose route needs Docker. Board can be used independently of Scout, Loop and other FaberSEP tools.

## Connect an existing Vikunja

1. In Vikunja, open **Settings > API Tokens** and create a token with access to your project and Kanban view. See [token permissions](#token-permissions) for what to tick.
2. Run `faber-board init` in your terminal and choose **Vikunja**, then **Connect an existing server**. Enter the address and paste the token at the hidden prompt. The guide links to the token page of your server. See [addresses and encryption](#addresses-and-encryption) for plain HTTP.
3. Choose the project and Kanban view, then a profile and access level. Read is the default for a new profile.
4. Check the stage-to-bucket mapping. To change a row, pick the stage and then its bucket. Keep the offered project key or enter your own. Reconnecting a profile to the same server, project and view offers its saved mapping and key.
5. Toggle the MCP clients you want to configure with Space, review the plan, and choose **Apply this setup**. Nothing is written before that.

To change a saved connection later, run `faber-board init` and choose **Update** next to it. The saved address, token, project, view, access, mapping and key are kept unless you change them, and you review old and new values before anything is written. A changed address asks for a token. A reconnect removes the replaced token file when no profile uses it.

For an explicit connection in a script or agent terminal, specify the provider and project. The API token comes from the hidden prompt or `FABER_BOARD_VIKUNJA_TOKEN` in a noninteractive environment.

```sh
faber-board init --provider vikunja --url https://vikunja.example.org \
  --project 12 --view 3 --project-key TEAM --map 'in_progress=Doing' \
  --profile vikunja --access read --mcp-client codex
```

Use `--map` once for each override, with a bucket ID or exact title. Use `--access write` when you want Board to write and the token allows it. Omit `--mcp-client` to leave client configuration alone. Run `faber-board init --help` for all options.

### Token permissions

Vikunja groups API token permissions. Tick these entries for the access you want.

| Group | Read | Also for write |
| --- | --- | --- |
| Other | user | users |
| Projects | read all, read one, projectusers, views buckets, views buckets tasks | update, views buckets tasks update |
| Projects views | read all, read one | |
| Projects views tasks | read all | |
| Tasks | read, read all, read one | create, update, position |
| Tasks assignees | read all | create, delete |
| Tasks comments | read all, read one | create |
| Tasks labels | read all | create, delete |
| Tasks relations | | create, delete |
| Labels | read all, read one | create |

### Addresses and encryption

- HTTPS works for every server with a valid certificate.
- Plain HTTP works on this computer and on private network addresses: `10.x`, `172.16.x` to `172.31.x`, `192.168.x`, link-local addresses, their IPv6 counterparts and names ending in `.local`. On a private network, setup reminds you that the token travels unencrypted.
- Any other plain HTTP address counts as remote, including names that resolve to a private address. The guide warns and asks first. Scripts need `--allow-insecure-http`. Board saves your consent for that exact address only.
- Without `http://` or `https://`, Board uses HTTP for local and private addresses and HTTPS for the rest.

## Everyday use

`faber-board list` shows 50 cards (`--limit`, up to 200). When more match, it names the `--offset` that continues the list. `--stage unmapped` lists the cards in columns that have no stage, and `faber-board doctor` names those columns. A card without a priority shows `p-`. Run `faber-board <command> --help` for the options of a command.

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
