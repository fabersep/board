---
id: feature.workflow-pins.prd
type: prd
feature: workflow-pins
status: in_review # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-23
---

# Workflow pins — Product Requirements Document (PRD)

> **Purpose:** Defines how Board tells agents to move cards, and how the user turns those rules on and off. Scenarios are in [acceptance_criteria.md](acceptance_criteria.md). The [flow map](../../flows.md) shows how the rules fit together.

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Workflow rules as pins, with six on by default** | `v0.1` | `P0 (Must Have)` | Agents in connected AI tools | `Implemented` |
| **Choose pins during setup and later by command** | `v0.1` | `P0 (Must Have)` | Developer using the CLI | `Implemented` |
| **Refuse `done` while a dependency is open** | `v0.1` | `P0 (Must Have)` | All callers | `Implemented` |
| **Different pins in one repository** | `v0.1` | `P1 (Should Have)` | Developer using the CLI | `Implemented` |

### Checked Concerns

None.

---

## 2. Problem Statement & Value

### 2.1 Problem

Board stores nine stages but never tells an agent when to use them. The agent has to guess when a card starts, when it is finished and who may close it. Sessions guess differently, so the board stops matching the work. The user then has to repeat the same instructions for every card.

In a stopped benchmark, a small model met 12, 10 and 10 of 13 checks when it was told only where the tasks were. With the process rules in every session it met 13 of 13 three times.

### 2.2 Expected Outcome

After setup, "work on DEMO-4" is enough. The card moves through the whole loop without further instructions. A user with their own way of working turns the rules off, one by one or all together, and no Board rule remains.

---

## 3. Explicit Non-Goals

- **NG-01:** No workflow engine. Pins are instructions to an agent. Board does not check that they were followed.
- **NG-02:** No named modes such as light or strict. The set of pins that are on is the mode.
- **NG-03:** No custom pin text. Users write their own rules in their own instruction files.
- **NG-04:** No rules about branches, commits, pushing, pull requests or code review. Those belong to the project.
- **NG-05:** No watching of pull requests, sessions or time. Nothing moves a card on its own.
- **NG-06:** No change to a repository's files unless the user names that repository.
- **NG-07:** No blocking of unusual moves, such as `backlog` to `done`, beyond FR-05.

---

## 4. Functional Requirements

### FR-01: The pins

- A pin is one rule: a condition that says when it applies, followed by what the agent does. It has a short ID that never changes after release.
- Each pin is plain English, at most 500 characters, and useful without the others.
- These pins are **on by default**. The first five cover the whole loop of one card. `epic` covers work that needs several cards.

| Pin | Text |
| :--- | :--- |
| `start` | When the user asks you to start, continue, change or reopen work on a FaberSEP Board card: read the card and its latest checkpoint first, and check that the earlier work named in the checkpoint is really there. If that work is missing, tell the user, ask how to go on, and change no files until the answer arrives. Then move the card to in_progress before the first change, also when it is already there. If Board refuses, tell the user why. Do not start the work or go around it. |
| `pause` | When you stop work on a FaberSEP Board card before everything on it is finished, also when the user asked for only a part, and it does not wait for the user's answer: save a checkpoint with what is done, checks run or skipped, what remains, the next action and where the code is. Leave the card in in_progress. |
| `finish` | When everything a FaberSEP Board card asks for is finished, not only a part of it: run the project's checks. If a required check fails, the work is not finished. Save a checkpoint with the result, link the pull request or other result if it has an address, then move the card to in_review. Do this before you report to the user. Follow the project's own rules on pushing and pull requests. |
| `waiting` | When work on a FaberSEP Board card cannot go on without the user and you are about to end your turn: save a checkpoint with the exact question as the next action, move the card to waiting_human, then ask. When the answer arrives, read the card again and move it to in_progress before you go on. Do not move the card for a quick question during active work. |
| `close` | When the user accepts the result of a FaberSEP Board card, or the pull request that completes it is merged: move the card to waiting_release if it still has to be released, otherwise to done. When a card in waiting_release is released, move it to done. Never move a card to done or cancelled on your own judgment. A release does not mean that the user accepted the result. |
| `epic` | When work needs more than one FaberSEP Board card: create an epic with the goal, limits and success criteria, create its tasks under it, and set every dependency between them in Board, not only in the text. Keep the instructions for one task on that task. |

- These pins are **off by default**, because they depend on how someone likes to work. The user guide explains each one and how to turn it on.

| Pin | Text |
| :--- | :--- |
| `new-work` | When new work comes up that has no FaberSEP Board card: look for a matching card, and if there is none create one in backlog with the goal and its source. Tell the user its key. Skip this for questions and for steps of the card you are working on. |
| `card-quality` | Before you start a FaberSEP Board card that lacks a goal, limits or a way to check that it is done: add what the project already shows, ask the user only what you cannot decide, and update the card first. |
| `next` | When the user asks for the next task without naming a FaberSEP Board card: continue a card in in_progress first, then take one from ready, by priority and then due date. Skip cards with open dependencies. Before you move the chosen card, write to the user which card you chose and why. |
| `stale` | When you list FaberSEP Board cards for the user: name the cards in in_progress, in_review or waiting_human that were not updated for 14 days, and suggest a next step for each. Do not move them without the user's word. |

