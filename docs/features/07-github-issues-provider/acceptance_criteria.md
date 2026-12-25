---
id: feature.github-issues-provider.acceptance_criteria
type: acceptance_criteria
feature: github-issues-provider
status: in_review # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-25
---

# GitHub Issues provider — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavior of the GitHub Issues provider. Discussions and approvals are recorded in the [PRD](prd.md).

> The general card, parent, handoff, access and list scenarios of [feature 01](../01-core-board-and-mcp/acceptance_criteria.md) also apply, through GH-100. Failures that GitHub cannot produce on request are tested with a stand-in server. The guide scenarios of Group H are read in the guides.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GH-01` | `FR-01` | Happy Path | Connect with one command | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-02` | `FR-01` | Happy Path | Offer GitHub in the guide | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-03` | `FR-01` | Happy Path | Read access by default | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-04` | `FR-01` | Happy Path | Explain the token first | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-05` | `FR-01` | Edge Case | Ignore other GitHub tokens | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-06` | `FR-01` | Happy Path | Say who can read the cards | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-07` | `FR-01` | Error Handling | Repository not reachable | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-08` | `FR-01` | Error Handling | Keep the previous board on failure | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-09` | `FR-01` | Error Handling | Issues turned off | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-10` | `FR-01` | Happy Path | Update a saved connection | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-11` | `FR-01` | Edge Case | Show a changed account | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-12` | `FR-01` | Error Handling | Token rejected | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-13` | `FR-01` | Edge Case | Suggest a valid project key | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-14` | `FR-01` | Happy Path | Report the connection | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-15` | `FR-01` | Happy Path | Diagnose without changes | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-16` | `FR-02` | Error Handling | Refuse a public repository | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-17` | `FR-02` | Error Handling | Refuse an internal repository | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-18` | `FR-02` | Error Handling | Stop writing after a visibility change | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-19` | `FR-02` | Edge Case | Check once per operation | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-20` | `FR-02` | Error Handling | Check again after a confirmation | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-21` | `FR-02` | Error Handling | Refuse a read of an unconfirmed repository | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-22` | `FR-02` | Edge Case | Keep reading after a visibility change | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-23` | `FR-02` | Error Handling | Doctor fails for a public repository | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-24` | `FR-02` | Error Handling | Refuse when privacy cannot be checked | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-25` | `FR-02` | Error Handling | Refuse a different repository | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-26` | `FR-02` | Error Handling | Do not follow a rename | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-27` | `FR-03` | Happy Path | Create and read a card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-28` | `FR-03` | Happy Path | Keep text unchanged | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-29` | `FR-03` | Edge Case | Read a card saved in the web editor | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-30` | `FR-03` | Happy Path | Show a person's issue | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-31` | `FR-03` | Edge Case | Leave pull requests out of lists | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-32` | `FR-03` | Error Handling | Refuse a pull request key | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-33` | `FR-03` | Edge Case | Unset priority | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-34` | `FR-03` | Edge Case | Conflicting priorities | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-35` | `FR-03` | Edge Case | Repair a priority | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-36` | `FR-03` | Happy Path | Default priority | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-37` | `FR-03` | Edge Case | Hide Board's labels | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-38` | `FR-03` | Error Handling | Refuse Board's labels as input | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-39` | `FR-03` | Edge Case | Keep Board's labels on an edit | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-40` | `FR-03` | Happy Path | Replace the labels | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-41` | `FR-03` | Error Handling | Refuse a long label | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-42` | `FR-03` | Error Handling | Never shorten a list silently | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-43` | `FR-03` | Edge Case | Count beyond the first page | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-44` | `FR-03` | Edge Case | Ask for relations only where they exist | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-45` | `FR-03` | Edge Case | Protect a damaged block | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-46` | `FR-04` | Happy Path | Move a card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-47` | `FR-04` | Happy Path | Finish a card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-48` | `FR-04` | Happy Path | Cancel a card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-49` | `FR-04` | Happy Path | Reopen a card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-50` | `FR-04` | Happy Path | Accept a close on GitHub | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-51` | `FR-04` | Edge Case | Reopened on GitHub | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-52` | `FR-04` | Edge Case | Closed without a reason | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-53` | `FR-04` | Edge Case | Closed as a duplicate | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-54` | `FR-04` | Edge Case | No stage label | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-55` | `FR-04` | Edge Case | Several stage labels | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-56` | `FR-04` | Edge Case | Done label on an open issue | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-57` | `FR-04` | Edge Case | Repair several stage labels | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-58` | `FR-04` | Error Handling | Protect active work with several labels | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-59` | `FR-04` | Happy Path | Create missing labels after confirmation | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-60` | `FR-04` | Happy Path | Confirm labels in a script | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-61` | `FR-04` | Error Handling | Script without confirmation | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-62` | `FR-04` | Edge Case | Create no labels with read access | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-63` | `FR-04` | Edge Case | Create no labels in a preview | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-64` | `FR-04` | Error Handling | Label creation fails partway | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-65` | `FR-04` | Edge Case | Resume label creation | `Verified` | [connect](../../../tests/github-connect.test.ts) |
| `GH-66` | `FR-05` | Happy Path | Add a dependency | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-67` | `FR-05` | Happy Path | Read a dependency made on GitHub | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-68` | `FR-05` | Happy Path | Remove a dependency | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-69` | `FR-05` | Error Handling | Refuse a blocked start | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-70` | `FR-05` | Edge Case | A cancelled dependency still blocks | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-71` | `FR-05` | Happy Path | Attach a card to a parent | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-72` | `FR-05` | Edge Case | An ordinary parent set on GitHub | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-73` | `FR-05` | Error Handling | A blocker in another repository | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-74` | `FR-05` | Error Handling | A cancelled blocker in another repository | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-75` | `FR-05` | Error Handling | A blocker the token cannot read | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-76` | `FR-05` | Error Handling | Finishing with a hidden blocker | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-77` | `FR-05` | Edge Case | Warn about a hidden blocker | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-78` | `FR-05` | Edge Case | Never mistake another repository's issue for a card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-79` | `FR-05` | Edge Case | A parent in another repository | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-103` | `FR-05` | Error Handling | Refuse a cycle made on GitHub | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-104` | `FR-05` | Error Handling | A card above the parent is in another repository | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-105` | `FR-05` | Error Handling | A card above the parent cannot be read | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-80` | `FR-06` | Happy Path | Resume from a checkpoint | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-81` | `FR-06` | Edge Case | Read a checkpoint saved in the web editor | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-82` | `FR-06` | Happy Path | Sign a comment | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-83` | `FR-06` | Happy Path | Start a card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-84` | `FR-06` | Error Handling | Refuse a competing start | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-85` | `FR-06` | Happy Path | Release a card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-86` | `FR-06` | Error Handling | Refuse unclear ownership | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-87` | `FR-06` | Error Handling | Refuse an impossible transfer | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-88` | `FR-06` | Error Handling | Refuse a stale edit | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-89` | `FR-06` | Error Handling | Report a result that differs | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-90` | `FR-06` | Edge Case | Take over a card without an owner | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-91` | `FR-07` | Error Handling | Report a request limit | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-92` | `FR-07` | Error Handling | Do not retry at the limit | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-93` | `FR-07` | Error Handling | Report an uncertain write | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-94` | `FR-07` | Error Handling | Report a partly created card | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-95` | `FR-07` | Error Handling | Token cannot write | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-106` | `FR-07` | Error Handling | A saved change cannot be read back | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-96` | `FR-08` | Happy Path | List one project | `Verified` | [provider](../../../tests/github-provider.test.ts) |
| `GH-97` | `FR-08` | Happy Path | Find the recommended layout | `Verified` | [guide](../../guide.md#connect-github-issues) |
| `GH-98` | `FR-08` | Happy Path | Find how to separate a project | `Verified` | [guide](../../guide.md#several-projects-in-one-repository) |
| `GH-99` | `FR-08` | Happy Path | Find out how to back up | `Verified` | [backups](../../backups.md#github-issues) |
| `GH-100` | `FR-09` | Happy Path | Pass the shared suite | `Verified` | [shared suite](../../../tests/shared-card-suite.test.ts), run on a real private repository on 2026-12-25 |
| `GH-101` | `FR-09` | Happy Path | Keep the same tools | `Verified` | [MCP](../../../tests/mcp-providers.test.ts) |
| `GH-102` | `FR-09` | Happy Path | Keep the same commands | `Verified` | [connect](../../../tests/github-connect.test.ts) |

---

## 2. Detailed BDD Scenarios

### Group A: Connect

#### Scenario GH-01: Connect with one command
- **GIVEN:** A private repository with issues turned on and a working token in `FABER_BOARD_GITHUB_TOKEN`
- **WHEN:** The developer runs `faber-board init --provider github --repo owner/name`
- **THEN:** A `github` profile for this repository is active

#### Scenario GH-02: Offer GitHub in the guide
- **GIVEN:** No connection is saved
- **WHEN:** The guided setup opens
- **THEN:** GitHub Issues is one of the providers to choose

#### Scenario GH-03: Read access by default
- **GIVEN:** A working token
- **WHEN:** The developer connects without choosing an access
- **THEN:** The profile has read access

#### Scenario GH-04: Explain the token first
- **GIVEN:** The developer chose GitHub Issues in the guide
- **WHEN:** The token prompt appears
- **THEN:** The text above it recommends a fine-grained token for one repository with only the Issues permission

#### Scenario GH-05: Ignore other GitHub tokens
- **GIVEN:** `GITHUB_TOKEN` is set and `FABER_BOARD_GITHUB_TOKEN` is not
- **WHEN:** A script connects a repository
- **THEN:** Setup stops and asks for `FABER_BOARD_GITHUB_TOKEN`

#### Scenario GH-06: Say who can read the cards
- **GIVEN:** The guide has checked a private repository
- **WHEN:** The confirmation appears
- **THEN:** It says that everyone with access to the repository can read the cards

#### Scenario GH-07: Repository not reachable
- **GIVEN:** A repository name that the token cannot see
- **WHEN:** The developer connects it
- **THEN:** The message names both causes: the repository does not exist or the token has no access

#### Scenario GH-08: Keep the previous board on failure
- **GIVEN:** Another board is active
- **WHEN:** Connecting a repository fails
- **THEN:** The other board is still active

#### Scenario GH-09: Issues turned off
- **GIVEN:** A private repository with issues turned off
- **WHEN:** The developer connects it
- **THEN:** Setup stops and says how to turn issues on

#### Scenario GH-10: Update a saved connection
- **GIVEN:** A saved GitHub connection
- **WHEN:** The developer replaces its token in the guide
- **THEN:** The repository, access and project key are unchanged

#### Scenario GH-11: Show a changed account
- **GIVEN:** A saved GitHub connection
- **WHEN:** The developer replaces the token with one of another account
- **THEN:** The review shows the old and the new account

#### Scenario GH-12: Token rejected
- **GIVEN:** A token that has expired
- **WHEN:** The developer connects a repository
- **THEN:** The message says that GitHub rejected the token

#### Scenario GH-13: Suggest a valid project key
- **GIVEN:** A repository whose name is not a valid project key
- **WHEN:** The guide suggests a project key
- **THEN:** The suggestion is accepted without a change

#### Scenario GH-14: Report the connection
- **GIVEN:** A healthy connection
- **WHEN:** The developer runs `faber-board doctor`
- **THEN:** The report names the repository, its visibility and the account

#### Scenario GH-15: Diagnose without changes
- **GIVEN:** A connected repository without the label `stage:ideas`
- **WHEN:** The developer runs `faber-board doctor`
- **THEN:** The report names the missing label and the label is still missing on GitHub

### Group B: Private only

#### Scenario GH-16: Refuse a public repository
- **GIVEN:** A public repository
- **WHEN:** The developer connects it
- **THEN:** Setup refuses and saves no connection

#### Scenario GH-17: Refuse an internal repository
- **GIVEN:** A repository that is visible to a whole organization
- **WHEN:** The developer connects it
- **THEN:** Setup refuses and saves no connection

#### Scenario GH-18: Stop writing after a visibility change
- **GIVEN:** A running MCP session has already written a card, and the repository then became public
- **WHEN:** The agent adds a comment
- **THEN:** The comment is refused and does not appear on GitHub

#### Scenario GH-19: Check once per operation
- **GIVEN:** A move that needs several requests to GitHub
- **WHEN:** A caller moves the card
- **THEN:** Board asks GitHub for the repository's visibility once

#### Scenario GH-20: Check again after a confirmation
- **GIVEN:** A transfer waits for confirmation, and the repository becomes public in the meantime
- **WHEN:** The developer confirms the transfer
- **THEN:** The transfer is refused and the owner is unchanged

#### Scenario GH-21: Refuse a read of an unconfirmed repository
- **GIVEN:** GitHub does not answer the check of the repository
- **WHEN:** A caller shows a card
- **THEN:** The read is refused

#### Scenario GH-22: Keep reading after a visibility change
- **GIVEN:** The connected repository became public
- **WHEN:** A caller shows a card
- **THEN:** The card is returned with a warning that the repository is not private

#### Scenario GH-23: Doctor fails for a public repository
- **GIVEN:** The connected repository became public
- **WHEN:** The developer runs `faber-board doctor`
- **THEN:** The visibility check is reported as failed

#### Scenario GH-24: Refuse when privacy cannot be checked
- **GIVEN:** GitHub does not answer the visibility check
- **WHEN:** A caller edits a card
- **THEN:** The edit is refused and the card is unchanged

#### Scenario GH-25: Refuse a different repository
- **GIVEN:** The saved name now belongs to another private repository
- **WHEN:** A caller lists cards
- **THEN:** The list is refused and the message says that the repository changed

#### Scenario GH-26: Do not follow a rename
- **GIVEN:** The connected repository was renamed
- **WHEN:** A caller lists cards
- **THEN:** The list is refused and the message asks the developer to update the connection

### Group C: Cards

#### Scenario GH-27: Create and read a card
- **GIVEN:** A profile with write access
- **WHEN:** A caller creates a card with a title, description, priority and dates and shows it
- **THEN:** All values are returned as they were given

#### Scenario GH-28: Keep text unchanged
- **GIVEN:** A description with Markdown, HTML tags and blank lines
- **WHEN:** A caller creates the card and shows it
- **THEN:** The description is the same text

#### Scenario GH-29: Read a card saved in the web editor
- **GIVEN:** A card with a due date whose description was saved again in GitHub's web editor with Windows line endings
- **WHEN:** A caller shows the card
- **THEN:** The due date is returned without a warning

#### Scenario GH-30: Show a person's issue
- **GIVEN:** A person created an issue on GitHub without a description
- **WHEN:** A caller shows the card
- **THEN:** The card has the issue's title and an empty description

#### Scenario GH-31: Leave pull requests out of lists
- **GIVEN:** The repository has two issues and one pull request
- **WHEN:** A caller lists all cards
- **THEN:** The list and its total have two cards

#### Scenario GH-32: Refuse a pull request key
- **GIVEN:** Number 7 is a pull request
- **WHEN:** A caller edits the card with number 7
- **THEN:** The caller is told that there is no such card and the pull request is unchanged

#### Scenario GH-33: Unset priority
- **GIVEN:** An issue without a priority label
- **WHEN:** A caller shows the card
- **THEN:** The priority is unset

#### Scenario GH-34: Conflicting priorities
- **GIVEN:** An issue with `priority:1` and `priority:4`
- **WHEN:** A caller shows the card
- **THEN:** The priority is unset and a warning names both labels

#### Scenario GH-35: Repair a priority
- **GIVEN:** An issue with `priority:1` and `priority:4`
- **WHEN:** A caller sets priority 2
- **THEN:** The only priority label is `priority:2`

#### Scenario GH-36: Default priority
- **GIVEN:** A repository set up with write access
- **WHEN:** A caller creates a card without a priority
- **THEN:** The card has priority 3

#### Scenario GH-37: Hide Board's labels
- **GIVEN:** A card with `bug`, `stage:ready` and `priority:2`
- **WHEN:** A caller shows the card
- **THEN:** Its labels are only `bug`

#### Scenario GH-38: Refuse Board's labels as input
- **GIVEN:** A card in `ready`
- **WHEN:** A caller adds the label `Stage:in_progress`
- **THEN:** The edit is refused and the card is still in `ready`

#### Scenario GH-39: Keep Board's labels on an edit
- **GIVEN:** A card in `ready` with priority 2 and the label `bug`
- **WHEN:** A caller replaces the labels with `docs`
- **THEN:** The card is still in `ready` with priority 2

#### Scenario GH-40: Replace the labels
- **GIVEN:** A card with the label `bug`
- **WHEN:** A caller replaces the labels with `docs`
- **THEN:** The only card label is `docs`

#### Scenario GH-41: Refuse a long label
- **GIVEN:** A label of 51 characters
- **WHEN:** A caller creates a card with it
- **THEN:** The request is refused and no issue is created

#### Scenario GH-42: Never shorten a list silently
- **GIVEN:** GitHub fails while the second page of issues is read
- **WHEN:** A caller lists cards
- **THEN:** The list fails with a message

#### Scenario GH-43: Count beyond the first page
- **GIVEN:** The 100 newest numbers are pull requests, and 60 older issues are cards
- **WHEN:** A caller lists cards with the default limit
- **THEN:** The result has 50 cards, a total of 60 and the offset 50 to continue

#### Scenario GH-44: Ask for relations only where they exist
- **GIVEN:** 100 cards, one of which has a dependency
- **WHEN:** A caller lists all cards
- **THEN:** Board does not ask GitHub for the dependencies of the other 99 cards

#### Scenario GH-45: Protect a damaged block
- **GIVEN:** A card with a damaged `faber-board` block
- **WHEN:** A caller sets its due date
- **THEN:** The edit is refused and the description is unchanged

### Group D: Stages

#### Scenario GH-46: Move a card
- **GIVEN:** A card in `backlog`
- **WHEN:** A caller moves it to `ready`
- **THEN:** `stage:ready` is its only stage label

#### Scenario GH-47: Finish a card
- **GIVEN:** A card in `in_review`
- **WHEN:** A caller moves it to `done`
- **THEN:** The issue is closed as completed and has no stage label

#### Scenario GH-48: Cancel a card
- **GIVEN:** A card in `backlog`
- **WHEN:** A caller moves it to `cancelled`
- **THEN:** The issue is closed as not planned and has no stage label

#### Scenario GH-49: Reopen a card
- **GIVEN:** A card in `done`
- **WHEN:** A caller moves it to `backlog`
- **THEN:** The issue is open with the label `stage:backlog`

#### Scenario GH-50: Accept a close on GitHub
- **GIVEN:** An issue with `stage:in_review` was closed by a merged pull request
- **WHEN:** A caller shows the card
- **THEN:** Its stage is `done`

#### Scenario GH-51: Reopened on GitHub
- **GIVEN:** An issue with `stage:in_progress` was closed and reopened on GitHub
- **WHEN:** A caller shows the card
- **THEN:** Its stage is `in_progress`

#### Scenario GH-52: Closed without a reason
- **GIVEN:** An old closed issue without a close reason
- **WHEN:** A caller shows the card
- **THEN:** Its stage is `done`

#### Scenario GH-53: Closed as a duplicate
- **GIVEN:** An issue closed as a duplicate
- **WHEN:** A caller shows the card
- **THEN:** Its stage is `cancelled`

#### Scenario GH-54: No stage label
- **GIVEN:** An open issue without a stage label
- **WHEN:** A caller lists `unmapped` cards
- **THEN:** The card is in the list

#### Scenario GH-55: Several stage labels
- **GIVEN:** An open issue with `stage:ready` and `stage:in_review`
- **WHEN:** A caller shows the card
- **THEN:** It has no stage and a warning names both labels

#### Scenario GH-56: Done label on an open issue
- **GIVEN:** An open issue with only the label `stage:done`
- **WHEN:** A caller shows the card
- **THEN:** It has no stage

#### Scenario GH-57: Repair several stage labels
- **GIVEN:** An open issue with `stage:ready` and `stage:in_review`
- **WHEN:** A caller moves it to `backlog`
- **THEN:** `stage:backlog` is its only stage label

#### Scenario GH-58: Protect active work with several labels
- **GIVEN:** An issue with `stage:ready` and `stage:in_progress`, assigned to another account
- **WHEN:** A caller moves it to `backlog`
- **THEN:** The move is refused and the labels are unchanged

#### Scenario GH-59: Create missing labels after confirmation
- **GIVEN:** A repository without labels and a token that can write
- **WHEN:** The developer confirms a setup with write access
- **THEN:** The seven stage labels and five priority labels exist

#### Scenario GH-60: Confirm labels in a script
- **GIVEN:** A repository without stage labels and a token that can write
- **WHEN:** A script sets up write access with `--yes`
- **THEN:** The connection is active and no label is missing

#### Scenario GH-61: Script without confirmation
- **GIVEN:** A repository without stage labels
- **WHEN:** A script sets up write access without `--yes`
- **THEN:** Setup stops, names the missing labels and creates none

#### Scenario GH-62: Create no labels with read access
- **GIVEN:** A repository without stage labels
- **WHEN:** The developer completes a setup with read access
- **THEN:** The repository has no new label and setup names the missing ones

#### Scenario GH-63: Create no labels in a preview
- **GIVEN:** A repository without stage labels
- **WHEN:** The developer runs the setup with `--preview`
- **THEN:** The repository has no new label

#### Scenario GH-64: Label creation fails partway
- **GIVEN:** GitHub rejects the fourth stage label
- **WHEN:** The developer confirms a setup with write access
- **THEN:** The connection is not activated

#### Scenario GH-65: Resume label creation
- **GIVEN:** An earlier setup created three of the labels and failed
- **WHEN:** The developer repeats the setup and confirms
- **THEN:** Every label exists once

### Group E: Dependencies and parents

#### Scenario GH-66: Add a dependency
- **GIVEN:** Two cards without a relation
- **WHEN:** A caller makes the first depend on the second
- **THEN:** GitHub shows the first issue as blocked by the second

#### Scenario GH-67: Read a dependency made on GitHub
- **GIVEN:** A person marked issue 5 as blocked by issue 4
- **WHEN:** A caller shows card 5
- **THEN:** Its dependencies name card 4

#### Scenario GH-68: Remove a dependency
- **GIVEN:** Card 5 depends on card 4
- **WHEN:** A caller removes the dependency
- **THEN:** GitHub no longer shows issue 5 as blocked

#### Scenario GH-69: Refuse a blocked start
- **GIVEN:** Card 5 depends on card 4, which is open
- **WHEN:** A caller moves card 5 to `in_progress`
- **THEN:** The move is refused and names card 4

#### Scenario GH-70: A cancelled dependency still blocks
- **GIVEN:** Card 5 depends on card 4, which was closed as not planned
- **WHEN:** A caller moves card 5 to `in_progress`
- **THEN:** The move is refused and names card 4

#### Scenario GH-71: Attach a card to a parent
- **GIVEN:** Two ordinary cards without a relation
- **WHEN:** A caller sets the first as the parent of the second
- **THEN:** GitHub shows the second issue as a sub-issue of the first

#### Scenario GH-72: An ordinary parent set on GitHub
- **GIVEN:** A person made issue 5 a sub-issue of the ordinary issue 4 on GitHub
- **WHEN:** A caller shows card 5
- **THEN:** Card 4 is its parent and there is no warning

#### Scenario GH-73: A blocker in another repository
- **GIVEN:** Card 5 is blocked by an open issue of another repository
- **WHEN:** A caller moves card 5 to `in_progress`
- **THEN:** The move is refused and names the other repository's issue

#### Scenario GH-74: A cancelled blocker in another repository
- **GIVEN:** Card 5 is blocked by an issue of another repository that was closed as not planned
- **WHEN:** A caller moves card 5 to `done`
- **THEN:** The move is refused and names the other repository's issue

#### Scenario GH-75: A blocker the token cannot read
- **GIVEN:** Card 5 has a blocker in a repository that the token cannot read
- **WHEN:** A caller moves card 5 to `in_progress`
- **THEN:** The move is refused and the message asks to resolve or remove the hidden blocker on GitHub

#### Scenario GH-76: Finishing with a hidden blocker
- **GIVEN:** Card 5 has a blocker in a repository that the token cannot read
- **WHEN:** A caller moves card 5 to `done`
- **THEN:** The move is refused and the message asks to resolve or remove the hidden blocker on GitHub

#### Scenario GH-77: Warn about a hidden blocker
- **GIVEN:** Card 5 has a blocker in a repository that the token cannot read
- **WHEN:** A caller shows card 5
- **THEN:** A warning says that a blocker cannot be read

#### Scenario GH-78: Never mistake another repository's issue for a card
- **GIVEN:** Card 5 is blocked by issue 4 of another repository, and this board has its own card 4
- **WHEN:** A caller shows card 5
- **THEN:** Its dependencies do not name card 4

#### Scenario GH-79: A parent in another repository
- **GIVEN:** The parent of issue 5 is in another repository
- **WHEN:** A caller shows card 5
- **THEN:** It has no parent and a warning names the other issue

#### Scenario GH-103: Refuse a cycle made on GitHub
- **GIVEN:** A person made issue 5 a sub-issue of issue 4 on GitHub
- **WHEN:** A caller sets card 5 as the parent of card 4
- **THEN:** The change is refused, names both cards and nothing is written

#### Scenario GH-104: A card above the parent is in another repository
- **GIVEN:** The parent of issue 5 is in another repository
- **WHEN:** A caller sets card 5 as the parent of the existing card 6
- **THEN:** The change is refused, names the other issue and nothing is written

#### Scenario GH-105: A card above the parent cannot be read
- **GIVEN:** Issue 5 is a sub-issue of issue 4, and GitHub does not return issue 4
- **WHEN:** A caller sets card 5 as the parent of card 6
- **THEN:** The change is refused, names card 4 and nothing is written

### Group F: Comments and ownership

#### Scenario GH-80: Resume from a checkpoint
- **GIVEN:** A session left a checkpoint on a card
- **WHEN:** A new session shows the card
- **THEN:** The checkpoint is returned with its author and time

#### Scenario GH-81: Read a checkpoint saved in the web editor
- **GIVEN:** A checkpoint comment was saved again in GitHub's web editor with Windows line endings
- **WHEN:** A new session shows the card
- **THEN:** The checkpoint is returned as valid

#### Scenario GH-82: Sign a comment
- **GIVEN:** An agent states its model
- **WHEN:** It adds a comment through MCP
- **THEN:** The comment on GitHub starts with the agent's signature

#### Scenario GH-83: Start a card
- **GIVEN:** An unassigned card in `ready` without dependencies
- **WHEN:** A caller moves it to `in_progress`
- **THEN:** The issue is assigned to the token's account

#### Scenario GH-84: Refuse a competing start
- **GIVEN:** A card in `ready` is assigned to another account
- **WHEN:** A caller moves it to `in_progress`
- **THEN:** The move is refused and the assignee is unchanged

#### Scenario GH-85: Release a card
- **GIVEN:** A card in progress is assigned only to the token's account
- **WHEN:** A caller moves it to `in_review`
- **THEN:** The issue has no assignee

#### Scenario GH-86: Refuse unclear ownership
- **GIVEN:** A card in progress is assigned to the token's account and to a second account
- **WHEN:** A caller moves it to `in_review`
- **THEN:** The move is refused and names both accounts

#### Scenario GH-87: Refuse an impossible transfer
- **GIVEN:** A proposed owner without access to the repository
- **WHEN:** The developer transfers an active card to that account
- **THEN:** The transfer is refused and the owner is unchanged

#### Scenario GH-88: Refuse a stale edit
- **GIVEN:** A card changed on GitHub more than a second after it was read
- **WHEN:** A caller edits it with the version it read
- **THEN:** The edit is refused

#### Scenario GH-89: Report a result that differs
- **GIVEN:** A person changes the stage label on GitHub right after Board's write
- **WHEN:** Board checks the card and sees the other stage
- **THEN:** The result reports a conflict

#### Scenario GH-90: Take over a card without an owner
- **GIVEN:** A card in progress has no assignee and no open dependency
- **WHEN:** A caller moves it to `in_progress`
- **THEN:** The issue is assigned to the token's account

### Group G: Limits and failures

#### Scenario GH-91: Report a request limit
- **GIVEN:** GitHub refuses requests because the limit is used up, and gives the time when it resets
- **WHEN:** A caller lists cards
- **THEN:** The message reports the limit, not an access problem, and says when to try again

#### Scenario GH-92: Do not retry at the limit
- **GIVEN:** GitHub answers a comment with a request limit
- **WHEN:** The call ends
- **THEN:** Board sent the comment only once

#### Scenario GH-93: Report an uncertain write
- **GIVEN:** The connection breaks after a new card was sent
- **WHEN:** The call ends
- **THEN:** The result is reported as uncertain and the card was sent only once

#### Scenario GH-94: Report a partly created card
- **GIVEN:** GitHub creates the issue and then rejects its parent relation
- **WHEN:** A caller creates a card with a parent
- **THEN:** The message gives the key of the new card and says that the parent is missing

#### Scenario GH-95: Token cannot write
- **GIVEN:** A write profile whose token can only read issues
- **WHEN:** A caller edits a card
- **THEN:** The message names the missing permission and the card is unchanged

#### Scenario GH-106: A saved change cannot be read back
- **GIVEN:** GitHub saved a change and then fails to return the card
- **WHEN:** The call ends
- **THEN:** The message says that the change was saved and asks to read the card before trying again

### Group H: Guides and qualification

#### Scenario GH-96: List one project
- **GIVEN:** A repository with cards labelled `project:alpha` and `project:beta`
- **WHEN:** A caller lists cards with the label `project:alpha`
- **THEN:** Only the cards of that project are returned

#### Scenario GH-97: Find the recommended layout
- **GIVEN:** A developer with several projects has only the user guide
- **WHEN:** The developer reads the GitHub section
- **THEN:** It explains one private repository with a label per project

#### Scenario GH-98: Find how to separate a project
- **GIVEN:** A developer has one project that needs separate access
- **WHEN:** The developer reads the GitHub section of the user guide
- **THEN:** It explains a second private repository with its own profile

#### Scenario GH-99: Find out how to back up
- **GIVEN:** A developer uses GitHub Issues
- **WHEN:** The developer reads the backup guide
- **THEN:** It says that a clone does not contain issues and how to export them

#### Scenario GH-100: Pass the shared suite
- **GIVEN:** A private test repository with cards of an earlier run and a fine-grained token with only the Issues permission
- **WHEN:** The shared card suite runs against it
- **THEN:** Every shared scenario that applies to fixed stages passes

#### Scenario GH-101: Keep the same tools
- **GIVEN:** A client is connected to a GitHub board
- **WHEN:** It lists the MCP tools
- **THEN:** The tools are the same as on a Local SQLite board

#### Scenario GH-102: Keep the same commands
- **GIVEN:** The new release is installed
- **WHEN:** The developer reads `faber-board --help`
- **THEN:** It lists no card command that is specific to GitHub
