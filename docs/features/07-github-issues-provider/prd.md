---
id: feature.github-issues-provider.prd
type: prd
feature: github-issues-provider
status: in_review # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-25
---

# GitHub Issues provider — Product Requirements Document (PRD)

> **Purpose:** Defines how a private GitHub repository serves as a personal board. Scenarios are in [acceptance_criteria.md](acceptance_criteria.md). The card, access, handoff and list rules of [feature 01](../01-core-board-and-mcp/prd.md) apply unless this document says otherwise.

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Connect one existing private repository** | After `v0.1` | `P0 (Must Have)` | Developer using the CLI | `Implemented` |
| **Everyday cards, parents and handoff on GitHub Issues** | After `v0.1` | `P0 (Must Have)` | Developer and connected agents | `Implemented` |
| **Keep the board private** | After `v0.1` | `P0 (Must Have)` | Developer | `Implemented` |
| **Cards of several projects in one repository** | After `v0.1` | `P1 (Should Have)` | Developer | `Implemented` |

### Checked Concerns

None.

---

## 2. Problem Statement & Value

### 2.1 Problem

Local SQLite has no web page and stays on one computer. Vikunja has a page but needs a server. Many developers already have a GitHub account and want to see their cards in a browser and use them from several computers without running anything.

### 2.2 Expected Outcome

The developer connects one private repository. "Work on card 13" then works as it does on the other providers, and every card can be read on GitHub.

---

## 3. Explicit Non-Goals

- **NG-01:** No public or organization-wide visible (internal) repositories, and no option to allow them.
- **NG-02:** No creation, renaming, visibility change or deletion of a repository.
- **NG-03:** No GitHub Projects boards.
- **NG-04:** No GitHub Enterprise Server. Only github.com.
- **NG-05:** No merging of issues from several repositories into one board.
- **NG-06:** No moving of cards between providers.
- **NG-07:** No webhooks or background synchronization.
- **NG-08:** No use of GitHub milestones, issue types, issue fields or the preview issue status.

---

## 4. Functional Requirements

### FR-01: Connect a repository

- Offer GitHub Issues next to Local SQLite and Vikunja in the guided setup, and as `faber-board init --provider github --repo owner/name` in scripts. The suggested profile name is `github`. From the release of this feature, the first screen has three choices. This replaces the two choices in feature 01 FR-03 and its scenario AC-194, which are updated together with the code.
- Before asking for the token, explain where to create one. Recommend a fine-grained token that is limited to this one repository and has only the Issues permission, read or read and write. Never recommend a classic token.
- Read the token from a hidden prompt or from `FABER_BOARD_GITHUB_TOKEN`. Never use another GitHub token found on the computer. The token storage and secrecy rules of feature 01 apply, including where private storage is unsupported.
- Setup checks the repository, its visibility, that issues are turned on, and the account of the token. It creates no issue. Access is read by default.
- Card keys are the project key and the issue number, for example `BOARD-13`. Setup suggests a valid project key made from the repository name.
- The confirmation says that everyone with access to the repository can read the cards.
- A saved GitHub connection can be updated in the guide as a saved Vikunja connection can: token, repository, access and project key. When a new token belongs to another account, the review shows both accounts, because the account owns the active work.
- `faber-board doctor` reports the repository, its visibility, the account, missing stage and priority labels and unmapped cards, and changes nothing.

### FR-02: Private repositories only

- Setup refuses a repository that is not private.
- Before every write, Board checks on GitHub that the repository is still private and is the same repository that was connected. If either check fails or cannot be done, nothing is written. One card operation needs one check, even when it sends several requests. The result is not reused for a later operation. When a person must confirm first, as in a transfer, showing the card and writing the change are two operations: one check before the card is shown and one after the confirmation.
- If the same repository is no longer private, reads still work and carry a warning, so the developer can reach the cards. Doctor reports a failure.
- If the address now leads to a different repository, reads and writes are both refused and doctor reports a failure. The same holds when Board cannot confirm which repository it is. Board does not follow a redirect. After a rename, the message asks the developer to update the connection.

### FR-03: Cards