### FR-02: Where pins are written

- Pins go into one marked block in the global instruction file of each chosen AI tool: Claude Code `~/.claude/CLAUDE.md`, Codex `~/.codex/AGENTS.md`, Antigravity `~/.gemini/GEMINI.md`. A custom Codex folder that client registration already uses is respected here too.
- The block names the Board version that wrote it. It then holds two shared lines and one line per pin that is on, each with its ID.
  - A repository's `AGENTS.md` can have its own Board pins block. For each pin named there, the repository's entry counts. All other pins stay as they are here.
  - When a Board write fails or warns of an assignment conflict, stop at that step and tell the user the card's real state. When the board does not have the stage, leave the card where it is and say so.
- The block is the only record of which pins are on. A global block is removed when its last pin is turned off. A repository block keeps its `off` entries and is removed when its last entry is reset.
- Everything outside the block stays exactly as it was, including line endings. Board refuses a file that it cannot update safely, such as one with a damaged block, names the file and leaves it unchanged. Blocks of other tools are never touched.
- Repeating a command changes nothing further.

### FR-03: Choose pins during setup

- Guided setup shows a checklist after the choice of AI tools, with every pin, a few words on what it does, and its state. Arrow keys move, Space toggles, and one key selects or clears all.
- A tool is new when Board was not registered in it before this run. With write access the six default pins are selected for a new tool. With read access none is selected, and the screen says that agents cannot move cards with this access.
- A tool that already uses Board shows its current pins. No block means that every pin is off, and it stays that way until the user selects pins. Changing the access changes no pins.
- When the chosen tools differ, the checklist says so for that pin. A pin that the user does not touch keeps its state in each tool, or its default in a new tool. A pin that the user changes gets the same state in all chosen tools. Lines with old text are refreshed.
- The step is skipped when no AI tool is chosen.
- The final review shows which pins will be written to which file. Nothing is written before confirmation, and cancellation writes nothing.
- Scripted setup writes no pins unless `--pins <ids|default|all|none>` is given. Its output without that flag stays as it is today. `--pins` applies to the tools named with `--mcp-client` and is refused when none is named.

### FR-04: Manage pins later

- `faber-board pins` lists every pin with its text and its state in each tool, and the size of the block. With `--repo` it also shows the repository's entry and the state that counts there. `--json` gives the same data.
- `faber-board pins on <id…|default|all>` and `faber-board pins off <id…|all>` change the global blocks of the tools where Board is registered. `--client` narrows them. `off` with `--client` also works in a tool where Board is no longer registered, so that leftover pins can be removed. `--preview` shows the changes without writing.
- `--repo <path>` applies the command to that repository's `AGENTS.md`. `on` adds the pin there. `off` records that the global pin does not apply there. `faber-board pins reset <id…|all> --repo <path>` removes the repository's entries.
- When Claude Code would not read that `AGENTS.md`, the command prints the line to add to `CLAUDE.md`.
- An unknown pin or a folder outside a Git repository is refused with the valid choices, and nothing is written.
- After an update of Board, `faber-board pins` and `faber-board doctor` say when a block holds old text and name the command that refreshes it. An update alone never changes an instruction file.
- These commands do not read or change cards and are not offered over MCP.

### FR-05: Do not record `done` with open work

- Board refuses to move a card to `done` while one of its dependencies is not `done`. This holds for the CLI and MCP, on every provider, from any stage, with or without pins.
- For the same reason Board refuses to add a dependency that is not `done` to a card that is `done`.
- The refusal names the open dependencies and the two ways forward: finish them, or remove a dependency that no longer applies.
- On SQLite the check and the change are one step. On Vikunja Board checks before and after the write, as it does for a start, and reports a conflict that it finds. It cannot promise more there.
- The check covers the moment of the write. Cards that are already `done`, and cards whose dependency is reopened later, are not changed.

### FR-06: No rules outside pins

- The server instructions and the tool descriptions say what Board and its tools do, and never when to move a card.
- The description of `board_move` gives the meaning of every stage in a few words, in line with the [flow map](../../flows.md).
- Refusals may name the next possible step.

### FR-07: Explain it

- The user guide has one section on pins: the loop in a few lines, both lists, how to turn everything off, and how to use other rules in one repository.
- It says plainly that pins guide an agent and do not force it, and which checks Board always makes.
- It says how to remove the pins before removing Board.

---

## 5. Primary User / Execution Flow

