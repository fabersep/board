---
id: feature.core-board-and-mcp.prd
type: prd
feature: core-board-and-mcp
status: in_review # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-26
---

# Board setup, everyday tasks and handoff — Feature 01

> Approved for implementation on 2026-12-19 with the [Master PRD](../../master-prd.md) and [acceptance criteria](acceptance_criteria.md). Verification awaits implementation.

> The guided setup revision (FR-03, FR-12 and AC-139–AC-182) was approved for implementation on 2026-12-21. Its follow-up (FR-03 and AC-183–AC-191) was approved the same day.

> The selection and address revision (FR-03, FR-12, OQ-18–OQ-20, AC-192–AC-215 and the changed AC-112, AC-140, AC-150, AC-152, AC-181 and AC-190) was approved for implementation on 2026-12-21.

> The list and diagnostics revision (FR-01, FR-03, FR-04, OQ-21, OQ-22, AC-216–AC-227 and the changed AC-01) was approved for implementation on 2026-12-21.

> The saved connection update revision (FR-03, OQ-23, OQ-24, AC-228–AC-242 and the changed AC-194) was approved for implementation on 2026-12-21.

> The readable card text revision (FR-02, OQ-25, OQ-26 and AC-243–AC-250) was approved for implementation on 2026-12-22.

> The agent signature revision (FR-04, FR-07, OQ-27–OQ-29 and AC-251–AC-258) was approved for implementation on 2026-12-22.

> The slow native first start revision (FR-12 and AC-263–AC-265) was approved on 2026-12-22.

> The short list rows revision (FR-04, OQ-30–OQ-32, AC-266–AC-275 and the changed AC-01 and AC-02) was approved for implementation on 2026-12-22.

> The card parents revision (FR-09, NG-09, §6, OQ-33–OQ-37, AC-276–AC-315 and the changed AC-56) was approved for implementation on 2026-12-25.

> The profile access ceiling and SQLite key validation revision (FR-01, FR-03, FR-05, OQ-38, OQ-39 and AC-318–AC-325) was approved for implementation on 2026-12-26.

## 1. Capability Scope Matrix

| Capability | Target | Priority | Caller | Status |
| --- | --- | --- | --- | --- |
| Select a provider, create or connect, diagnose setup | v0.1 | P0 | Developer using the CLI | Planned |
| Cards, basic access, conflicts and audit | v0.1 | P0 | Developer and selected clients | Planned |
| Epics and cross-session handoff | v0.1 | P0 | Developer and selected clients | Planned |
| Shared behavior on Local SQLite and Vikunja | v0.1 | P0 | All clients | Planned |

## 2. Problem Statement & Value

A developer who just wants a personal board should not need a server. A developer who wants a self-hosted visual board should not need to write a Compose file. Both must be able to continue a task by key in a new client.

## 3. Explicit Non-Goals

- **NG-01** No remote MCP transport, hosted service or public ingress setup.
- **NG-02** No autonomous queue, runner lifecycle, specialization, review loop or Git operations.
- **NG-03** No destructive task or infrastructure tools.
- **NG-04** No provider migration or automatic synchronization.
- **NG-05** No automatic memory, Scout or Loop integration.
- **NG-06** Previous unattended approval signing scope is deprecated. Card text never grants access.
- **NG-07** No installation of Docker or other host prerequisites, remote administration, provider upgrades, uninstallation or custom installer scripts in v0.1.
- **NG-08** No managed backup or restore commands, background scheduler, retention service or uploads.
- **NG-09** No tree view, no progress across more than one level and no command that changes a card's type.

## 4. Functional Requirements

### FR-01: Cards and stages

- The selected board is the source of truth. A stable card key resolves within its configured board. Reject ambiguous keys — including card keys with leading or trailing spaces — before lookup or mutation, and identify the active board on reads. Never search another provider silently.
- A card has a project, key, title, description, stage, task or epic type, optional assignment, priority (1–5, or unset when the native board has none for the card), labels, optional start and due dates, dependencies, comments, links and optional parent. Dates are informational. CLI and MCP preserve the same values.
- Map native columns to ideas, backlog, ready, in progress, in review, waiting for a person, waiting for release, done and cancelled. The public stage names are `ideas`, `backlog`, `ready`, `in_progress`, `in_review`, `waiting_human`, `waiting_release`, `done` and `cancelled`. Active means ready, in progress, in review or waiting for a person.
- A Vikunja list must surface a retrieval failure when bucket totals cannot be reconciled. Card reads warn when the configured view is incomplete.
- Surface unmapped columns on reads. Refuse moves to an unmapped destination and list configured stages. Only done satisfies a blocker. A cancelled prerequisite stays unresolved until explicitly removed.
- `unmapped` is a list filter, not a stage. It returns the cards whose native column has no stage, each with its column name. It is refused everywhere a stage is set.
- A priority that is not set on the native board is reported as unset, never as a level: `--json` and MCP return null, and text output shows `p-` in lists and `unset` on a card. A priority filter never matches such a card. A card created through Board without a priority still gets 3.

