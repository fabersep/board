# Provider & Guard Interface Contract

This document describes the TypeScript interfaces established by the bootstrap package (`@fabersep/board`) for subsequent implementation milestones (card lifecycle operations, local stdio MCP, and the Vikunja and GitHub Issues providers).

## 1. Module Boundaries

| Module | Responsibility | Public Exports |
| --- | --- | --- |
| `src/domain/types.ts` | Provider-independent domain types (`CanonicalStage`, `AccessMode`, `AccessProfile`, `ProviderCapabilities`, `BoardConfig`, `CardRecord`, `DoctorReport`). | All types and `CANONICAL_STAGES` / `ACTIVE_STAGES` constants. |
| `src/domain/errors.ts` | Consistent error contract (`BoardError`, `BoardErrorCode`) with preserved root causes (`cause`) and safe user messages. | `BoardError`, `isBoardError`, `getErrorMessage`. |
| `src/domain/redact.ts` | Secret and token redaction for diagnostics, CLI errors, and audit metadata. | `redactText`, `collectEnvSecrets`. |
| `src/config/paths.ts` | Centralized per-user storage path resolution (`FABER_BOARD_HOME`, XDG dirs on POSIX, `APPDATA`/`LOCALAPPDATA` on Windows). | `resolveBoardPaths`, `resolveContainedPath`. |
| `src/config/permissions.ts` | User-only storage helpers (`0700` dirs, `0600` atomic file writes, permission checks). | `ensurePrivateDir`, `ensurePrivateFile`, `writePrivateFileAtomic`, `checkPrivatePermissions`. |
| `src/config/store.ts` | Runtime-validated `config.json` loader/saver with inline-credential rejection. | `loadBoardConfig`, `saveBoardConfig`, `parseBoardConfig`, `createSqliteProfile`. |
| `src/audit/logger.ts` | Cross-process locked, metadata-only JSONL audit trail (`intent`, `outcome`, `denied`). | `JsonlAuditLogger`, `readAuditRecords`, `AuditLogger`. |
| `src/guard/access.ts` | Shared read/write access guard enforcing default read-only profiles, provider effective access, intent-before-mutation, and non-replaying outcome warnings. | `resolveAccessProfile`, `AccessGuard`. |
| `src/providers/contract.ts` | Storage/backend boundary implemented by Local SQLite and future providers. | `BoardProvider`. |
| `src/providers/sqlite/provider.ts` | Node.js 24+ `node:sqlite` implementation with WAL mode, `busy_timeout`, and persistent starter project. | `LocalSqliteProvider`. |
| `src/providers/vikunja/` | Connection-only Vikunja provider, REST client with timeout and retry rules, and fallback metadata block. | `VikunjaProvider`, `VikunjaHttp`. |
| `src/providers/github/` | Connection-only GitHub Issues provider for one private repository, REST client, label rules and Markdown text with the metadata block. | `GitHubProvider`. |

## 2. Extending `BoardProvider` for Card Operations

Every backend implements `BoardProvider` (`src/providers/contract.ts`):

- `getCapabilities(): ProviderCapabilities` — declares `native`, `fallback`, or `unsupported` support for dates, labels, links, parents, dependencies, checkpoints, assignment, `conflictCheck`, and `assignmentGuarantee`.
- `getEffectiveAccess(): Promise<AccessMode>` — returns the effective access allowed by the backend or credential (`"read"` or `"write"`).
- `ensureStarterProject(projectKey, projectName?)` — idempotently initializes storage and returns `{ project, created, databasePath? }`.
- `getProject(projectKey)` / `listProjects(limit?)` — read-only project queries.
- `listCards(filter, stageMapping)` / `showCard(cardKey, stageMapping)` — normalized read queries (a list returns one page and the total match count) with SQL/backend filtering, canonical stages, and transparent unmapped-column surfacing.
- `addCard(input, stageMapping)` / `editCard(input, stageMapping)` / `moveCard(input)` / `addComment(input)` / `addLink(input)` / `transferCard(input, stageMapping)` — provider-neutral task mutations enforcing validation, optimistic `version` checks, active ownership, dependency checks at a start and at a move to `done`, and atomic `in_progress` start semantics.
- `addCheckpoint(input)` — appends one validated checkpoint atomically; never changes stage, access or assignment. `showCard` returns the latest valid checkpoint, its history in provider order and a count of ignored invalid entries.
- `changeDependency(input, stageMapping)` — idempotently adds or removes a same-project dependency, rejecting missing tasks, self-links, cycles and an open blocker on a `done` card.
- `checkHealth(stageMapping)` — non-mutating diagnostics used by `faber-board doctor`.
- `close()` — releases database handles or network clients.

