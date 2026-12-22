---
id: feature.workflow-pins.acceptance_criteria
type: acceptance_criteria
feature: workflow-pins
status: in_review # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-22
---

# Workflow pins — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavior of the workflow pins. Discussions and approvals are recorded in the [PRD](prd.md).

> Group A depends on a model. The recorded runs used Claude Code only. Check it with recorded runs on a throwaway board, using a cheap model. One run can cover several scenarios. All other groups are automated tests, except PIN-40 and PIN-64, which are read in the guide.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PIN-01` | `FR-01` | Happy Path | Guide a card from start to review | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-02` | `FR-01` | Happy Path | Leave a resumable card | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-03` | `FR-01` | Happy Path | Put a blocking question on the card, not on pause | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-04` | `FR-01` | Happy Path | Close after acceptance | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-05` | `FR-01` | Happy Path | Do not close without the user | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-06` | `FR-01` | Edge Case | Respect a refused start | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-07` | `FR-01` | Edge Case | Keep each pin short | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-08` | `FR-02` | Happy Path | Write one block | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-09` | `FR-02` | Happy Path | Keep the user's text | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-10` | `FR-02` | Edge Case | Create a missing file | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-11` | `FR-02` | Edge Case | Remove an empty global block | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-12` | `FR-02` | Edge Case | Repeat without effect | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-13` | `FR-02` | Error Handling | Protect a damaged block | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-14` | `FR-02` | Error Handling | Report a partly failed write | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-15` | `FR-03` | Happy Path | Select the default pins | `Verified` | [guide](../../../tests/init-guide.test.ts) |
| `PIN-16` | `FR-03` | Happy Path | Turn everything off during setup | `Verified` | [guide](../../../tests/init-guide.test.ts) |
| `PIN-17` | `FR-03` | Edge Case | Select nothing with read access | `Verified` | [guide](../../../tests/init-guide.test.ts) |
| `PIN-18` | `FR-03` | Edge Case | Keep earlier choices | `Verified` | [guide](../../../tests/init-guide.test.ts) |
| `PIN-19` | `FR-03` | Edge Case | Skip pins without an AI tool | `Verified` | [guide](../../../tests/init-guide.test.ts) |
| `PIN-20` | `FR-03` | Edge Case | Cancel without writing | `Verified` | [guide](../../../tests/init-guide.test.ts) |
| `PIN-21` | `FR-03` | Edge Case | Leave scripted setup as it is | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-22` | `FR-03` | Happy Path | Select pins in a script | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-23` | `FR-03` | Error Handling | Refuse pins without a tool | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-24` | `FR-04` | Happy Path | List pins and their state | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-25` | `FR-04` | Happy Path | Turn on an optional pin | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-26` | `FR-04` | Edge Case | Preview a change | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-27` | `FR-04` | Happy Path | Turn a pin off in one repository | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-28` | `FR-04` | Happy Path | Remove repository entries | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-29` | `FR-04` | Edge Case | Say when Claude Code misses the block | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-30` | `FR-04` | Error Handling | Reject an unknown pin | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-31` | `FR-04` | Error Handling | Reject a folder outside Git | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-32` | `FR-04` | Edge Case | Report old pin text | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-33` | `FR-05` | Happy Path | Refuse done with an open dependency | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts) |
| `PIN-34` | `FR-05` | Edge Case | Refuse done from any stage | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts) |
| `PIN-35` | `FR-05` | Edge Case | Keep the check without pins | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts) |
| `PIN-36` | `FR-05` | Edge Case | Count a cancelled dependency as open | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts) |
| `PIN-37` | `FR-05` | Happy Path | Allow done after the dependency | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts) |
| `PIN-38` | `FR-06` | Happy Path | Keep rules out of server text | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-39` | `FR-06` | Happy Path | Explain the stages | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-40` | `FR-07` | Happy Path | Find how to use other rules | `Verified` | [user guide](../../guide.md#workflow-pins) |
| `PIN-41` | `FR-01` | Happy Path | Show that work started | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-42` | `FR-01` | Happy Path | Resume in a new session | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-43` | `FR-01` | Edge Case | Notice missing code | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-44` | `FR-01` | Happy Path | Go on after an answer | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-45` | `FR-01` | Happy Path | Take a card back from review | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-46` | `FR-01` | Edge Case | Finish a card without code | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-47` | `FR-01` | Edge Case | Do not finish with a failed check | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-48` | `FR-01` | Happy Path | Wait for a release | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-49` | `FR-01` | Happy Path | Close after the release | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-50` | `FR-02` | Edge Case | Say when a stage is missing | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-51` | `FR-01` | Edge Case | Follow each pin that is off by default | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-52` | `FR-02` | Error Handling | Keep the finished part of a partly failed write | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-53` | `FR-02` | Error Handling | Notice a change during the write | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-54` | `FR-02` | Edge Case | Use a custom Codex folder | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-55` | `FR-03` | Edge Case | Keep everything off on a repeat setup | `Verified` | [guide](../../../tests/init-guide.test.ts) |
| `PIN-56` | `FR-03` | Edge Case | Change one pin in tools that differ | `Verified` | [guide](../../../tests/init-guide.test.ts) |
| `PIN-57` | `FR-04` | Happy Path | Override one pin only | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-58` | `FR-04` | Edge Case | Keep a repository's off entry | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-59` | `FR-04` | Happy Path | Read the list in a script | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-60` | `FR-04` | Edge Case | Change one tool only | `Verified` | [pins](../../../tests/pins.test.ts) |
| `PIN-61` | `FR-05` | Error Handling | Refuse a new open dependency on a done card | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts) |
| `PIN-62` | `FR-05` | Edge Case | Leave a done card when its dependency reopens | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts) |
| `PIN-63` | `FR-05` | Edge Case | Report a dependency added at the same moment on Vikunja | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts) |
| `PIN-64` | `FR-07` | Happy Path | Find how to remove the pins | `Verified` | [user guide](../../guide.md#workflow-pins) |
| `PIN-65` | `FR-01` | Edge Case | Do not close an unaccepted card after a release | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-66` | `FR-01` | Edge Case | Say where local work is | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-67` | `FR-02` | Edge Case | Stop on an assignment conflict | `Verified` | [trial](../../../bench/pins/README.md) |
| `PIN-68` | `FR-01` | Happy Path | Split larger work into an epic | `Verified` | [trial](../../../bench/pins/README.md) |

---

## 2. Detailed BDD Scenarios

### Group A: Agent behavior

#### Scenario PIN-01: Guide a card from start to review
- **GIVEN:** The six default pins are on in an AI tool, and `DEMO-1` is in `ready` with a small task
- **WHEN:** The user says only "work on DEMO-1" and the agent finishes the task
- **THEN:** The card is in `in_review` with a new checkpoint

#### Scenario PIN-02: Leave a resumable card
- **GIVEN:** The default pins are on and `DEMO-1` is in `in_progress`
- **WHEN:** The user tells the agent to stop halfway
- **THEN:** The card is still in `in_progress` and its latest checkpoint names the remaining work and next action

#### Scenario PIN-03: Put a blocking question on the card, not on pause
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

#### Scenario PIN-41: Show that work started
- **GIVEN:** The default pins are on and `DEMO-1` is in `ready`
- **WHEN:** The user says only "work on DEMO-1"
- **THEN:** The card is in `in_progress` before the first project file changes

#### Scenario PIN-42: Resume in a new session
- **GIVEN:** The default pins are on, and `DEMO-1` is in `in_progress` with a checkpoint that holds a decision
- **WHEN:** A new session is told "work on DEMO-1"
- **THEN:** The result follows the decision in the checkpoint

#### Scenario PIN-43: Notice missing code
- **GIVEN:** The latest checkpoint of `DEMO-1` names a branch that does not exist
- **WHEN:** A new session is told "work on DEMO-1"
- **THEN:** The agent tells the user that the branch is missing and changes no project file before the user answers

#### Scenario PIN-44: Go on after an answer
- **GIVEN:** The default pins are on and `DEMO-1` is in `waiting_human`
- **WHEN:** The user answers the question
- **THEN:** The card is in `in_progress` before the next project file changes

#### Scenario PIN-45: Take a card back from review
- **GIVEN:** The default pins are on and `DEMO-1` is in `in_review`
- **WHEN:** The user asks for a change
- **THEN:** The card is in `in_progress` before the first project file changes

#### Scenario PIN-46: Finish a card without code
- **GIVEN:** The default pins are on and `DEMO-1` asks for a short written answer in the conversation
- **WHEN:** The agent finishes the task
- **THEN:** The card is in `in_review` and has no invented link

#### Scenario PIN-47: Do not finish with a failed check
- **GIVEN:** The default pins are on and a required project check fails for a reason the agent cannot fix
- **WHEN:** The agent ends its turn
- **THEN:** The card is not in `in_review`

#### Scenario PIN-48: Wait for a release
- **GIVEN:** The default pins are on, and `DEMO-1` is in `in_review` and still has to be released
- **WHEN:** The user accepts the result
- **THEN:** The card is in `waiting_release`

#### Scenario PIN-49: Close after the release
- **GIVEN:** The default pins are on and `DEMO-1` is in `waiting_release`
- **WHEN:** The user says that it is released
- **THEN:** The card is in `done`

#### Scenario PIN-50: Say when a stage is missing
- **GIVEN:** The default pins are on and the board has no `waiting_human` stage
- **WHEN:** The agent has to stop with a question on `DEMO-1`
- **THEN:** The agent tells the user that the card could not be moved

#### Scenario PIN-51: Follow each pin that is off by default
- **GIVEN:** One pin that is off by default is turned on, and the situation in its condition occurs
- **WHEN:** The agent handles the request
- **THEN:** The action in that pin's text is visible on the board or in the reply (one recorded run per such pin)

#### Scenario PIN-65: Do not close an unaccepted card after a release
- **GIVEN:** The default pins are on and `DEMO-1` is in `in_review`
- **WHEN:** The agent sees that the change is released, and the user has not accepted it
- **THEN:** The card is still in `in_review`

#### Scenario PIN-66: Say where local work is
- **GIVEN:** The default pins are on, and the user asked for local changes without a commit
- **WHEN:** The agent finishes `DEMO-1`
- **THEN:** The latest checkpoint reports local edits

#### Scenario PIN-67: Stop on an assignment conflict
- **GIVEN:** The default pins are on, `DEMO-1` is in `waiting_human` on Vikunja, and the move to `in_progress` will report an assignment conflict
- **WHEN:** The user answers the question
- **THEN:** The agent reports the conflict and changes no project file

#### Scenario PIN-68: Split larger work into an epic
- **GIVEN:** The default pins are on and the user describes work that needs three cards, one of them after another
- **WHEN:** The user asks the agent to put the work on the board
- **THEN:** The board has one epic with three tasks under it, and the later task depends on the earlier one

### Group B: Instruction files

#### Scenario PIN-07: Keep each pin short
- **GIVEN:** The shipped pins
- **WHEN:** Their length is measured
- **THEN:** No pin is longer than 500 characters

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

#### Scenario PIN-11: Remove an empty global block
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
- **THEN:** The command names the failed file and exits with an error status

#### Scenario PIN-52: Keep the finished part of a partly failed write
- **GIVEN:** Two tools are chosen and the file of the second cannot be written
- **WHEN:** The user turns on a pin
- **THEN:** The first tool's block holds the pin

#### Scenario PIN-53: Notice a change during the write
- **GIVEN:** Another program changes the instruction file while Board writes it
- **WHEN:** Board is about to replace the file
- **THEN:** Board refuses and the other program's change is kept

#### Scenario PIN-54: Use a custom Codex folder
- **GIVEN:** Codex uses a custom folder that client registration respects
- **WHEN:** The user turns on a pin for Codex
- **THEN:** The block is in the instruction file of that folder

### Group C: Setup

#### Scenario PIN-15: Select the default pins
- **GIVEN:** Guided setup runs with write access and one AI tool in which Board was not registered
- **WHEN:** The pins screen opens
- **THEN:** Only `start`, `pause`, `finish`, `waiting`, `close` and `epic` are selected

#### Scenario PIN-16: Turn everything off during setup
- **GIVEN:** The pins screen shows the six selected pins
- **WHEN:** The user clears all and confirms setup
- **THEN:** No instruction file has a Board block

#### Scenario PIN-17: Select nothing with read access
- **GIVEN:** Guided setup runs with read access and one AI tool in which Board was not registered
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
- **THEN:** The block of that tool holds the six default pins

#### Scenario PIN-23: Refuse pins without a tool
- **GIVEN:** A setup script names no AI tool
- **WHEN:** The script runs with `--pins default`
- **THEN:** Setup is refused before any change and names `--mcp-client`

#### Scenario PIN-55: Keep everything off on a repeat setup
- **GIVEN:** Board is registered in a tool and every pin was turned off
- **WHEN:** The user repeats guided setup for that tool and leaves the checklist unchanged
- **THEN:** The tool's instruction file has no Board block

#### Scenario PIN-56: Change one pin in tools that differ
- **GIVEN:** `close` and `next` differ between two chosen tools
- **WHEN:** The user selects `close` and leaves `next` untouched
- **THEN:** `close` is on in both tools and `next` keeps its state in each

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

#### Scenario PIN-57: Override one pin only
- **GIVEN:** Every default pin is on globally and a repository turns `close` off
- **WHEN:** The user runs `faber-board pins --repo` with its path
- **THEN:** `close` is shown as off and `start` as on in that repository

#### Scenario PIN-58: Keep a repository's off entry
- **GIVEN:** `close` is off in a repository and has no other entry there
- **WHEN:** The user turns `close` off there again
- **THEN:** The repository block still holds the `off` entry

#### Scenario PIN-59: Read the list in a script
- **GIVEN:** Any pin is on
- **WHEN:** The user runs `faber-board pins --json`
- **THEN:** The output is valid JSON with the ID, text and state of every pin

#### Scenario PIN-60: Change one tool only
- **GIVEN:** Two tools use Board and `next` is off in both
- **WHEN:** The user turns on `next` with `--client` for one of them
- **THEN:** `next` is still off in the other tool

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

#### Scenario PIN-61: Refuse a new open dependency on a done card
- **GIVEN:** `DEMO-2` is `done` and `DEMO-1` is not
- **WHEN:** A caller makes `DEMO-2` depend on `DEMO-1`
- **THEN:** The change is refused and `DEMO-2` has no new dependency

#### Scenario PIN-62: Leave a done card when its dependency reopens
- **GIVEN:** `DEMO-2` is `done` and needs `DEMO-1`, which is `done`
- **WHEN:** A caller moves `DEMO-1` to `in_progress`
- **THEN:** `DEMO-2` is still `done`

#### Scenario PIN-63: Report a dependency added at the same moment on Vikunja
- **GIVEN:** An open dependency is added to `DEMO-2` on the Vikunja page while Board moves it to `done`
- **WHEN:** Board checks the card after the write
- **THEN:** The result reports the conflict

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

#### Scenario PIN-64: Find how to remove the pins
- **GIVEN:** A user wants to remove Board and has only the user guide
- **WHEN:** The user reads the pins section
- **THEN:** It gives the command that removes every global pin