- For Vikunja, bind each project mapping to one selected Kanban view. Read and move buckets only in that view. A task satisfies a dependency only when the mapped done bucket and native completion flag agree it is complete. Cancellation requires a separate cancelled bucket and a cleared flag. Clear the flag when reopening. Verify both values after a move. A mismatch or partial write is a visible conflict that cannot unblock work. Re-read before repair and never silently rewrite unrelated views.

### FR-02: Provider-independent behavior

- Each provider reports connection and installation support independently. Report native, preserved fallback or unsupported behavior for dates, labels, links, parents, dependencies, checkpoints, assignment and conflict checks. Explain unsupported requests before writing. Never silently drop a requested value.
- Use native fields where possible. A visible fenced `faber-board` block at the end of a description may preserve descriptive fields such as model, effort and parent references. Keep unrelated text and links intact. Warn and ignore malformed fallback data, refusing to overwrite the block until the user corrects it. Never accept access, ownership or stage instructions from prose or metadata.
- Reject known stale edits. Distinguish a conditional update from a best-effort timestamp check. Warn when the latter cannot rule out concurrent changes. A fallback cannot confer exclusive ownership.
- **Readable card text on Vikunja.** Vikunja shows descriptions and comments as formatted HTML. Board gives CLI and MCP callers plain text instead.
  - On reads, return the visible text without tags or entities. Paragraphs and line breaks become lines, list items keep a marker, and a link keeps its address when its text differs. Text that was stored without formatting is returned as it is, even when it mentions a tag.
  - On writes, store text so that the Vikunja page shows the same characters and line breaks. Text that looks like a tag is shown as text and never becomes formatting.
  - An edit that does not change the description leaves the stored prose unchanged. Replacing a description that holds formatting plain text cannot keep, such as an image, a table or bold text, succeeds with a warning that names what was removed.
  - The `faber-board` block stays readable after Vikunja's own editor saves the card. Blocks and comments stored before this revision stay readable. No card is rewritten only to change its format.

### FR-03: Choose and verify a board

- Install the CLI globally once using `npm install -g @fabersep/board`. Run `faber-board init` from any directory. The default connection and data are per user, independent of the current repository. A global package update alone never replaces board data.
- **Old Node.js.** On a Node.js version below the minimum, every command stops before it loads anything else. One message names the required version, the running version and its path, and says how to install a newer one and Board with it. There is no other output, and nothing is read or written. With `--json` the message is a JSON error.
- **Guided setup.** Start the guide when standard input and output are both terminals and no provider-specific flag is supplied (`--provider`, `--project`, `--identity`, `--url`, `--view`, `--project-key`, `--map`, `--repo`, `--install`, `--port`, `--allow-insecure-http`). When no connection is saved, the first screen offers Local SQLite, Vikunja and GitHub Issues ([feature 07](../07-github-issues-provider/prd.md)), with Local SQLite highlighted. Choosing Vikunja opens a second screen: connect an existing server, install locally, or install locally with Docker. An option that is unavailable on this computer stays visible with its reason and cannot be selected (FR-12). Describe each option briefly before selection. Show data locations, limits and service license links in the final summary at the latest.
- **Update a saved connection.** When connections to existing Vikunja servers are saved, the guide first lists them by profile name, address and project, with the active one highlighted, plus an entry to set up something else, which leads to the first screen above. `--profile` naming a saved connection opens it directly. Another `--profile` name starts a new setup. Managed installations are not listed.
  - The update screen shows the saved address, token, project, Kanban view, access, stage mapping and project key, and offers to change any of them or MCP client registration, then to review. The profile name is fixed. Choosing one item changes only that item and the values that depend on it.
  - The saved token is used only for the exact saved address, and the screen says so without showing it. A changed address always asks for a token. Replacing the token is a choice. If the server rejects the saved token, say so and ask for a new one. If the server cannot be reached, say so and offer another address or exit.
  - The address rule applies unchanged, including the question before a remote plain HTTP address, asked before the saved token is sent.
  - A changed project needs a Kanban view. A changed project or view gets a suggested mapping and key, as in a new connection. Otherwise the saved mapping is the starting value, without new suggestions for stages it leaves out. A saved project, view or bucket that no longer exists is named and must be chosen again or is shown as removed.
  - The review shows old and new values for everything that changes, and that the profile becomes active when it was not. With no change there is nothing to apply and nothing is written. Confirmation, cancellation and the re-check follow the rules below.
  - No MCP client is preselected. Existing client registrations stay unchanged unless chosen.
  - **Leaving with changes.** After any change, the highlight returns to Review and apply. Back with nothing changed leaves at once. Back with unapplied changes, including MCP clients selected for registration, lists them in the wording of the review and offers Review and apply (highlighted first), Keep editing and Discard changes. Ctrl-C still cancels at once and writes nothing, and the message says the changes were not saved. No token is printed.