- Every issue in the repository is a card. A pull request is never a card in any operation, although GitHub numbers it with the issues.
- Title, description, labels and comments use the native fields. Text is stored and returned as it was written, without conversion. The Windows line endings that GitHub's web editor saves are read as normal line breaks, also in the `faber-board` block, checkpoints and signatures. An empty description is valid.
- Priority is a label from `priority:1` to `priority:5`. No such label means unset. Several of them mean unset with a warning, and setting a priority leaves only the new one.
- Start date, due date, epic type, model and effort hints, typed links and the creator signature are kept in the visible `faber-board` block at the end of the description, under the rules of feature 01 FR-02.
- Labels that start with `stage:` or `priority:`, in any letter case, belong to Board. They are not shown as card labels, are refused as label input, and stay when other labels are edited.
- Before a write, Board reads the current card and sends only what the request changes. Afterwards it compares the card with the intended result. A difference is reported as a conflict and not repaired automatically. GitHub cannot refuse a write because of a simultaneous change, so a label or assignee that someone changes at the same moment can be lost. The guide says so.
- A label longer than GitHub's limit of 50 characters is refused before anything is written.
- The total of a list counts every matching card in the repository, open and closed, however many issues and pull requests GitHub has. If Board cannot read them all, the list fails with a message. Reading a list asks GitHub for the relations of a card only when GitHub reports that the card has some.

### FR-04: Stages

- The stage of an open issue is one label: `stage:ideas`, `stage:backlog`, `stage:ready`, `stage:in_progress`, `stage:in_review`, `stage:waiting_human` or `stage:waiting_release`. The names are fixed.
- A closed issue is `done` when it was closed as completed or without a reason. It is `cancelled` when it was closed as not planned or as a duplicate. The closed state wins over any stage label.
- Closing an issue on GitHub, by hand or through a merged pull request, has the same meaning as closing it with Board. A closed card is not active work, whatever label or assignee it still has. If someone reopens it on GitHub, its label and assignee count again as they are.
- An open issue without a stage label is unmapped. An open issue with several stage labels is unmapped and has a warning that names them. Any other label that starts with `stage:`, including `stage:done` and `stage:cancelled`, gives an open issue no stage and counts as a conflict next to a valid one. Moving the card removes every stage label except the new one. While one of the labels is `stage:in_progress`, the ownership rules for active work apply.
- A move sets the stage label, the open or closed state and the ownership of the card together, and is checked afterwards. When Board closes a card, it removes the stage label. When it reopens a card, it sets the label of the new stage.
- Setup with write access creates the missing stage and priority labels after the developer confirms them. In a script, `--yes` is the confirmation. Without it, a setup that needs new labels stops and changes nothing. A preview or a setup with read access creates none and names the missing ones. Existing labels keep their color and description. If a label is missing later, Board never reports a stage or priority as set unless the card has it.

### FR-05: Dependencies and parents

- Dependencies are GitHub's own "blocked by" relations. The parent of a card is GitHub's own parent issue. Both can be seen and changed on GitHub.
- The rules of feature 01 FR-09 for parents, cycles and progress apply: any card of the board can be the parent of other cards. An issue has at most one parent on GitHub, so the rules for several parents do not arise. GitHub has its own limits for the depth and the number of sub-issues. When it refuses a relation, Board reports that and does not claim success.
- When an existing card gets a parent and an issue above that parent is in another repository, Board cannot rule out a cycle and refuses the change.
- An issue of another repository is never shown as a card of this board. As a blocker it counts as resolved only when it was closed as completed or without a reason. Until then it blocks the start and the move to `done`, and the message names it. As a parent or child it only causes a warning.
- When GitHub reports more blockers than the token can read, reads carry a warning. The start and the move to `done` are refused, and the message asks the developer to resolve or remove the hidden blocker on GitHub.
- If the live test (OQ-01) shows that the recommended token cannot use these relations or cannot detect hidden blockers, this requirement and its scenarios are revised, reviewed and approved again before any code is written. The planned alternative keeps the relations in the `faber-board` block. A classic token is not an alternative.

### FR-06: Comments, handoff and ownership

- Comments and checkpoints are issue comments. A checkpoint carries the reserved marker of feature 01, and an agent signature is shown at the top.
- The GitHub account of the token owns active work. Agents that use the same account share its ownership. Assignment and edit checks are best effort, and Board says so where feature 01 requires it.
- A card in progress has a verified owner only when exactly one account is assigned. With several assignees, Board refuses writes and transfers of the card, names the assignees and asks a person to correct them on GitHub. Without an assignee, a new move to `in_progress` takes the card over, as on the other providers, and other writes are refused with that advice. Leaving progress removes the owner's assignment.
- A transfer first checks that GitHub accepts the new owner as an assignee, and confirms the result afterwards.

### FR-07: Limits and failures

- When GitHub's request limit is reached, the message says so and gives the time to try again, if GitHub gave one. It is not reported as an access problem, and Board does not retry by itself.
- A write whose result is unknown is reported as uncertain and is not sent again. A write that GitHub rejected is reported as not applied.
- When an operation needs several writes and a later one fails, the message names the card, what was done and what was not, and asks the caller to read the card before trying again.

