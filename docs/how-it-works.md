# How it works

Board stores nothing in the cloud and runs no agents. It gives your terminal and your AI tools the same commands over one board that you choose.

## One card from start to finish

1. **You write a card.** `faber-board add`, an agent or the page of Vikunja or GitHub creates it. It gets a key, such as `DEMO-1`.
2. **You give an agent the key.** "Work on DEMO-1" is enough when the card says what done means. The agent calls `board_show` and gets the description, dependencies, comments, links and the latest checkpoint.
3. **The agent starts.** Moving the card to `in_progress` assigns it. Board refuses when a card it needs is not done. [Workflow pins](guide.md#workflow-pins) tell the agent when to move a card; you can turn them off.
4. **The agent leaves a checkpoint.** It records what is done, which checks ran, what remains, the next action and where the code is.
5. **Any session continues.** A new chat, another tool or you read the same card by the same key.

You see progress at any time with `faber-board list --active` or on the page of Vikunja or GitHub.

## The parts

```text
Terminal (faber-board) ──┐
                         ├── access check ── audit log ── SQLite file, Vikunja or GitHub
AI tool (local MCP) ─────┘
```

- **Two entrances, one set of rules.** The CLI and the MCP server run the same operations with the same checks. Setup and credentials exist only in the CLI.
- **The provider owns the cards.** They live in a SQLite file, in Vikunja or in GitHub Issues. Board keeps no second copy and does not sync between them.
- **The profile fixes the board.** Provider, project, identity and access are chosen when the server starts. Text on a card cannot change them.

## SQLite, Vikunja or GitHub Issues

| | Local SQLite | Vikunja | GitHub Issues |
| --- | --- | --- | --- |
| Server | None | Yours, or one Board installs on this computer | None: a private repository on github.com |
| Cards in the browser | No | Yes, as a board | Yes, as issues |
| More than one computer | No | Yes, through your server | Yes |
| Two identities start one card at the same time | Only one succeeds | Checked before and after writing, not guaranteed | Checked before and after writing, not guaranteed |
| Outdated edit | Refused | Checked by time, with a warning | Checked by time, with a warning |

Sessions that share one identity share its cards: Board does not lock a card to a single chat.

## What is sent where

| Situation | What leaves Board |
| --- | --- |
| Local SQLite | Nothing |
| Existing Vikunja | Cards and your API token, to the address you entered |
| GitHub Issues | Cards and your API token, to `api.github.com` |
| Local Vikunja, native | A download from `dl.vikunja.io`, checked by SHA-256; then only `127.0.0.1` |
| Local Vikunja, Compose | An image pull pinned by digest; then only `127.0.0.1` |
| An agent reads a card | The card text goes to that agent, and from there to its model provider |

There is no telemetry and no FaberSEP account. More in [Trust and privacy](trust-privacy-cost.md).
