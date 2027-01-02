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

Access defaults to read-only. The saved profile access is a ceiling: a profile saved as read can never write, whatever `--access`, `FABER_BOARD_ACCESS` or a registered client entry says. A write profile can still be narrowed with `--access read`. Tool arguments and card content can never change the board, identity or access. Unknown tool arguments are rejected. Restart the MCP session after changing its selected profile, board binding or access.

## Tools

| Tool | Purpose |
| --- | --- |
| `board_list` | List cards by project, stage (or `unmapped`), active state, parent, assignee, priority, label or update time; continue a cut-off list with `offset` |
| `board_show` | Show a card with dependencies, comments, links, the plan of its parent, the progress of its children and latest checkpoint |
| `board_add` | Create a task or epic. Any card of the same project can be its parent |
| `board_edit` | Edit card fields, with an optional stale-edit check |
| `board_move` | Move a card between stages; `in_progress` starts work under your identity. Refused for `in_progress` and `done` while a dependency is open |
| `board_comment` | Add a comment, or save a structured checkpoint with `checkpoint` |
| `board_link` | Attach a pull request, spec, issue, commit, doc or evidence link |
| `board_needs` | Add or remove a same-project dependency |

`board_list` returns 50 cards by default and 200 at most, with `total`, `offset` and `nextOffset`. Pass `nextOffset` as `offset` to read on; it is null when nothing is left. A card's `priority` is null when the board has none for it.

A list row is for choosing a card. It has `key`, `title`, `type`, `stage`, `priority` and `updatedAt`. It also has `assignee`, `labels`, `parentKey`, `dependencies`, `startDate`, `dueDate` and `providerWarnings` when the card has them, and `nativeColumn` when `stage` is null. Use `board_show` for the description and the rest, and to get the `version` for a stale-edit check.

Each tool runs the same operation as its CLI command, with the same access checks, audit entries and error codes. Results hold the same JSON values as the CLI's `--json` output, on one line. Setup, credentials, transfers, service management, provider switching and deletion are not available over MCP.

## Agent signature

Several agents can share one board account, so each text says who wrote it, for example `Antigravity · Opus 5.6`.

`board_add` and `board_comment` require `agentModel`: the model the agent runs on now. It is not `model`, which is the model planned for a task. Without it Board refuses before writing. Board takes the app from the name the client gives when it connects:

| Client gives | Shown as |
| --- | --- |
| `claude-code` | Claude Code |
| `codex-mcp-client` | Codex |
| `antigravity-client` | Antigravity |
| another name | that name |

In the CLI, `add` and `comment` take `--agent <text>`, or the `FABER_BOARD_AGENT` environment variable, as the whole signature. Without either the text is unsigned.

Reads return `signature` on comments and checkpoints, apart from the text, and `creatorSignature` on cards. On Vikunja, a comment starts with the signature on the page and a signed card keeps its creator in the `faber-board` block. A signature is one line of at most 80 characters. It is not verified and gives no access or ownership.

Every client of one Vikunja board needs this Board version: an earlier one does not recognize a signed checkpoint and shows it as an ordinary comment, and it drops the creator of a signed card when it changes the card's description or other details kept in the `faber-board` block.

## Client compatibility

Tested with a Board build shortly before 0.1.0 on macOS (Apple silicon), Node.js 24:

| Client | Version | Registration read by the client | Tool call from the client |
| --- | --- | --- | --- |
| Claude Code | 2.1 | Yes (`claude mcp list`) | Yes (`board_show`) |
| Codex CLI | 0.177 | Yes (`codex mcp list`) | Yes (`board_show`) |
| Antigravity CLI | 1.6 | Yes (`agy mcp list`) | Yes (`board_show`) |

The connection names in [Agent signature](#agent-signature) were read on macOS from Claude Code 2.1, Codex CLI 0.177 and Antigravity CLI 1.6. The Claude desktop app and the Antigravity editor have not been checked.

Linux and Windows clients have not been tested yet.
