# Local MCP server

Board includes a local MCP server that agents use over standard input and output. It opens no network port. Standard output carries only MCP messages; diagnostics go to standard error.

## Register a client

Register Board only in the clients you choose. Other entries and settings in their configuration files are left as they are.

```sh
faber-board mcp register --client claude-code --access write --preview
faber-board mcp register --client claude-code --access write
```

You can also register during setup: `faber-board init --mcp-client codex`. Repeat `--client` or `--mcp-client` for more than one client. `--preview` shows the change without writing.

| Client | `--client` | Configuration file |
| --- | --- | --- |
| Claude Code | `claude-code` | `~/.claude.json` (`mcpServers`) |
| Codex | `codex` | `~/.codex/config.toml` or `$CODEX_HOME/config.toml` (`[mcp_servers.faber-board]`) |
| Antigravity | `antigravity` | `~/.gemini/config/mcp_config.json` (`mcpServers`) |

The entry runs your current Node.js executable and Board CLI by absolute path, so it works in clients that start without your shell's `PATH`. It contains no credentials. If you switch Node.js versions or reinstall Board somewhere else, run the register command again; it replaces only Board's own entry. If a configuration file cannot be parsed, Board leaves it unchanged and stops.

Restart the client after registering.

## Profile and access

The server uses one board profile, chosen when it starts:

```sh
faber-board mcp --profile <name> --access <read|write>
```

Access defaults to read-only unless the profile or `--access` grants write access. Tool arguments and card content can never change the board, identity or access. Unknown tool arguments are rejected. Restart the MCP session after changing its selected profile, board binding or access.

## Tools

| Tool | Purpose |
| --- | --- |
| `board_list` | List cards by project, stage (or `unmapped`), active state, parent epic, assignee, priority, label or update time; continue a cut-off list with `offset` |
| `board_show` | Show a card with dependencies, comments, links, epic plan and latest checkpoint |
| `board_add` | Create a task or epic |
| `board_edit` | Edit card fields, with an optional stale-edit check |
| `board_move` | Move a card between stages; `in_progress` starts work under your identity |
| `board_comment` | Add a comment, or save a structured checkpoint with `checkpoint` |
| `board_link` | Attach a pull request, spec, issue, commit, doc or evidence link |
| `board_needs` | Add or remove a same-project dependency |

`board_list` returns 50 cards by default and 200 at most, with `total`, `offset` and `nextOffset`. Pass `nextOffset` as `offset` to read on; it is null when nothing is left. A card's `priority` is null when the board has none for it.

Each tool runs the same operation as its CLI command, with the same access checks, audit entries and error codes. Results are the same JSON as the CLI's `--json` output. Setup, credentials, transfers, service management, provider switching and deletion are not available over MCP.

## Client compatibility

Tested with Board `0.1.0-alpha.0` on macOS (Apple silicon), Node.js 24:

| Client | Version | Registration read by the client | Tool call from the client |
| --- | --- | --- | --- |
| Claude Code | 2.1 | Yes (`claude mcp list`) | Yes (`board_show`) |
| Codex CLI | 0.177 | Yes (`codex mcp list`) | Yes (`board_show`) |
| Antigravity CLI | 1.6 | Yes (`agy mcp list`) | Yes (`board_show`) |

Linux and Windows clients have not been tested yet.
