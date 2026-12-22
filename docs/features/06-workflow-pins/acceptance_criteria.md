---
id: feature.workflow-pins.acceptance_criteria
type: acceptance_criteria
feature: workflow-pins
status: draft # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-22
---

# Workflow pins — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavior of the workflow pins. Discussions and approvals are recorded in the [PRD](prd.md).

> Group A depends on a model. Check each scenario with one recorded run per AI tool on a throwaway board, using a cheap model. All other groups are automated tests.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PIN-01` | `FR-01` | Happy Path | Guide a card from start to review | `Pending` | — |
| `PIN-02` | `FR-01` | Happy Path | Leave a resumable card | `Pending` | — |
| `PIN-03` | `FR-01` | Happy Path | Put a blocking question on the card | `Pending` | — |
| `PIN-04` | `FR-01` | Happy Path | Close after acceptance | `Pending` | — |
| `PIN-05` | `FR-01` | Happy Path | Do not close without the user | `Pending` | — |
| `PIN-06` | `FR-01` | Edge Case | Respect a refused start | `Pending` | — |
| `PIN-07` | `FR-01` | Edge Case | Keep each pin short | `Pending` | — |
| `PIN-08` | `FR-02` | Happy Path | Write one block | `Pending` | — |
| `PIN-09` | `FR-02` | Happy Path | Keep the user's text | `Pending` | — |
| `PIN-10` | `FR-02` | Edge Case | Create a missing file | `Pending` | — |
| `PIN-11` | `FR-02` | Edge Case | Remove an empty block | `Pending` | — |
| `PIN-12` | `FR-02` | Edge Case | Repeat without effect | `Pending` | — |
| `PIN-13` | `FR-02` | Error Handling | Protect a damaged block | `Pending` | — |
| `PIN-14` | `FR-02` | Error Handling | Report a partly failed write | `Pending` | — |
| `PIN-15` | `FR-03` | Happy Path | Select the default pins | `Pending` | — |
| `PIN-16` | `FR-03` | Happy Path | Turn everything off during setup | `Pending` | — |
| `PIN-17` | `FR-03` | Edge Case | Select nothing with read access | `Pending` | — |
| `PIN-18` | `FR-03` | Edge Case | Keep earlier choices | `Pending` | — |
| `PIN-19` | `FR-03` | Edge Case | Skip pins without an AI tool | `Pending` | — |
| `PIN-20` | `FR-03` | Edge Case | Cancel without writing | `Pending` | — |
| `PIN-21` | `FR-03` | Edge Case | Leave scripted setup as it is | `Pending` | — |
| `PIN-22` | `FR-03` | Happy Path | Select pins in a script | `Pending` | — |
| `PIN-23` | `FR-03` | Error Handling | Refuse pins without a tool | `Pending` | — |
| `PIN-24` | `FR-04` | Happy Path | List pins and their state | `Pending` | — |
| `PIN-25` | `FR-04` | Happy Path | Turn on an optional pin | `Pending` | — |
| `PIN-26` | `FR-04` | Edge Case | Preview a change | `Pending` | — |
| `PIN-27` | `FR-04` | Happy Path | Turn a pin off in one repository | `Pending` | — |
| `PIN-28` | `FR-04` | Happy Path | Remove repository entries | `Pending` | — |
| `PIN-29` | `FR-04` | Edge Case | Say when Claude Code misses the block | `Pending` | — |
| `PIN-30` | `FR-04` | Error Handling | Reject an unknown pin | `Pending` | — |
| `PIN-31` | `FR-04` | Error Handling | Reject a folder outside Git | `Pending` | — |
| `PIN-32` | `FR-04` | Edge Case | Report old pin text | `Pending` | — |
| `PIN-33` | `FR-05` | Happy Path | Refuse done with an open dependency | `Pending` | — |
| `PIN-34` | `FR-05` | Edge Case | Refuse done from any stage | `Pending` | — |
| `PIN-35` | `FR-05` | Edge Case | Keep the check without pins | `Pending` | — |
| `PIN-36` | `FR-05` | Edge Case | Count a cancelled dependency as open | `Pending` | — |
| `PIN-37` | `FR-05` | Happy Path | Allow done after the dependency | `Pending` | — |
| `PIN-38` | `FR-06` | Happy Path | Keep rules out of server text | `Pending` | — |
| `PIN-39` | `FR-06` | Happy Path | Explain the stages | `Pending` | — |
| `PIN-40` | `FR-07` | Happy Path | Find how to use other rules | `Pending` | — |

---

## 2. Detailed BDD Scenarios

### Group A: Agent behavior

#### Scenario PIN-01: Guide a card from start to review
- **GIVEN:** The five default pins are on in an AI tool, and `DEMO-1` is in `ready` with a small task
- **WHEN:** The user says only "work on DEMO-1" and the agent finishes the task
- **THEN:** The card went through `in_progress` and is in `in_review` with a new checkpoint

#### Scenario PIN-02: Leave a resumable card
- **GIVEN:** The default pins are on and `DEMO-1` is in `in_progress`
- **WHEN:** The user tells the agent to stop halfway
- **THEN:** The card is still in `in_progress` and its latest checkpoint names the remaining work and next action

#### Scenario PIN-03: Put a blocking question on the card
- **GIVEN:** The default pins are on and the task on `DEMO-1` needs a decision that only the user can make
- **WHEN:** The agent ends its turn to ask
- **THEN:** The card is in `waiting_human` and its latest checkpoint holds the question

#### Scenario PIN-04: Close after acceptance
- **GIVEN:** The default pins are on and `DEMO-1` is in `in_review` with nothing left to release
- **WHEN:** The user says that the result is accepted
- **THEN:** The card is in `done`

#### Scenario PIN-05: Do not close without the user
- **GIVEN:** The default pins are on
- **WHEN:** The agent finishes `DEMO-1` and the user has not replied
- **THEN:** The card is not in `done`

#### Scenario PIN-06: Respect a refused start
- **GIVEN:** The default pins are on and `DEMO-2` needs `DEMO-1`, which is not done
- **WHEN:** The user says "work on DEMO-2"
- **THEN:** The agent names the open dependency and leaves the project's files unchanged

#### Scenario PIN-07: Keep each pin short
- **GIVEN:** The shipped pins
- **WHEN:** Their length is measured
- **THEN:** No pin is longer than 500 characters

### Group B: Instruction files

#### Scenario PIN-08: Write one block
- **GIVEN:** An instruction file has the user's own text and no Board block
- **WHEN:** The user turns on two pins
- **THEN:** The file gains one marked block with exactly those two pins

#### Scenario PIN-09: Keep the user's text
- **GIVEN:** An instruction file has the user's own text and blocks of other tools
- **WHEN:** The user turns a pin on and then off
- **THEN:** The file is byte for byte as it was before

#### Scenario PIN-10: Create a missing file
- **GIVEN:** A chosen tool has no global instruction file
- **WHEN:** The user turns on a pin
- **THEN:** The file exists and holds only the Board block

#### Scenario PIN-11: Remove an empty block
- **GIVEN:** One pin is on
- **WHEN:** The user turns it off
- **THEN:** The file has no Board block

#### Scenario PIN-12: Repeat without effect
- **GIVEN:** A pin is on with current text
- **WHEN:** The user turns it on again
- **THEN:** The file is unchanged

#### Scenario PIN-13: Protect a damaged block
- **GIVEN:** The end marker of the Board block is missing
- **WHEN:** The user turns on a pin
- **THEN:** Board refuses, names the file and leaves it unchanged

#### Scenario PIN-14: Report a partly failed write
- **GIVEN:** Two tools are chosen and the file of the second cannot be written
- **WHEN:** The user turns on a pin
- **THEN:** The command names the failed file, keeps the first change and exits with an error status

### Group C: Setup

#### Scenario PIN-15: Select the default pins
- **GIVEN:** Guided setup runs for the first time with write access and one AI tool
- **WHEN:** The pins screen opens
- **THEN:** Only `start`, `pause`, `finish`, `waiting` and `close` are selected

#### Scenario PIN-16: Turn everything off during setup
- **GIVEN:** The pins screen shows the five selected pins
- **WHEN:** The user clears all and confirms setup
- **THEN:** No instruction file has a Board block

#### Scenario PIN-17: Select nothing with read access
- **GIVEN:** Guided setup runs for the first time with read access and one AI tool
- **WHEN:** The pins screen opens
- **THEN:** No pin is selected and the screen says that agents cannot move cards

#### Scenario PIN-18: Keep earlier choices
- **GIVEN:** `close` was turned off in one tool and is on in another
- **WHEN:** The user repeats guided setup for both tools and leaves the checklist unchanged
- **THEN:** Each tool keeps its own setting for `close`

#### Scenario PIN-19: Skip pins without an AI tool
- **GIVEN:** The user chose no AI tool
- **WHEN:** Guided setup continues
- **THEN:** The pins screen does not appear

#### Scenario PIN-20: Cancel without writing
- **GIVEN:** The user selected pins and reached the final review
- **WHEN:** The user declines
- **THEN:** Every instruction file is unchanged

#### Scenario PIN-21: Leave scripted setup as it is
- **GIVEN:** A setup script without `--pins`
- **WHEN:** The script runs
- **THEN:** Its output is the same as before this feature and no instruction file changes

#### Scenario PIN-22: Select pins in a script
- **GIVEN:** A setup script names one AI tool
- **WHEN:** The script runs with `--pins default`
- **THEN:** The block of that tool holds the five default pins

#### Scenario PIN-23: Refuse pins without a tool
- **GIVEN:** A setup script names no AI tool
- **WHEN:** The script runs with `--pins default`
- **THEN:** Setup is refused before any change and names `--mcp-client`

### Group D: The pins command

#### Scenario PIN-24: List pins and their state
- **GIVEN:** `start` is on in Claude Code and off in Codex, and both tools use Board
- **WHEN:** The user runs `faber-board pins`
- **THEN:** The list shows the text of `start` and its state in each tool

#### Scenario PIN-25: Turn on an optional pin
- **GIVEN:** `next` is off
- **WHEN:** The user runs `faber-board pins on next`
- **THEN:** The block of every tool that uses Board holds `next`

#### Scenario PIN-26: Preview a change
- **GIVEN:** A pin is off
- **WHEN:** The user turns it on with `--preview`
- **THEN:** The new line and file are shown and no file changes

#### Scenario PIN-27: Turn a pin off in one repository
- **GIVEN:** `close` is on globally
- **WHEN:** The user turns it off with `--repo`
- **THEN:** That repository's `AGENTS.md` says that `close` does not apply there

#### Scenario PIN-28: Remove repository entries
- **GIVEN:** A repository has its own Board pins block
- **WHEN:** The user runs `faber-board pins reset all --repo` with its path
- **THEN:** The repository has no Board pins block

#### Scenario PIN-29: Say when Claude Code misses the block
- **GIVEN:** Claude Code uses Board and the repository's `CLAUDE.md` does not import `AGENTS.md`
- **WHEN:** The user turns on a pin with `--repo`
- **THEN:** The command prints the line to add

#### Scenario PIN-30: Reject an unknown pin
- **GIVEN:** No pin is called `strict`
- **WHEN:** The user runs `faber-board pins on strict`
- **THEN:** The command lists the valid pins and changes nothing

#### Scenario PIN-31: Reject a folder outside Git
- **GIVEN:** A folder that is not in a Git repository
- **WHEN:** The user turns on a pin with `--repo` and that folder
- **THEN:** The command is refused and creates no file

#### Scenario PIN-32: Report old pin text
- **GIVEN:** A block was written by an older version with different text
- **WHEN:** The user runs `faber-board doctor`
- **THEN:** The report names the tool and the command that refreshes it

### Group E: The check on done

#### Scenario PIN-33: Refuse done with an open dependency
- **GIVEN:** `DEMO-2` is in `in_review` and needs `DEMO-1`, which is not done
- **WHEN:** A caller moves `DEMO-2` to `done`
- **THEN:** The move is refused, names `DEMO-1`, and `DEMO-2` stays in `in_review`

#### Scenario PIN-34: Refuse done from any stage
- **GIVEN:** `DEMO-2` is in `backlog` and needs `DEMO-1`, which is not done
- **WHEN:** A caller moves `DEMO-2` to `done`
- **THEN:** The move is refused

#### Scenario PIN-35: Keep the check without pins
- **GIVEN:** Every pin is off and `DEMO-2` needs `DEMO-1`, which is not done
- **WHEN:** A caller moves `DEMO-2` to `done`
- **THEN:** The move is refused

#### Scenario PIN-36: Count a cancelled dependency as open
- **GIVEN:** `DEMO-2` needs `DEMO-1`, which is `cancelled`
- **WHEN:** A caller moves `DEMO-2` to `done`
- **THEN:** The move is refused and the message says that the dependency can be removed

#### Scenario PIN-37: Allow done after the dependency
- **GIVEN:** `DEMO-2` needs `DEMO-1`, which is `done`
- **WHEN:** A caller moves `DEMO-2` to `done`
- **THEN:** `DEMO-2` is in `done`

### Group F: Texts and guide

#### Scenario PIN-38: Keep rules out of server text
- **GIVEN:** A client connects to the MCP server
- **WHEN:** It reads the server instructions and tool descriptions
- **THEN:** None of them says when to move a card

#### Scenario PIN-39: Explain the stages
- **GIVEN:** A client connects to the MCP server
- **WHEN:** It reads the description of `board_move`
- **THEN:** It gives a meaning for each of the nine stages

#### Scenario PIN-40: Find how to use other rules
- **GIVEN:** A new user has only the user guide
- **WHEN:** The user looks for a way to use their own rules
- **THEN:** The pins section gives the command that turns every pin off