- **Replaced token.** After a connection is activated, by the guide or by a scripted command, Board removes the token file that the profile used before, only when no saved profile refers to it. A failed removal is reported as a warning and does not undo the activation. A running MCP session already refuses a changed profile and needs a restart, so it does not need the old file.
- **Guided selection.** Choose from lists with the arrow keys and Enter, never by typing a number or an ID. This covers provider, project, Kanban view, access, stage mapping, MCP clients and every confirmation. Space toggles an entry where several can be chosen. Text entry remains only for the address, hidden token, profile name, project key and port. The Vikunja, address, token, project, Kanban view and port steps offer a way back to the previous screen; leaving the project list returns to the Vikunja screen and discards the entered token. Lists longer than the screen scroll and keep the highlighted entry visible, and further project pages can be opened from the list.
- **Guided appearance.** Use one style in every step and in the final summary: step and option names stand out, and descriptions such as paths, limits and links are short and gray. Mark the highlighted, chosen and unavailable entries with symbols or words as well as color. Respect `NO_COLOR` and terminals without color. Stay readable in a narrow terminal. Remove control characters from server text.
- **Scripted setup.** With redirected input or output, `--json`, a provider-specific flag, `--preview` or `--yes`, retain existing behavior, output on both streams and exit status, including any confirmation already required by that path. The address rule below is the only exception. The dedicated help command displays setup options without starting the guide.
- **Guided Vikunja discovery.** Apply the address rule below before asking for an API token. Where private credential storage is unsupported, show connecting an existing server as unavailable with the reason. Before the token prompt, briefly explain where to create a token: the menu path, a direct link on the entered server and the permissions it needs. Use a hidden token prompt even when an environment token is set. On rejected credentials, report the failed check with retry guidance. Use read-only discovery to show accessible projects and the selected project's Kanban views, including titles and IDs. Offer only real projects, not Favorites or saved filters. If there are no accessible projects, explain the access requirement and offer a return to the Vikunja screen or exit. If the project has no Kanban view, explain the limitation and offer another project or exit. Choose the profile and access after the view and before reviewing the mapping and project key. When the chosen profile already uses the same server, project and view, default to its saved project key and stage mapping, leaving out saved buckets that no longer exist on the view. Otherwise use suggestions. Show suggested bucket mappings and unmapped stages. Let the user accept the mapping, or pick a stage and then its bucket, as often as needed. Default the project key to the usable identifier or suggest `VK<project-id>` when the identifier is empty or invalid. Let the user correct an invalid key before continuing.
- **Guided profile and access.** Offer a profile name and access choice for every mode. Suggest a compatible active SQLite profile if available, otherwise `local-sqlite`. Suggest `vikunja` for a connection and `local-vikunja` for a managed installation. Offer another name when a suggestion is incompatible, and report a conflict before writing if an explicitly supplied name is incompatible. Default to read for new profiles and to the saved access for a compatible repeat setup. Changing access requires an explicit choice. Explicit `--profile`, `--access` and `--mcp-client` selections skip their corresponding prompts and appear in the final summary.
- **Guided confirmation.** Allow selecting zero or more of Claude Code, Codex and Antigravity. Preview affected client configuration paths and planned changes. Summarize the selected provider, profile, project or planned starter project, access and local effects. Identify reused or updated profiles by name and show binding or access changes. When an existing connection profile would get a different project key or a different bucket for a stage, show the old and new values. Highlight the declining choice first. Require an affirmative answer before any setup write, download, service start or client registration. Decline, Ctrl-C, Ctrl-D or closed input at any prompt before acceptance cancels with one message and status 1. Cancellation leaves local files, client settings and server resources unchanged.
- **After confirmation.** Check that the proposed changes are still valid. Stop before activation if the confirmed project, view, relevant bucket mapping or existing profile changed materially. Preserve the previous active board on verification or activation failure. If a guided existing-server connection fails to activate, clean up only the token newly staged for that attempt once it is confirmed to be unused by every saved profile. For managed setup, preserve credentials and follow FR-12 recovery. If selected client registration fails after activation, keep the verified board active, preserve client files that cannot be safely updated, report the client outcomes and how to retry, and exit with nonzero status.
- **Help and follow-up.** `faber-board init --help` lists every accepted init option, what it does and when it applies. After successful guided setup, suggest `faber-board doctor`, `faber-board list` and `faber-board mcp register`. `faber-board mcp register --help` lists the registration options without reading or changing configuration. The README explains where to create a Vikunja API token and how to connect with a project, view, stage mapping, project key and access mode. Document the explicit-provider form for scripts and agents running in a terminal, including client registration at setup time.
- `faber-board init --preview` shows the proposed resources, ports, paths and client changes without writing files, downloading binaries or images, starting a service, changing a provider or revealing credentials.
- **Local SQLite.** Create a private persistent database and starter project on first use. Reopen the same database on repeat setup. No server, account or network dependency after package installation. Validate an explicit `--project` key before preview and before any write: 1 to 64 characters starting with a letter or digit, followed by letters, digits, dots, underscores or hyphens. Keep existing profiles with older keys working when `--project` is omitted, without automatic renaming.
- **Existing Vikunja.** Request the address and credential securely under the address rule below. Validate access, let the user select an existing project and Kanban view, and map its buckets. If there is no usable view, explain that the operator must configure one before connecting. Never guess between views. Do not create an account, project, sample card, service or column during connection. Show missing permissions and keep read-only connections usable. Do not silently grant write access.
- **Address rule.** HTTPS is always accepted with a verified certificate. Plain HTTP depends on the address as written:
  - Loopback is accepted.
  - A private network address is accepted with a note that the token travels unencrypted on this network. Private means 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, fc00::/7, fe80::/10 and names ending in `.local`.
  - Every other address is remote, including a host name that currently resolves to a private address, because that can change. The guide warns and asks before the token, with No highlighted. No returns to the address. Yes continues. Scripted setup refuses it unless `--allow-insecure-http` is given.
  - Consent to a remote plain HTTP address is saved with the profile and holds for that exact address only (scheme, host, port and path). Every CLI command and MCP session refuses a profile whose remote plain HTTP address has no matching consent, before sending credentials. Setup asks again each time, or needs the flag again.
  - Scripted setup prints the unencrypted-connection warning on standard error for private and allowed remote addresses. The final summary and `faber-board doctor` say when a connection is unencrypted. Doctor reports it as information on a private network and as a warning for a remote address.
  - An address without a scheme uses HTTP for loopback and private addresses and HTTPS otherwise. Setup shows the completed address.
  - Redirects are refused, so credentials never follow one.