```mermaid
flowchart TD
    A["faber-board init: choose AI tools"] --> B["Pins checklist, six selected"]
    B --> C{"Any pin selected?"}
    C -->|Yes| D["Write one block per tool after confirmation"]
    C -->|No| E["Write no block"]
    D --> F["User: work on DEMO-4"]
    E --> G["The user's own rules apply"]
    F --> H["start: read, move to in_progress"]
    H --> I{"Finished?"}
    I -->|Stopped| J["pause: checkpoint"]
    I -->|Needs the user| K["waiting: question on the card"]
    I -->|Yes| L["finish: link, checkpoint, in_review"]
    K --> H
    J --> H
    L --> M{"User accepts?"}
    M -->|Changes| H
    M -->|Yes, to be released| N["close: waiting_release"]
    M -->|Yes| O["close: done"]
    N -->|Released| O
```

---

## 6. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **The instruction file does not exist** | Create it with only the block. |
| **The block is damaged or appears twice** | Refuse, name the file, change nothing in it. |
| **One of several files cannot be written** | Keep the finished files, name the failed one and how to retry, exit with an error status. |
| **The file changes while Board writes** | Refuse and ask for a retry. |
| **The board has no `waiting_release` or `waiting_human` stage** | The move is refused with the list of stages. The agent leaves the card and says so. |
| **A checkpoint cannot be saved** | The agent does not move the card and tells the user. |
| **The user's own rules conflict with a pin** | The user turns that pin off. Board does not look for conflicts. |
| **The user asks for a direct move, such as straight to `done`** | The agent does it. A pin never outranks the user's words. |
| **A result without an address** | No link is added. The checkpoint holds the result and says where the code really is: none, local edits, a local commit or a remote branch. |
| **Every pin was turned off, then setup runs again** | Every pin stays off. |
| **A cancelled dependency** | It still blocks `done` until it is removed, as it blocks a start today. |

---

## 7. Decisions & Rejected Alternatives

| Decision | Rejected option(s) | Reason | Link |
| :--- | :--- | :--- | :--- |
| One rule list, each rule a pin | Three modes: no rules, light, full | All three are only selections from the same list. | private |
| The default pins cover the whole loop | All pins off by default | Most users do not want to repeat status instructions for every card. | private |
| Rules live only in pins | Workflow sentences in the server instructions | They would stay after a user turns every pin off. | private |
| Refuse only what makes the record false | Refuse every unusual move | Users correct cards and record finished work. A strict order would get in the way. | private |

---

## 8. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | Should adding an open dependency to a card that is already `done` be refused too? Yes, as written in FR-05 (owner, 2026-12-22). | Scope | `Resolved` |
| **OQ-02** | Should this land before the first public release? Yes (owner, 2026-12-22). Without it a new user gets a board that agents do not keep up to date. | Release | `Resolved` |
| **OQ-03** | Do Claude Code, Codex and Antigravity all follow the six default pins? Walk each flow of the flow map through once with a cheap model before release, and fix the text where it fails. Claude Code: yes, after `start`, `close`, `epic` and the optional `next` were made clearer ([trial](../../../bench/pins/README.md), 2026-12-22). Codex and Antigravity: not tried. | Pin wording | `Open` |

The approval of 2026-12-22 also covers the [Master PRD](../../master-prd.md) lines on pins: section 4, section 5, NG-02 and OQ-17.

---

## 9. Review & Approval Record

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-22 | discussion | whole spec (FR-01–FR-07, PIN-01–PIN-67) | Claude Opus 5.6 | gpt-6.3-astra (medium) | done | private |
| 2026-12-22 | waiver | Second discussion of `epic` being on by default: FR-01, FR-03, PIN-01, PIN-15, PIN-16, PIN-22, PIN-51, PIN-68 | Claude Opus 5.6 | — | Project owner asked for this change and approved the spec with it | private |
| 2026-12-22 | approval | whole spec (FR-01–FR-07, PIN-01–PIN-68), flow map, Master PRD lines on pins | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-22 | change | Texts of `start` and `close`, after the trial that OQ-03 asks for | Claude Opus 5.6 | — | Confirmed by the project owner after the review of the pull request | [trial](../../../bench/pins/README.md) |
| 2026-12-22 | waiver | Texts of `start` and `close`, and `off --client` without registration (FR-04), without a second discussion | Claude Opus 5.6 | gpt-6.3-astra (medium), pull request review | Project owner approved the changes | private |
| 2026-12-22 | change | Texts of `epic` and `next`, after the trial ran again with stricter checks | Claude Opus 5.6 | — | Confirmed by the project owner, without a second discussion | [trial](../../../bench/pins/README.md) |
| 2026-12-23 | change | Texts of `pause` and `finish`, after a benchmark session moved a partly finished card to review | Claude Opus 5.6 | — | Confirmed by the project owner, without a second discussion | [trial](../../../bench/pins/README.md) |
