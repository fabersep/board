# User guide

Every command, setup choice and file. For the short version, start with the [README](../README.md).

- [Supported platforms](#supported-platforms)
- [Set up](#set-up)
- [Connect an existing Vikunja](#connect-an-existing-vikunja)
- [Connect your agents](#connect-your-agents)
- [Workflow pins](#workflow-pins)
- [Work with cards](#work-with-cards)
- [Hand work over](#hand-work-over)
- [Where files live](#where-files-live)
- [Update](#update)
- [Undo and uninstall](#undo-and-uninstall)
- [Troubleshooting](#troubleshooting)

## Supported platforms

Board needs Node.js 24 or newer.

| Platform | Local SQLite | Existing Vikunja | Automatic Vikunja install |
| --- | --- | --- | --- |
| macOS arm64 | Yes | Yes | Native and Docker Compose |
| macOS x64 | Untested | Untested | Not offered |
| Linux | Yes | Yes | Not offered |
| Windows | Experimental: CLI and local MCP only | Refused | Refused |

On Windows, private storage permissions are not verified and `faber-board doctor` warns. Board offers an automatic install only where a full round trip passed. The evidence is in the [release readiness report](release/v0.1-readiness.md).

MCP clients tried: Claude Code, Codex CLI and Antigravity CLI, all on macOS. No client has been tried on Linux or Windows.

## Set up

Install with `npm install -g @fabersep/board`, then run `faber-board init` from any directory. Move with the arrow keys and press Enter to choose. The first screen offers Local SQLite and Vikunja.

| Choice | Good for | Details |
| --- | --- | --- |
| Local SQLite | Starting now, without a server | One private database file |
| Vikunja, existing server | A visual board you already run | [Connect an existing Vikunja](#connect-an-existing-vikunja) |
| Vikunja, installed locally | A visual board on this computer | [Native](local-vikunja.md) or [Docker Compose](local-vikunja-compose.md) |

You review the full plan before anything is written. A new profile can only read unless you choose write access.

In a script or an agent terminal, name the provider:

```sh
faber-board init --provider sqlite --project DEMO --access write
```

Add `--preview` to see the plan without applying it. Run `faber-board init --help` for all options.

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

## Connect your agents

Setup can register Board in Claude Code, Codex and Antigravity. To do it later:

```sh
faber-board mcp register --client claude-code --access write --preview
faber-board mcp register --client claude-code --access write
```

Restart the client afterward. See [Local MCP server](mcp.md) for the files it changes, the eight tools and agent signatures.

## Workflow pins

Pins are short rules that tell agents when to move a card. With them, "work on DEMO-1" is enough:

1. The agent reads the card and moves it to `in_progress`.
2. If it stops halfway, it saves a checkpoint. If it needs you, it puts the question on the card and moves it to `waiting_human`.
3. When the work is finished, it runs the checks, saves the result and moves the card to `in_review`.
4. You accept it, or merge the pull request that completes it. Then the agent moves the card to `done`, or to `waiting_release` while a release remains.

Setup offers the pins for each AI tool you connect. With write access, the first six are selected for a new tool.

| Pin | On by default | What the agent does |
| --- | --- | --- |
| `start` | Yes | Reads the card and its checkpoint, then moves it to `in_progress` before the first change |
| `pause` | Yes | Saves a checkpoint when it stops halfway |
| `finish` | Yes | Runs the checks, saves the result and moves the card to `in_review` |
| `waiting` | Yes | Puts a blocking question on the card and moves it to `waiting_human` |
| `close` | Yes | Moves the card to `done` or `waiting_release`, only after you accept or the pull request that completes it is merged. A release alone is not enough |
| `epic` | Yes | Splits work that needs several cards into an epic with tasks |
| `new-work` | No | Creates a card in `backlog` when new work comes up |
| `card-quality` | No | Completes a card that is too thin before starting it |
| `next` | No | Chooses the next card by stage, priority and due date, and says why |
| `stale` | No | Names cards that nobody updated for 14 days |

```sh
faber-board pins                  # every pin with its full text and state
faber-board pins on next          # turn one on in every tool that uses Board
faber-board pins off close        # turn one off
faber-board pins off all          # turn everything off and use your own rules
```

Add `--preview` to see a change first, or `--client codex` to change one tool. In a setup script, use `faber-board init ... --mcp-client codex --pins default`. New sessions of the tool use the change.

**What pins can and cannot do.** Pins guide an agent. They do not force it, and Board does not check that they were followed. Some checks always apply, with or without pins: a card cannot start or become `done` while a card it needs is not done, an active card stays with its owner, and nothing is written with read access.

**Your own rules.** Turn off the pins that do not fit and write your rules in your own instruction file. Board has no other rules for agents.

**Other rules in one repository.** `--repo` writes to the `AGENTS.md` of that repository. Its entries count there, and all other pins stay as they are.

```sh
faber-board pins off close --repo .
faber-board pins --repo .
faber-board pins reset all --repo .
```

Claude Code reads `CLAUDE.md`. If that file does not import `AGENTS.md`, the command prints the line to add.

**Where they are.** Board writes one marked block and leaves the rest of the file alone: `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` (or your `CODEX_HOME`) and `~/.gemini/GEMINI.md`. An update of Board never changes these files. When a text is old, `faber-board doctor` names the command that refreshes it.

**Before you remove Board,** run `faber-board pins off all`. For a repository, run `faber-board pins reset all --repo <path>`.

## Work with cards

| Command | What it does |
| --- | --- |
| `faber-board add "<title>"` | Create a task, or an epic with `--type epic` |
| `faber-board list` | List cards; filter with `--active`, `--stage`, `--project`, `--label` and more |
| `faber-board show <key>` | Show one card with its comments, links and latest checkpoint |
| `faber-board edit <key>` | Change fields; `--version <n>` refuses the edit if the card changed. `--parent <key>` puts the card under any other card of the project, `--clear-parent` takes it out |
| `faber-board move <key> <stage>` | Move a card; `in_progress` also assigns it to you |
| `faber-board comment <key> "<text>"` | Add a comment, or a checkpoint with `--checkpoint` |
| `faber-board link <key> <url> --kind pr` | Attach a pull request, spec, issue, commit, document or evidence |
| `faber-board needs <key> <blocker>` | Make a card wait for another card in the same project |
| `faber-board pins` | List the [workflow pins](#workflow-pins) and turn them on or off |
| `faber-board doctor` | Check the connection, permissions and stage mapping |

Every command has `--help`, and every card command has `--json`.

**Stages:** `ideas`, `backlog`, `ready`, `in_progress`, `in_review`, `waiting_human`, `waiting_release`, `done`, `cancelled`. A card cannot start or become `done` while a card it needs is not done.

**Long lists:** `list` shows 50 cards (`--limit`, up to 200). When more match, it names the `--offset` that continues the list. `--stage unmapped` lists the cards in Vikunja columns that have no stage, and `doctor` names those columns. A card without a priority shows `p-`.

There is no command that deletes a card, comment or project. Use `cancelled`, or delete in Vikunja yourself.

## Hand work over

A checkpoint tells the next session what is done, what was checked, what remains and where the code is. Agents save it with `board_comment`. In the terminal:

```sh
faber-board comment DEMO-1 --checkpoint \
  --done "The redirect keeps the return address" \
  --check "passed:npm test" \
  --remaining "Open the pull request" \
  --next "Push the branch" \
  --code local_edits
```

`--code` says whether another computer can reach the work: `none`, `unknown`, `local_edits`, `local_commit` or `remote`. A local commit also needs `--branch` and `--revision`. Board records what the author reports and does not check it.

## Where files live

On macOS and Linux:

| What | Path |
| --- | --- |
| Profiles and settings | `~/.config/faber-board/config.json` |
| Vikunja tokens | `~/.config/faber-board/credentials/` |
| SQLite board, local Vikunja data | `~/.local/share/faber-board/` |
| Audit log, setup records | `~/.local/state/faber-board/` |

`XDG_CONFIG_HOME`, `XDG_DATA_HOME` and `XDG_STATE_HOME` move them. `FABER_BOARD_HOME` puts everything under one folder. On Windows, settings are in `%APPDATA%\faber-board` and the rest in `%LOCALAPPDATA%\faber-board`. `faber-board doctor` prints the paths in use.

Board does not make backups. See [Keep a recoverable board copy](backups.md).

## Update

Run `npm install -g @fabersep/board@latest`. Your board and settings stay. Restart your MCP clients. If you changed Node.js versions, run `faber-board mcp register` again, because the entry holds the full path of Node.js.

## Undo and uninstall

There is no uninstall command. Steps 2 to 4 were tried on macOS in an empty home folder.

1. Turn the workflow pins off with `faber-board pins off all`, while Board is still registered. For a repository with its own pins, run `faber-board pins reset all --repo <path>`.
2. Remove Board from the clients you registered. Other entries stay.

   | Client | Command |
   | --- | --- |
   | Claude Code | `claude mcp remove faber-board --scope user` |
   | Codex | `codex mcp remove faber-board` |
   | Antigravity | `agy mcp remove faber-board` |

3. If Board installed Vikunja for you, stop it: [native](local-vikunja.md#stop) or [Docker Compose](local-vikunja-compose.md#backups-and-removal).
4. Remove the package:

   ```sh
   npm uninstall -g @fabersep/board
   ```

Your cards and settings are still there, and a new install finds them again. To delete them for good, [take a copy](backups.md) if you may need one, then delete the three `faber-board` folders in [Where files live](#where-files-live). This removes a local SQLite board and local Vikunja data. Cards on an existing Vikunja server stay on that server; delete the API token there under **Settings > API Tokens**.

## Troubleshooting

Start with `faber-board doctor`.

| You see | Do this |
| --- | --- |
| `Node.js 24 or newer is required` | Switch to Node.js 24 or newer, then run the command again |
| `No configuration found` | Run `faber-board init` |
| The agent does not show the Board tools | Restart the client, then check the entry with `claude mcp list`, `codex mcp list` or `agy mcp list` |
| The agent can read but not change cards | Register again with `--access write`; the profile and the Vikunja token must allow it too |
| `unresolved dependencies` | Finish the card it names, or remove the dependency with `faber-board needs <key> <blocker> --remove` |
| Cards in an unmapped column | Run `faber-board init`, choose **Update** and map the column |