- **New local Vikunja.** Offer each qualified local method separately (FR-12). Do not ask for an existing server address, Compose file or API token.
- After verification, activate a named connection and optionally register the stdio MCP entry only in selected clients, preserving unrelated entries. Show the active provider, project, access and how to open the board. Switching requires explicit selection, preserves earlier configurations and copies no tasks. Setup refuses a profile name already used by another provider or setup mode. Client registration preserves unrelated settings and refuses a file when it cannot make a safe update.
- `faber-board doctor` checks configuration, service readiness, credential access, stage mappings, private storage permissions, audit writability and provider capabilities. Report actionable pass, warning or failure results. Diagnostics never mutate user projects. Doctor reports the profile's access. For a write profile it says that the provider's write permission was not tested, and it never writes to find out. Doctor and the guided setup summary name each unmapped column that holds cards, with its card count. Doctor reports this as a warning.
- After setup and in `faber-board doctor`, identify the active provider and link to the [backup guide](../../backups.md). For Local SQLite, show the absolute database path to the local user. For managed Vikunja, also show the database and attachment locations (paths or named volumes) and service status. For all Vikunja installations, direct the operator to the service backup procedure including attachments, even if Vikunja uses SQLite internally. Keep credentials and configuration contents out of the report.

### FR-04: CLI and local MCP

- Offer `board_list`, `board_show`, `board_add`, `board_edit`, `board_move`, `board_comment`, `board_link` and `board_needs` and equivalent CLI commands with human and `--json` output. List by project, stage (or `unmapped`), active state, parent, assignee, priority, label or updates since a timestamp.
- A list returns 50 cards by default and 200 at most. Every result states how many cards match and whether some were left out. When some were, it gives the offset that continues the list, and text output names the `--offset` value. `--offset` in the CLI and `offset` in MCP skip that many matching cards in the same order. Pages are not a snapshot: a card updated between two requests can appear twice or be missed.
- **Short list rows.** A list is for choosing a card, and `board_show` is for reading it. The `board_list` tool description says so.
  - Every row has the key, title, type, stage, priority and time of the last update. An unset priority and the stage of an unmapped card are null. An unmapped card also has its native column name.
  - Assignee, labels, parent, dependencies, start date, due date and provider warnings appear only when the card has them.
  - A row has nothing else. The description, project, native column of a mapped card, model and effort hints, creator signature, version and creation time are only in `board_show`. Read the card there before an edit or move that checks the version.
  - `board_list` and `faber-board list --json` return the same rows. The fields around the rows, such as the board, ownership boundary, total and next offset, stay. The text output of `faber-board list` does not change.
- MCP tool results and `faber-board list --json` are written without indentation. Other CLI `--json` output keeps its format.
- `faber-board <command> --help` and `-h` show that command's usage and options without reading or changing configuration. `faber-board --help` includes the list filters.
- Support typed links to PRs, specs and other evidence. Allow writers to add or remove same-project task dependencies. Reject missing tasks, self-links and cycles. Repeated additions do not duplicate a dependency.
- MCP uses standard output for JSON-RPC only. Setup, credentials, host actions, developer transfers and provider switching stay outside MCP. No deletion tools.
- **Agent signature.** Several agents can share one board account, so each text they leave says who wrote it. A signature has two parts, the app and the model, for example `Antigravity · Opus 5.6`.
  - In MCP the app comes from the name the client gives when it connects. Claude Code, Codex and Antigravity get a readable name; another client is shown by the name it gives. The model is not known to Board, so `board_add` and `board_comment` require the agent to state it. Tool descriptions ask for the model the agent runs on, not a model planned for the task.
  - In the CLI, `--agent <text>` or the `FABER_BOARD_AGENT` environment variable sets the whole signature. Without either, the text has no signature, as for a person at the terminal.
  - Comments and checkpoints start with the signature in the provider's own page, and reads return it as a separate field, apart from the text. A created card keeps the signature of its creator as a separate field that later description edits do not change.
  - A signature is one line of at most 80 characters. It is stated by the client and not verified. It never affects access, ownership or stage. Texts without a signature stay as they are.

### FR-05: Basic access