`showCard` also returns the text of the direct parent as separate guidance (or a warning when it cannot be read) and, for epics and every card with children, direct-children progress. Any card of the same project can be a parent. A provider refuses a parent that would create a cycle and reports a partial or competing parent change instead of success. Subsequent milestones extend this contract with local stdio MCP and managed Vikunja installation without leaking provider-specific types into CLI or MCP layers.

## 3. Enforcing Access & Audit on Every Write

All state-mutating CLI and MCP handlers must execute provider writes through `AccessGuard.executeWrite(meta, mutate)`:

1. Resolve startup access once via `resolveAccessProfile(config, startupOptions)` — defaults to `"read"` unless an explicit write profile is active.
2. Call `guard.executeWrite({ operation, projectKey, cardKey }, () => provider.someMutation(...))`.
3. `AccessGuard` guarantees:
   - Read-only startup profiles are rejected with `ACCESS_DENIED` and recorded as `denied` without calling the provider.
   - Read-only provider credentials/backends are rejected with `PROVIDER_READ_ONLY` and recorded as `denied` without mutating the provider.
   - An `intent` JSONL record is written under a cross-process file lock before `mutate()` runs; if intent logging fails, `AUDIT_UNAVAILABLE` is thrown and `mutate()` is never called.
   - On provider error, a linked `outcome` (`status: "error"`) is appended and the error is rethrown.
   - On provider success, a linked `outcome` (`status: "ok"`) is appended; if outcome logging fails, the successful result is returned with warning `AUDIT_OUTCOME_FAILED` and `mutate()` is never replayed.
   - Only compact allowlisted metadata (`caller`, `profile`, `provider`, `operation`, `projectKey`, `cardKey`, `errorCode`) is written to the audit log; card text, comments, checkpoints, and secrets are excluded.

## 4. Pre-Provisioned SQLite Schema (`schema_version = 1`)

`src/providers/sqlite/schema.ts` initializes the following tables in WAL mode with `foreign_keys = ON`:

- `board_meta` (`key`, `value`)
- `projects` (`key`, `name`, `description`, `next_card_seq`, `created_at`, `updated_at`)
- `stage_columns` (`project_key`, `canonical_stage`, `native_column`, `sort_order`)
- `cards` (`key`, `project_key`, `title`, `description`, `stage`, `native_column`, `type`, `assignee`, `priority`, `start_date`, `due_date`, `parent_key`, `model_hint`, `effort_hint`, `version`, `created_at`, `updated_at`)
- `card_labels` (`card_key`, `label`)
- `card_dependencies` (`card_key`, `depends_on_key`, `created_at`)
- `card_links` (`id`, `card_key`, `kind`, `url`, `label`, `created_at`)
- `card_comments` (`id`, `card_key`, `author`, `kind`, `body`, `checkpoint_json`, `created_at`)

This layout allows subsequent milestones to add card CRUD, optimistic `version` checks, atomic `in_progress` ownership claims (`BEGIN IMMEDIATE`), epics, dependencies, links, and checkpoints without destructive migrations.

## 5. Existing Vikunja Connection

`faber-board init --provider vikunja --url <address> --project <id-or-identifier> [--view <id>] [--map <stage>=<bucket>]... [--access read|write]` connects an existing project. The API token comes from `FABER_BOARD_VIKUNJA_TOKEN` or a hidden terminal prompt and is stored in a user-only file under the credentials directory; the profile keeps only `credentialRef`, `baseUrl`, `remoteProjectId`, `remoteViewId` and, for an accepted remote plain HTTP address, `insecureHttpConsent`.