### FR-08: Several projects in one repository

- The user guide recommends one private repository without code for all projects, with one `project:<name>` label per project. These are ordinary labels: Board adds no meaning to them, and the existing label filter selects one project.
- The guide explains that a project which needs separate access gets its own repository and profile.
- The backup guide says that cloning the repository does not copy its issues, and how to export them.

### FR-09: Qualification

- The provider passes the shared suite of feature 01 FR-08 against a real private repository that is used only for tests, with the recommended kind of token. Checks that need an unmapped stage do not apply, because every stage is always mapped. The suite works in a repository that still holds cards of earlier runs, since Board deletes nothing.
- No command or MCP tool is added for GitHub. Connected agents use the same operations as on the other providers.

---

## 5. Primary User / Execution Flow

```mermaid
flowchart TD
    A["Enter repository and token"] --> B{"Private, and token works?"}
    B -->|No| C["Explain and change nothing"]
    B -->|Yes| D["Choose access, confirm missing stage labels"]
    D --> E["Connection active"]
    E --> F["Agent reads and changes cards by key"]
    F --> G{"Still the same private repository?"}
    G -->|Yes| H["Write and check the card"]
    G -->|No| I["Refuse the write"]
```

---

## 6. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **Repository not found, or token has no access to it** | Say that either can be the cause. GitHub does not tell them apart. Keep the previous active board. |
| **Issues are turned off in the repository** | Stop setup and say how to turn them on. |
| **Token expired or revoked** | Report rejected credentials and how to replace the token. |
| **Token can read but not write** | Report the missing permission. The card is unchanged. |
| **Label creation fails partway** | Do not activate the connection. Name the labels that were created. A repeat setup reuses them. |
| **Card was changed on GitHub after it was read** | Refuse a checked edit when the change is visible. Say that very close changes can be missed. |
| **Key belongs to a pull request** | Report that there is no such card. |
| **`faber-board` block is damaged** | Warn, ignore it and do not overwrite it, as in feature 01. |
| **Issue was deleted or moved to another repository** | Report that there is no such card. |
| **A list is read right after a change** | GitHub's lists can lag by a few seconds. Showing the card is current at once. The guide says so. |

---

## 7. Decisions & Rejected Alternatives

| Decision | Rejected option(s) | Reason | Link |
| :--- | :--- | :--- | :--- |
| GitHub Issues as the third provider | Plane Community first | Its public API (v1.5.3) cannot remove a dependency, and its test installation needs many services. | private |
| Private repositories only | Public repositories after a warning | Agent notes can hold personal information. | private |
| Stage as a label | GitHub's issue status, or a Projects board | The status is a preview without all nine stages, and Projects adds a second system to connect. | private |
| One repository with a label per project | Reading the issues of each code repository | Issues of public repositories are visible to everyone, and one number sequence is simpler. | private |
| Check visibility once per card operation | Check only at setup, or reuse a result for some minutes | A repository can be made public at any time, and the check is one small request. | private |

---

## 8. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | Live test before writing code, with a fine-grained token that has only the Issues permission, in a private repository of a free account. GitHub's documentation does not answer these: (a) Do the "blocked by" and parent relations work? (b) Does the reported number of blockers include closed ones and ones the token cannot read, so that a comparison with all readable blockers finds hidden ones? (c) Does a list report the parent? (d) What happens when a write names a label that no longer exists? Any answer that contradicts a requirement sends that requirement back for review. Answered on 2026-12-24 on a real private repository: (a) yes; (b) yes, the total includes closed and unreadable blockers, but it can lag for a moment after a change; (c) yes; (d) GitHub creates the label again. No requirement changes. | FR-03, FR-04, FR-05 | `Resolved` |
| **OQ-02** | Automated tests need a private test repository and a token that the project owner creates. Done on 2026-12-24. The shared suite passed there with a fine-grained token that has only the Issues permission. | FR-09 | `Resolved` |

---

## 9. Review & Approval Record

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-24 | discussion | whole spec (PRD and acceptance criteria), feature 01 FR-08 and Master PRD section 5 references | Claude Opus 5.6 | gemini-4-neon-high | done | private |
| 2026-12-24 | discussion | whole spec (PRD and acceptance criteria) after the first review and the owner's changes | Claude Opus 5.6 | gpt-6.3-astra (high) | done | private |
| 2026-12-24 | approval | whole spec (PRD and acceptance criteria), feature 01 FR-08 and Master PRD section 5 references | Claude Opus 5.6 | — | Project owner | private |