- An explicit startup profile selects the board, caller identity and read-only or write access. Default to read-only. The saved profile access is a ceiling across all providers: a profile saved as read can never write, whatever `--access`, `FABER_BOARD_ACCESS` or a registered client entry says, while a write profile can still be narrowed with `--access read` or `FABER_BOARD_ACCESS=read`. An invalid `FABER_BOARD_ACCESS` value is rejected even on a read profile. A write denial explains how to change the profile's access with `faber-board init` and restart the client. `faber-board mcp register --access write` on a read profile is refused before any file is written, including with `--preview`, with the same fix. Neither tool arguments nor card content may change access. If the selected profile or its binding changes, the running MCP session requires a restart before it can use the board. Effective rights are always limited by provider permissions.
- A writer can manage cards and record completion subject to ownership checks. The developer uses `faber-board transfer` with a write profile to transfer an active task. Require an interactive terminal confirmation naming the task and current and proposed owners. Recheck the current owner before transfer. Reject noninteractive requests and unresolvable targets. Do not expose this action via MCP. An agent cannot take over another assignment by editing a field. Board records status, never grants external approvals. No specialist roles or workflow gates.
- Keep credentials and logs outside repositories in user-only storage. Never include credentials in process arguments, generated project files, previews, errors or logs. These controls govern Board operations, not arbitrary code running as the operating system user.

### FR-06: Simple ownership and conflicts

- Ownership follows the stable configured profile identity on SQLite and the authenticated native user account on Vikunja. Sessions sharing an identity can resume by key and have no independent lock against one another. Disclose the ownership boundary in setup, card reads and start responses. A different identity can read the handoff but needs a confirmed transfer to continue active work.
- Use native Vikunja assignees only. Preserve human assignments. Refuse a start or progress write when assignment is ambiguous, conflicts with the current account or cannot be verified. Never create users to represent agents. A confirmed transfer targets one existing account and replaces only the confirmed assignment.
- Moving a task to `in_progress` starts work and records the current ownership identity. A new card cannot be created directly in this stage. Refuse a known competing start, an unresolved dependency or a second start by another caller while assigned. An explicit reassignment by the developer permits a new session to take over. For active work, verify the current owner before any card write, including a move out of progress. On leaving progress, release active ownership. Preserve native assignment history without clearing unrelated assignees. An interruption never transfers it silently.
- Local SQLite resolves simultaneous starts in separate processes with exactly one winner. On a provider without atomic assignment, disclose best-effort assignment in setup, card reads and the start response without an MCP prompt. Check before and after writing and surface detected conflicts. Never promise an exclusive lock there.
- Deprecated from the previous design: timed runner leases, periodic renewal and automatic eligibility.

### FR-07: Write history

- For each authorized card write append a private JSONL intent before mutation and a linked success or error outcome afterwards. Include time, caller, operation, card or project, and the agent signature when there is one. Serialize concurrent entries on every supported OS, including Windows. Store compact metadata only, excluding secrets, card text and comment bodies. Record denied attempts without contacting the provider for mutation.
- An unwritable intent log blocks the write. If the outcome cannot be recorded after a successful change, report the result with a warning and do not replay it.

### FR-08: Qualification and recovery

- SQLite and Vikunja must pass a shared suite covering setup, project and stage mapping, create, read, edit, start, comment, link, dependency, epic, checkpoint, completion, denied writes and error handling. Use real disposable providers and fresh CLI and MCP sessions. Qualify each installation method separately from connection tests and from other methods, including repeat setup, interruption and restart on each advertised platform. Publish tested versions, platforms and unsupported options. First demonstrate account creation, restricted Board access, a starter project, a mapped Kanban view and a complete task round trip on a disposable pinned release per method. If no method qualifies, keep the SQLite and existing connection milestone usable and escalate the release decision. Do not advertise automatic installation on an untested platform.
- A third provider reuses the same card operations without adding provider-specific commands. Qualify connection and provisioning independently. GitHub Issues is next ([feature 07](../07-github-issues-provider/prd.md)). See the [provider assessment](../../research/2026-12-19-provider-selection.md).
- Remote requests time out after 15 seconds by default. Retry transient reads and provably unapplied writes up to three attempts total with backoff. Never retry permanent failures or uncertain writes automatically. Report known effects and require a fresh read before retrying an uncertain write.

### FR-09: Lightweight cards, parents and epic plans

- A project and a nonblank title create a standalone backlog task. Preserve optional, independent model and effort hints. Neither starts an agent.
- For multi-task work, a parent card describes the goal, scope, exclusions, decisions, references and success criteria. Any card can be the parent of other cards in the same project, whatever its type and without conversion. A parent can have a parent itself, to any depth that the cycle check below can cover. Through Board, a card gets at most one parent. Grouping creates no dependency.
- The epic type stays valid for new and existing cards and marks a card as a plan. No parent rule depends on it. Messages, help, tool descriptions and the headings of a card do not call an ordinary parent an epic.
- Reject a missing parent, a parent in another project, the card itself as its parent and any parent that is already below the card. To find such a cycle, follow every parent above the chosen one and visit each card once. Allow up to 200 different cards in total above the chosen parent, not counting that parent. Refuse the change when there are more or a card above cannot be read. A cycle higher up that does not include the card does not block the change. A refused change leaves the current parent in place.
- SQLite checks and saves a parent in one step. Vikunja offers no such step, so two parent changes at the same moment can still create a cycle or a second parent there. After a write to Vikunja, Board reads the card again and reports a conflict when that read does not show exactly the chosen parent. A competing change that finishes after this read is not detected. If Vikunja saves only part of a change, Board reports what is known and asks for a fresh read, never success.
- A cycle or a deeper structure made outside Board is shown as it is and never changed by a read. Removing the only parent of a card in a cycle is allowed.
- A card that has several parents, whatever created them, is shown with the first one and a warning that names them all. Board refuses to change or remove the parent of such a card, also when it is in a cycle, and asks to correct it in Vikunja. Its other fields can still be edited and all its parents stay.
- Show the text of the direct parent separately as guidance, without the cards above it. Warn if it cannot be read. Show direct children and completed versus non-cancelled counts on every card that has children. An epic without children still shows its empty progress; any other card without children shows none. The JSON field names of version 0.1.0 stay the same. Count cancellations separately. Show no ratio for zero non-cancelled tasks or an incomplete list. An unresolved completion conflict also suppresses the ratio. Never close a parent automatically.