- **No provisioning:** setup only reads the account, project, Kanban views and buckets. It never creates accounts, projects, views, buckets or cards. A project with several Kanban views needs `--view`; Board does not guess.
- **Transport:** HTTPS is always accepted. Plain HTTP is accepted on loopback, on private network addresses with a warning on standard error, and on a remote address only with `--allow-insecure-http`. The address is classified as written, without DNS resolution, before any token is read. The profile stores consent to a remote address as `insecureHttpConsent`, and every request path refuses unless it equals `baseUrl`. An address without a scheme uses HTTP for loopback and private addresses and HTTPS otherwise. Redirects are refused. Requests time out after 15 seconds. Reads retry transient failures up to three attempts in total; writes are sent once and a timeout is reported as `WRITE_UNCERTAIN` without resending.
- **Keys and stages:** card keys are `<projectKey>-<task id>` and resolve only within the connected project. Stage comes from the task's bucket in the configured view; the stage mapping stores bucket ids. A task counts as complete only when the mapped done bucket and Vikunja's completion flag agree; Board sets or clears the flag when the view does not couple it, and verifies both after every move.
- **Fields:** dates, labels, assignees, parents (`parenttask` relations) and dependencies (`blocked` relations) are native. Epic type, model, effort and typed links live in a visible fenced `faber-board` JSON block at the end of the description; a damaged block is reported and never overwritten. Checkpoints are comments that start with the reserved `faber-board:checkpoint` marker.
- **Ownership:** the authenticated Vikunja account owns active work. Starts refuse tasks assigned to another account and leave that assignment unchanged; leaving progress removes only this account's assignment. Assignment and edit conflict checks are best-effort and responses say so.

## 6. Shared Local Provisioning

`faber-board init --provider vikunja --install <native|compose> [--port <n>] [--preview] [--yes]` runs the shared orchestrator in `src/provisioning/`. Installation methods implement `ProvisioningMethod` (`src/provisioning/types.ts`): qualification, read-only preflight, plan details, `prepare`, `createFirstAccount`, `start`, `identify` and storage locations. Everything else is shared:

- **Selection:** a method is offered only when it ships in this release, is listed for the platform in `QUALIFIED_PLATFORMS` (`src/provisioning/plans.ts`) and supports automatic first access. This release registers no method, so setup offers only Local SQLite and existing-server connections.
- **Preflight (no changes):** writable private storage, a free loopback port, no same-named instance directory or profile that Board did not create, and the method's runtime check. A repeat run reuses the profile's original method, port and data. It refuses when the recorded instance cannot be identified or its port is now held by another service.
- **Preview and confirmation:** `--preview` returns the plan (upstream, version, artifact, license, downloads, services, local URL, storage, exposure, stop and start procedure) without side effects. A real run needs one explicit confirmation (interactive prompt or `--yes`).
- **Execution:** the initial login file is written and verified as user-only before any account exists. Then the method prepares the instance and creates the first account; the shared bootstrap waits for readiness (5-minute default), checks that public registration is off, logs in, creates or reuses the `BRD` starter project and its buckets, and mints a scoped token. Every step is recorded in `state/managed/<profile>.json`, so a retry resumes without duplicates.
- **Activation:** the profile is written only after verification. Any failure leaves the previously active connection unchanged and reports what was created plus the resume command. `faber-board doctor` reports the managed database and attachment locations.

## 7. Existing GitHub Repository

`faber-board init --provider github --repo <owner/name> [--project-key <key>] [--access read|write] [--yes]` connects the issues of one private repository. The token comes from `FABER_BOARD_GITHUB_TOKEN` or a hidden terminal prompt. The profile keeps `credentialRef`, `repository` and the repository's ID in `remoteProjectId`.

- **Private only:** setup and every write need a repository that is private and still has the saved ID. One operation reads the repository once, before anything else. A read of the same repository that became public returns a warning.
- **Setup writes:** only missing `stage:*` and `priority:*` labels, for write access and after confirmation or `--yes`.
- **Transport:** requests go only to `https://api.github.com`, and redirects are never followed. Requests time out after 15 seconds. Reads retry transient failures up to three attempts. Writes are sent once, and one without a clear answer is `WRITE_UNCERTAIN`. A used-up request limit is reported with its reset time and never retried.
- **Keys and stages:** card keys are `<projectKey>-<issue number>`. The stage mapping is fixed: one `stage:*` label on an open issue, and the close reason for `done` and `cancelled`.
- **Fields:** labels, assignees, parents (sub-issues) and dependencies (blocked by) are native. Dates, epic type, model, effort and typed links live in the `faber-board` block. Checkpoints are comments with the reserved marker.
- **Hidden blockers:** when GitHub counts more blockers than the token can read, the start and the move to `done` are refused. The count can lag, so it is read again before that.
- **Consistency:** a single issue is current right after a write, so Board verifies there. GitHub's lists can lag by a few seconds.
- **Tests:** `tests/helpers/fake-github.ts` stands in for GitHub in every run. Set `FABER_BOARD_GITHUB_TEST_REPO` and `FABER_BOARD_GITHUB_TEST_TOKEN` to also run the shared suite on a private repository used only for tests. It creates issues and never deletes them.
