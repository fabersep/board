---
id: project.flows
type: flows
status: in_review # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-22
---

# FaberSEP Board — Flow Map

> **Purpose:** Shows the main flows from the user's words to a visible result, what each card stage means, and who makes each decision. Requirements live in the feature PRDs. This map shows how they fit together.

> Approved on 2026-12-22. It describes the intended behavior. The pins and the check on `done` come from [Feature 06](features/06-workflow-pins/prd.md) and are not built yet.

## 1. Who decides

Every step below has one owner.

| Owner | Meaning | Can it be turned off? |
| --- | --- | --- |
| **Board** | The code does it or refuses it. | No |
| **Pin** | A short rule in the agent's instruction file. The agent is asked to follow it. Nothing forces it. | Yes, one by one |
| **Agent** | The agent chooses, within the user's request and the project's rules. | — |
| **Person** | Only the user decides. | — |

With every pin off, each **Pin** step becomes an **Agent** step, and the user's own rules apply.

## 2. The loop

```mermaid
stateDiagram-v2
    [*] --> ideas
    [*] --> backlog
    ideas --> backlog
    backlog --> ready
    ready --> in_progress: start
    backlog --> in_progress: start
    in_progress --> in_progress: pause, checkpoint
    in_progress --> waiting_human: waiting
    waiting_human --> in_progress: answer
    in_progress --> in_review: finish
    in_review --> in_progress: changes asked
    in_review --> waiting_release: accepted, not released
    in_review --> done: accepted
    waiting_release --> done: released
    done --> in_progress: reopened
```

`cancelled` can follow any stage, when the user says so.

The diagram shows the usual path, not a lock. Board accepts other moves, because the user may correct a card or record work that is already finished. Section 5 lists the moves it refuses.

## 3. Stages

| Stage | Meaning | A card enters when | It leaves when | Who moves it |
| --- | --- | --- | --- | --- |
| `ideas` | A thought. Nobody has decided to do it. | Someone writes it down | The user wants it, or drops it | Person |
| `backlog` | Wanted, but not now. Default for a new card. | A card is created | It is chosen for the near future, or started | Person |
| `ready` | Chosen, and clear enough to start from the card alone. | The user chooses it | Work starts | Person |
| `in_progress` | Someone works on it, or stopped halfway. | Work starts | Work is finished, or needs the user | Agent, by the `start` pin |
| `waiting_human` | Work cannot go on without the user's answer or action. | The question is on the card | The answer arrives | Agent, by the `waiting` pin |
| `in_review` | Work is finished. The user has not accepted it. | Checks ran and the result is linked | The user accepts it or asks for changes | Agent, by the `finish` pin |
| `waiting_release` | Accepted. Only a release remains. | The user accepts it, but it is not released | It is released | Agent, after the user's word (`close` pin) |
| `done` | Accepted, and nothing remains. The only stage that frees dependent cards. | The user accepts it, or the pull request is merged | It is reopened | Agent, after the user's word (`close` pin) |
| `cancelled` | Will not be done. Does not free dependent cards. | The user drops it | It is reopened | Person |

A Vikunja board may have no column for some stages. Board then refuses the move and lists the stages that exist. The card stays where it is, and the agent says so.

## 4. Flows

### F-01: Set up Board

**Starts with:** `faber-board init`. **Ends with:** a working board, connected AI tools and the chosen pins.

| Step | Owner |
| --- | --- |
| Choose the provider, project, access and AI tools | Person |
| Choose the pins. The five loop pins and `epic` are selected when access is write | Person |
| Show every change before writing it | Board |

**If a step is forgotten:** with read access, agents can read cards but not move them. Setup says so and selects no pins.

### F-02: Add a card

**Starts with:** "add a card for this", or work that comes up in a conversation. **Ends with:** a card with a key.

| Step | Owner |
| --- | --- |
| Create it in `backlog` unless another stage is given | Board |
| Create a card for new work without being asked | Agent, or the `new-work` pin (off by default) |
| Split work that needs several cards into an epic and tasks | `epic` pin |
| Decide that it is `ready` | Person |

### F-03: Choose the next card

**Starts with:** "do the next one". **Ends with:** one chosen card and the reason.

| Step | Owner |
| --- | --- |
| Filter by stage, priority or label, and show dependencies | Board |
| Pick the card | Agent, or the `next` pin (off by default) |

### F-04: Start or resume a card