### FR-10: Durable session handoff

- At a milestone or pause, a writer can submit a checkpoint using an explicit option on `board_comment` or the equivalent CLI. Require completed work, checks (including skipped), remaining work, next action and code availability. Allow phase, decisions, blockers and evidence. Phase does not move the card. Ordinary comments cannot replace a checkpoint. Reject reserved markers in free text.
- Distinguish no code, unknown, local edits, local commits and confirmed remote revision. Include branch and revision for commits and a remote reference for confirmed publication. A PR link does not prove that newer edits were pushed. Workers verify remote availability under project rules. Board labels it as reported by the author.
- `board_show` returns the latest valid checkpoint with author and time, or states that none exists. Keep history in provider order. A failed submission or crash preserves the last saved checkpoint. Checkpoints never change access or assignment.

### FR-11: Delegation and approval boundaries — Deprecated

Agent stopping points, approval logic and orchestration are outside Board. Ordinary descriptions, links, stages and checkpoints remain available.

### FR-12: Automatic local provisioning

- **Preflight.** Check platform, free loopback port and private writable storage. Evaluate each method independently. If Compose is unavailable, offer native installation where qualified. If neither method is available, explain why and offer SQLite or an existing connection. Never silently switch methods or install prerequisites. In the guide, show an unavailable method with its reason and do not let it be selected. If the planned port for a new installation is occupied, accept a different loopback port after rechecking it or return to the Vikunja screen. A repeat setup keeps its recorded port.
- **Confirm once.** In guided setup, combine the installation and client plans in the final confirmation. Show the upstream source, exact tested version and artifact, license links, downloads, service names, local URL, persistent storage and network exposure. Obtain explicit confirmation before downloading or creating anything. Run only a shipped, reviewed installation plan for the chosen release.
- **Native executable.** Use a pinned official archive for the detected OS and architecture with bundled SQLite and web UI. Verify authenticity and integrity against trusted release information before execution. On failure stop without launching. Install into private user storage with an isolated configuration, database and attachment directory. Run as the current user without Docker, administrator privileges, system services or login hooks.
- **Docker Compose.** Require a running local engine with Compose. Reject remote Docker contexts for this method. Pull pinned, verified upstream images and create isolated persistent storage.
- **Both methods.** Generate private credentials and start the service on loopback only. Bootstrap the first private account, scoped Board access, starter project, Kanban view and stage mappings automatically. Keep public registration disabled from first startup. Before creating an account, persist generated login credentials in a private user-only file outside repositories (mode 0600 on POSIX, current user only on Windows). Refuse to proceed if access restrictions cannot be verified. Show only the local URL and the private file location in the interactive setup flow. Never print the password or pass it in command arguments. Store scoped API access separately under the same protections. No default shared password or manual server configuration.
- **Verify.** Within a configurable setup timeout (five minutes by default) check readiness, authenticated project access and mappings before activating the connection. If first access still requires human account or token creation, do not advertise that version as automatic. No activation on failed checks. A release with only a guided connection does not meet the v0.1 automatic setup goal.
- **Lifecycle.** A native instance continues running after setup exits. No automatic login restart. After reboot or a crash, use `faber-board doctor` for read-only status and repeat `faber-board init` for the same profile to resume. Report a method-specific stop procedure. Verify the managed resource identity using the recorded executable, process start time and private configuration or the managed container identity, plus endpoint checks for a running instance. A process ID or port alone is insufficient. On ambiguous identity, never stop, relaunch, reuse or send credentials.
- **Recover.** Track resources created by this setup. Reuse verified managed resources on repeat runs, including stopped instances. Show how to stop and restart the managed instance using its installation method. A repeat setup for the same profile reuses its original method and data. It also preserves configured access unless the developer supplies a new access mode and reuses a verified saved project and view by identity. Never substitute a new empty instance if the original cannot start. Do not take over a same-named service, port or directory. Preserve data, working profiles and unrelated client settings across failures. Retain managed login credentials, API access and recovery records needed to resume an installation after account creation. Report what was created and a safe resume action. Recheck uncertain effects before continuing. Save the native process identity as soon as the process can be read, before waiting for readiness. If a first start outlasts the settle time and no identity was saved, a repeat setup may adopt the listener only when its executable, configuration path, loopback port and Vikunja answer all match this profile's instance; it then saves that identity and continues. Any mismatch or doubt keeps the refusal and changes nothing. No automatic upgrades, data removal or remote administration.

## 5. Primary User Flow

In a terminal, choose Local SQLite or Vikunja → for Vikunja, choose an existing server or a local installation → discover the existing board or plan local setup → choose profile and access → choose MCP clients → review and confirm → activate the verified board → create a card with write access → resume by key → record completion.

## 6. Edge Cases & Failure Modes

| Condition | Response |
| --- | --- |
| Port occupied, runtime missing or remote context | Stop before provisioning and offer explicit alternatives, including an explicitly selected port for a new guided installation. |
| Plain HTTP to a remote address | Warn and ask in the guide, refuse without the explicit flag in scripts. No credentials are sent before consent. |
| Credentials invalid or project inaccessible | Keep the previous active board and explain the failed check. |
| Confirmed binding or profile changed | Stop before activation and ask the user to review setup again. |
| Client registration fails after activation | Report what succeeded and how to retry, with the board still active. |
| Interrupted installation | Identify owned resources and resume without duplicate accounts, projects or volumes. |
| Unsupported provider operation | Report the limitation without changing the card. |
| Another agent starts the task | Report the conflict and current assignee when known. |
| The chosen parent is already below the card | Refuse, name both cards and keep the current parent. |
| The cards above the chosen parent cannot be checked completely | Refuse, say why and keep the current parent. |
| Vikunja saves only part of a parent change | Report the known result and ask for a fresh read. |
| A card has several parents | Warn and name them all. Refuse a parent change until it is corrected in Vikunja. |

## 7. Decisions & Defaults

| ID | Decision | Effect |
| --- | --- | --- |
| OQ-01 | SQLite and Vikunja | First pair. |
| OQ-02 | Deprecated | Dates never start agents. |
| OQ-03 | Separate cancellation | Only completion satisfies dependencies. |
| OQ-04 | Local stdio | No remote MCP endpoint. |
| OQ-05 | Node.js 24 minimum | Embedded SQLite. |
| OQ-06 | Sanitized research | No private project history. |
| OQ-07 | Deprecated | No unattended authorization. |
| OQ-08 | Resolved | Preserve clean publication history. |
| OQ-12 | Superseded | No automation pipeline. |
| OQ-13 | Approved | Explicit read or write access. Ownership follows the SQLite profile or Vikunja account, as specified in FR-06. |
| OQ-14 | Keep guidance separate | Parent changes do not rewrite child scope. |
| OQ-15 | Approved | Independent local native and Compose provisioning plus existing-server connections. |
| OQ-17 | Preserve scripted setup output, including standard error, on bypass paths. | An extra non-terminal notice was considered and rejected to preserve existing invocations exactly (private discussion). |

| OQ-18 | Accept plain HTTP on private addresses and leave remote plain HTTP to the user | Local servers work without certificates. Remote use needs explicit, saved consent. Replaces the HTTPS-only rule. |
| OQ-19 | Selection by keys instead of typed numbers | One interaction for every choice. |
| OQ-20 | Only the provider choices, then the Vikunja options | A shorter first screen. |
| OQ-21 | Offer `unmapped` as a read-only list filter | A column added later in Vikunja stays reachable without repeating setup. |
| OQ-22 | Continue a list by offset and keep the 200 maximum | Every card is reachable without unbounded responses. A cursor was not chosen for a personal board. |
| OQ-23 | Offer saved connections before the provider screen | Changing one value no longer needs the address and token again. |
| OQ-24 | Remove a replaced token file that no profile uses | Unused secrets do not stay on disk. |
| OQ-25 | Return plain text, not Markdown or HTML | Agents read fewer characters, and no formatting has to survive a round trip. |
| OQ-26 | Convert a card only when its text is edited | Existing cards need no migration and keep their formatting until someone replaces it. |
| OQ-27 | Board writes the signature instead of relying on an instruction to agents | The same form everywhere, and no agent can forget it. |
| OQ-28 | Require the model in MCP and take the app from the connection | An agent knows its model and Board cannot; the app name needs no trust in the agent's memory. |
| OQ-29 | Keep one Vikunja account | An account per agent would show native authors, but needs a token, a profile and ownership transfers for each. |
| OQ-30 | Leave descriptions out of lists, with no option to include them | Descriptions were most of a list's size and filled an agent's context. One card is read with `board_show`. |
| OQ-31 | Write MCP results and the JSON list without indentation, but leave other CLI JSON output as it is | Indentation added about 40% to a list of short rows. Scripted setup output must stay the same (OQ-17). |
| OQ-32 | Keep dependencies in a row but leave the version out | Dependencies help to choose a card and are rarely present. A checked edit should follow a full read, which gives the version. |
| OQ-33 | Let any card be a parent, and keep the epic type without rules | An existing card can group others at once. Converting a card to an epic first was rejected as an extra step without a benefit. |
| OQ-34 | Allow any depth that the cycle check can cover | Real plans already need two levels. One level was rejected: progress counts direct children only, so depth does not make it harder. |
| OQ-35 | Show only the direct parent's text on a card | What an agent reads does not grow with the depth. |
| OQ-36 | Refuse a parent when the cycle check cannot finish | A refused change can be repeated; a cycle has to be found and repaired by hand. |
| OQ-37 | Refuse a parent change on a card with several parents | Replacing them all was rejected: it would delete parents that the user may not have seen. |
| OQ-38 | Saved profile access is a ceiling | A read profile can never write, even with `--access write`, `FABER_BOARD_ACCESS=write` or a stale client entry. Explicit `--access read` still narrows a write profile. Revoking write access happens in one place. |
| OQ-39 | Validate explicit SQLite `--project` keys and stop trimming card keys | Rejects spaces and overlong keys at setup and lookup without renaming legacy SQLite projects or tightening valid punctuation. |