**Starts with:** "work on DEMO-4". **Ends with:** the card in `in_progress` and work under way. A first start and a resume are the same flow.

| Step | Owner |
| --- | --- |
| Read the card and its latest checkpoint, and check that the code named there exists | `start` pin |
| Complete a card that is too thin to start | Agent, or the `card-quality` pin (off by default) |
| Move it to `in_progress` before the first change | `start` pin |
| Refuse when a dependency is not done or someone else owns the card | Board |
| Reopen a card that is `done` or `cancelled` | Person |

**If a step is forgotten:** the board shows the card as not started, and a second session may start the same work.

### F-05: Stop halfway

**Starts with:** the work stops before it is finished, and not because of a question to the user (that is F-07). **Ends with:** a checkpoint that a new session can continue from.

| Step | Owner |
| --- | --- |
| Save a checkpoint and leave the card in `in_progress` | `pause` pin |
| Refuse an incomplete checkpoint | Board |

**If a step is forgotten:** the next session has only the previous checkpoint. Board cannot know that a session ended.

### F-06: Finish and review

**Starts with:** the agent finds the work complete. **Ends with:** the card in `in_review`, with the result linked, and the user informed.

| Step | Owner |
| --- | --- |
| Run the project's checks | `finish` pin |
| Push and open a pull request | The project's own rules |
| Save a checkpoint, link the result if it has an address, move to `in_review` | `finish` pin |
| Accept the result or ask for changes | Person |
| Move back to `in_progress` when changes are asked | `start` pin |

**If a step is forgotten:** finished work looks unfinished, and the user has to ask.

### F-07: Wait for the user

**Starts with:** work that cannot go on without the user. **Ends with:** the question on the card and in the conversation.

| Step | Owner |
| --- | --- |
| Save the exact question in a checkpoint and move to `waiting_human` | `waiting` pin |
| Answer | Person |
| Read the card again and move it back to `in_progress` | `waiting` pin |

A quick question in an active conversation does not move the card.

### F-08: Close

**Starts with:** the user accepts the result, or its pull request is merged. **Ends with:** the card in `done` or `waiting_release`.

| Step | Owner |
| --- | --- |
| Accept or merge | Person |
| Move to `done`, or to `waiting_release` when only a release remains | `close` pin |
| Move from `waiting_release` to `done` once it is released | `close` pin |
| Refuse `done` while a dependency is open | Board |
| Close an epic | Person |

**If a step is forgotten:** the card stays in `in_review` or `waiting_release` and keeps blocking its dependents. See GAP-01.

### F-09: Look at the whole board

**Starts with:** "what is going on?" **Ends with:** a short overview.

| Step | Owner |
| --- | --- |
| List active cards with the time of their last update | Board |
| Point out cards that nobody has touched for a while | Agent, or the `stale` pin (off by default) |

## 5. What Board refuses, with or without pins

- Starting a card whose dependency is not done.
- Starting or changing an active card that another identity owns.
- Creating a card directly in `in_progress`.
- Moving a card to `done` while a dependency is not done, or adding such a dependency to a `done` card (Feature 06, not built yet).
- Moving to a stage that the board does not have.
- Any write with read access.

## 6. What the agent sees

| Text | When | Contains |
| --- | --- | --- |
| Pins in the AI tool's instruction file | Every session of that tool | The rules that are on |
| Server instructions | When the tool connects to Board | What Board is and which tools read and save a handoff. No rules. |
| Tool descriptions | When the tool connects to Board | What each tool does and what the stages mean. No rules. |
| The card | When the agent reads it | Task, dependencies, comments, links and the latest checkpoint |
| Refusals | When a write is refused | The reason and the possible next step |

Rules live only in pins. A user who turns every pin off gets no hidden rules from the other texts.

## 7. Gaps

| ID | Gap | Effect today |
| --- | --- | --- |
| GAP-01 | Nobody notices a merge that happens outside an agent session. | The card stays in `in_review` until someone asks. The `stale` pin helps to find it. Watching pull requests is outside Board. |
| GAP-02 | Sessions that share one identity look the same to Board. | Two sessions can work on one card. The card shows its last update and checkpoint, but no lock. |
| GAP-03 | A session can end without warning. | The last saved checkpoint is all that remains. |
| GAP-04 | A person can move any card on the Vikunja page. | Board's refusals do not apply there. On reads Board reports only a done column that disagrees with Vikunja's own completion flag. |