## 8. Review & Approval Record

The first discussion covers the earlier combined design. The second discussion and approval cover the standalone Board scope, including installation qualification, supported platforms, ownership and private initial access.

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-19 | discussion | whole spec (Feature 01 PRD and acceptance criteria), Master PRD | GPT-6 | gemini-4-neon-medium | done | private |
| 2026-12-19 | discussion | whole spec (Board-only Feature 01 PRD and acceptance criteria), Master PRD | GPT-6 | gemini-4-neon-medium | done | private |
| 2026-12-19 | approval | whole spec (Board-only Feature 01 PRD and acceptance criteria), Master PRD | GPT-6 | — | Project owner | private |
| 2026-12-21 | discussion | Post-integration corrections to access, setup preservation, ownership, view completeness, and managed recovery | Codex | — | done | private |
| 2026-12-21 | approval | Post-integration correction scope | Codex | — | Project owner | private |
| 2026-12-21 | discussion | FR-03, FR-12, §5 guided flow, §6 guided setup failures, OQ-17, BDD guided verification instructions and AC-139–AC-182 | GPT-6 | Claude Opus (medium) | done | private |
| 2026-12-21 | approval | Guided setup revision: FR-03, FR-12 and AC-139–AC-182 | GPT-6 | — | Project owner | private |
| 2026-12-21 | approval | Guided setup follow-up from the pull request review: FR-03 and AC-183–AC-191 | Claude Sonnet 5.6 | — | Project owner | private |
| 2026-12-21 | waiver | Cross-model discussion of the selection and address revision | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-21 | approval | Selection and address revision with token guidance: FR-03, FR-12, §5, §6, OQ-18–OQ-20, AC-192–AC-215 and changed AC-112, AC-140, AC-150, AC-152, AC-181, AC-190 | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-21 | waiver | Cross-model discussion of the list and diagnostics revision | Claude Sonnet 5.6 | — | Project owner | private |
| 2026-12-21 | approval | List and diagnostics revision: FR-01, FR-03, FR-04, OQ-21, OQ-22, AC-216–AC-227 and changed AC-01 | Claude Sonnet 5.6 | — | Project owner | private |
| 2026-12-21 | waiver | Cross-model discussion of the saved connection update revision | Claude Sonnet 5.6 | — | Project owner | private |
| 2026-12-21 | approval | Saved connection update revision: FR-03, OQ-23, OQ-24, AC-228–AC-242, changed AC-194 and the update screen | Claude Sonnet 5.6 | — | Project owner | private |
| 2026-12-22 | waiver | Cross-model discussion of the readable card text revision | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-22 | approval | Readable card text revision: FR-02, OQ-25, OQ-26 and AC-243–AC-250 | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-22 | approval | Agent signature revision: FR-04, FR-07, OQ-27–OQ-29 and AC-251–AC-258 | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-22 | waiver | Spec approval before code for the slow native first start revision | Claude Sonnet 5.6 | — | Project owner | private |
| 2026-12-22 | approval | Slow native first start revision: FR-12 and AC-263–AC-265 | Claude Sonnet 5.6 | — | Project owner | private |
| 2026-12-22 | discussion | Short list rows revision: FR-04, OQ-30–OQ-32, AC-266–AC-275 and changed AC-01 and AC-02 | Claude Opus 5.6 | gpt-6.3-astra (medium) | done | private |
| 2026-12-22 | approval | Short list rows revision: FR-04, OQ-30–OQ-32, AC-266–AC-275 and changed AC-01 and AC-02 | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-24 | discussion | Card parents revision: FR-09, NG-09, the four new rows of §6, OQ-33–OQ-37, AC-276–AC-315 and changed AC-56 | Claude Opus 5.6 | gpt-6.3-astra (medium) | done | private |
| 2026-12-25 | approval | Card parents revision: FR-09, NG-09, the four new rows of §6, OQ-33–OQ-37, AC-276–AC-315 and changed AC-56 | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-25 | waiver | Spec approval before code for the old Node.js message revision: FR-03, AC-316 and AC-317 | Claude Opus 5.6 | — | Project owner | private |
| 2026-12-26 | discussion | Pre-launch review of profile access ceiling and SQLite key validation: FR-01, FR-03, FR-05, OQ-38, OQ-39 and AC-318–AC-325 | GPT-6 | gemini-4-neon-high | done | private |
| 2026-12-26 | approval | Profile access ceiling and SQLite key validation revision: FR-01, FR-03, FR-05, OQ-38, OQ-39 and AC-318–AC-325 | Claude Opus 5.6 | — | Project owner | private |
