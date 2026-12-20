# Vikunja Bootstrap Qualification (`v2.9.1`)

Qualification snapshot, 2026-12-19. Independent verification of a pinned upstream Vikunja release in an isolated, disposable, loopback-only environment following the [provider selection criteria](2026-12-19-provider-selection.md) and [Feature 01](../features/01-core-board-and-mcp/prd.md) (`FR-03`, `FR-08`, `FR-12`, `AC-97`, `AC-108`, `AC-132`).

- **Reproducible probe:** [`probes/vikunja-bootstrap/probe.mjs`](../../probes/vikunja-bootstrap/probe.mjs)
- **Pinned artifact manifest:** [`probes/vikunja-bootstrap/manifest.json`](../../probes/vikunja-bootstrap/manifest.json)
- **Pinned upstream release:** Vikunja `v2.9.1` (published `2026-12-18T14:52:23Z`, license `AGPL-3.0-or-later`, [release page](https://github.com/go-vikunja/vikunja/releases/tag/v2.9.1))

## 1. Qualification Verdict

- **Automatic local bootstrap (native `darwin-arm64`):** **Qualified.** Vikunja `v2.9.1` boots cleanly on loopback without Docker or administrator privileges, disables public signup from first startup, supports unattended first private account creation without passing passwords in command arguments, mints restricted non-destructive API tokens programmatically, and persists state and tokens across restarts (`AC-97` satisfied; `AC-108` manual-token-only rejection does not trigger).
- **Automatic local bootstrap (Docker Compose):** **Not yet tested.** The test host had Docker Compose CLI `v5.5.0` and a local socket context, but no running container daemon (`AC-93`). Compose mode is therefore **not** claimed as qualified until executed on a host with a running local container engine (`AC-132`).
- **Other OS/architecture targets:** Official `v2.9.1` archives and SHA-256 digests are pinned in `manifest.json`, but they remain **untested** and must not be advertised as qualified until each platform passes its own disposable run (`AC-132`).

## 2. Method and Platform Capability Matrix

| Method | Platform | Artifact / Image (`v2.9.1`) | Status | Notes |
| --- | --- | --- | --- | --- |
| Native executable | `darwin/arm64` | `vikunja-v2.9.1-darwin-10.15-arm64-full.zip` | **Verified** | 28/28 probe checks passed on clean disposable loopback instance; ad-hoc signed Mach-O binary runs without elevation when fetched directly |
| Native executable | `darwin/x64` | `vikunja-v2.9.1-darwin-10.15-amd64-full.zip` | Untested | Official archive and SHA-256 pinned; requires dedicated host run |
| Native executable | `linux/x64` | `vikunja-v2.9.1-linux-amd64-full.zip` | Untested | Official archive and SHA-256 pinned; requires dedicated host run |
| Native executable | `linux/arm64` | `vikunja-v2.9.1-linux-arm64-full.zip` | Untested | Official archive and SHA-256 pinned; requires dedicated host run |
| Native executable | `win32/x64` | `vikunja-v2.9.1-windows-4.0-amd64.exe-full.zip` | Untested | Official archive and SHA-256 pinned; PTY helper needs Windows ConPTY verification |
| Native executable | `win32/arm64` | `vikunja-v2.9.1-windows-4.0-arm64.exe-full.zip` | Untested | Official archive and SHA-256 pinned; PTY helper needs Windows ConPTY verification |
| Docker Compose | `linux/amd64`, `linux/arm64` (via local daemon) | `vikunja/vikunja:2.9.1@sha256:16a1048ae97df4a591b5f58e7481445c96a1fbc66bf63c0d76533259612f200a` | Not tested | Preflight verified local context detection and missing-daemon refusal (`AC-93`); full Compose run pending on a host with a running local daemon |

## 3. Official Artifact and Integrity Verification

1. **Cross-source archive digest match (`darwin/arm64`):**
   - `https://dl.vikunja.io/vikunja/v2.9.1/vikunja-v2.9.1-darwin-10.15-arm64-full.zip` and the GitHub Releases mirror share the exact SHA-256 digest `aa302b789287f99466001a611d7280486f5670092920c40ba8f04f4702d0be35`.
   - Extracted archive contents include the single self-contained binary (`vikunja-v2.9.1-darwin-10.15-arm64`), embedded `vikunja-v2.9.1-darwin-10.15-arm64.sha256` (`e8e17befed086c419994f8fdf2999bfa401dc7e951f84d14f5e31d8818d83e0f`), `config.yml.sample`, and `LICENSE` (`AGPL-3.0-or-later`).
2. **Detached signature:** `dl.vikunja.io` publishes a companion `.sig` file alongside each archive. Because `gpg` is not installed by default on macOS or Windows, the installer should always enforce pinned SHA-256 digests from the shipped manifest via Node.js `node:crypto` and treat GPG verification as an optional extra check when `gpg` is present.
3. **Negative check (`AC-115`):** Supplying a corrupted archive to `probe.mjs` failed immediately at `archive_sha256` (`exit 1`) before extraction or execution.
4. **macOS code signing:** `codesign -dv` reports `Signature=adhoc` (`linker-signed`, no `TeamIdentifier`). Binaries fetched directly by the installer (without browser `com.apple.quarantine` attributes) execute without elevation or Gatekeeper prompts. Manual browser downloads would trigger macOS Gatekeeper.

## 4. Redacted Verification Evidence (`darwin/arm64` Native)

Command run on an isolated temporary directory (`0700`) with an ephemeral loopback port:

```text
Vikunja v2.9.1 bootstrap probe (native): PASSED
  [PASS] archive_sha256: expected=aa302b789287... actual=aa302b789287...
  [PASS] archive_extract: unzip exit=0
  [PASS] binary_exists: vikunja-v2.9.1-darwin-10.15-arm64
  [PASS] binary_sha256: binary sha256 verified (e8e17befed08...)
  [PASS] private_storage_permissions: temp root 0700; config.yml and credentials.json verified 0600 before account creation
  [PASS] db_migrate: migrate exit=0
  [PASS] unattended_user_create: first private user created via PTY stdin (no password in argv)
  [PASS] readiness_and_version: version=v2.9.1, registration_enabled=false
  [PASS] loopback_only_listener: lsof confirmed loopback-only listener (count=1)
  [PASS] public_signup_disabled: POST /api/v1/register returned HTTP 404
  [PASS] first_private_login: POST /api/v1/login returned HTTP 200 (JWT redacted)
  [PASS] scoped_write_token: PUT /api/v1/tokens (write) returned HTTP 201 (token redacted)
  [PASS] scoped_readonly_token: PUT /api/v1/tokens (read-only) returned HTTP 201 (token redacted)
  [PASS] token_storage_0600: scoped tokens stored separately with mode 0600
  [PASS] token_identity_resolution: GET /api/v1/user resolved id=1 username=boardlocal
  [PASS] readonly_write_denied: read-only token project create denied with HTTP 401
  [PASS] starter_project_created: project id=2 identifier=BRD
  [PASS] kanban_view_found: view_id=8 mode=manual done_bucket_id=6
  [PASS] kanban_buckets_mapped: default=To-Do,Doing,Done + Cancelled(7)
  [PASS] tasks_created: created BRD-1 and BRD-2; etag=none
  [PASS] write_token_delete_denied: delete task HTTP 401, delete project HTTP 401
  [PASS] task_metadata_roundtrip: assignee, comment, and blocked dependency created
  [PASS] view_scoped_bucket_read: view endpoint shows task in Doing(5), direct /tasks/:id bucket_id=0
  [PASS] done_bucket_sets_done_flag: moving to done_bucket_id(6) set done=true
  [PASS] cancelled_clears_done_flag: moving Done -> Cancelled(7) resulted in done=false
  [PASS] done_flag_bucket_coupling_observed: setting done=true directly left task in Done bucket (auto-moved)
  [PASS] readonly_read_access: read-only token read task HTTP 200 and 1 comment(s)
  [PASS] restart_persistence: token survived restart; BRD-1 persisted with 1 comment(s)
```

Compose preflight on the same host (no running Docker daemon):

```text
Vikunja v2.9.1 bootstrap probe (compose): BLOCKED
Reason: Local Docker daemon is not running; Compose mode not executed
  [PASS] compose_cli: Docker Compose version v5.5.0
  [PASS] compose_local_context: local socket endpoint
  [FAIL] compose_daemon_running: local container daemon is not running (AC-93)
```

## 5. Observed Protocol Semantics

### Isolated Configuration and Persistence

- Passing `--config <path>` bypasses Vikunja's default config search path and anchors relative paths to the config directory. Explicit absolute paths for `service.rootpath`, `database.path`, `files.basepath`, and `log.path` keep the managed instance isolated from any pre-existing installation.
- `service.secret` (replacing the deprecated `service.JWTSecret`) must be persisted in `config.yml` (`0600`) so issued tokens remain valid after restart.
- Setting `service.interface: "127.0.0.1:<port>"` binds strictly to IPv4 loopback (confirmed via `lsof`).
- Setting `service.enableregistration: false` is reflected in `GET /api/v1/info` (`auth.local.registration_enabled: false`) and causes `POST /api/v1/register` to return `404 Not Found`.

### Unattended Account Bootstrap and Credential Handling

- `vikunja --config <path> migrate` initializes the SQLite schema cleanly before first launch.
- `vikunja --config <path> user create -u <user> -e <email>` does **not** accept passwords over a plain pipe; it requires a TTY and prompts twice (`Enter Password:` and `Confirm Password:`). Feeding the password via a local PTY avoids passing `-p <password>` in process arguments (`FR-12`).
- After starting `vikunja web`, `POST /api/v1/login` exchanges the credentials for a temporary JWT, which then calls `PUT /api/v1/tokens` to mint scoped API tokens. The temporary JWT does not need to be stored.

### Identity and Permission Enforcement

- `GET /api/v1/user` works with a scoped API token when `other: ["user"]` is granted, returning the native account `{ id, username }`. Board can therefore identify the native Vikunja account without retaining the login password.
- **Important HTTP status quirk:** When a valid scoped API token attempts an unpermitted route (such as `DELETE /api/v1/tasks/:id` with the write token, or `PUT /api/v1/projects` with the read-only token), Vikunja `v2.9.1` returns **`401 Unauthorized`** (not `403 Forbidden`). The Board Vikunja adapter should distinguish an expired/invalid token from a missing route scope by checking `GET /api/v1/user`.

### Required Minimum Token Permissions

Discovered via `GET /api/v1/routes` on `v2.9.1`:

- **Restricted write profile (no destructive deletes of projects, views, buckets, tasks, comments, or labels):**
  - `other`: `["user", "users"]`
  - `projects`: `["create", "read_all", "read_one", "update", "projectusers", "views_buckets", "views_buckets_create", "views_buckets_update", "views_buckets_tasks", "views_buckets_tasks_update"]`
  - `projects_views`: `["create", "read_all", "read_one", "update"]`
  - `projects_views_tasks`: `["read_all"]`
  - `tasks`: `["create", "read", "read_all", "read_one", "update", "position"]`
  - `tasks_assignees`: `["create", "delete", "read_all"]` (removal is needed only for releasing active ownership or confirmed transfers; it does not delete users or tasks)
  - `tasks_comments`: `["create", "read_all", "read_one"]`
  - `labels`: `["create", "read_all", "read_one"]`
  - `tasks_labels`: `["create", "delete", "read_all"]` (untagging a label from a task; does not delete the label)
  - `tasks_relations`: `["create", "delete"]` (for adding and removing `board_needs` dependencies)
  - `tasks_attachments`: `["read_all", "read_one"]`
- **Read-only profile:**
  - `other`: `["user"]`
  - `projects`: `["read_all", "read_one", "projectusers", "views_buckets", "views_buckets_tasks"]`
  - `projects_views`: `["read_all", "read_one"]`
  - `projects_views_tasks`: `["read_all"]`
  - `tasks`: `["read", "read_all", "read_one"]`
  - `tasks_assignees`: `["read_all"]`
  - `tasks_comments`: `["read_all", "read_one"]`
  - `labels`: `["read_all", "read_one"]`
  - `tasks_labels`: `["read_all"]`
  - `tasks_attachments`: `["read_all", "read_one"]`

### Kanban Views, Stage Mapping, and `done` Flag Semantics

- Creating a project via `PUT /api/v1/projects` automatically creates a default Kanban view (`view_kind: "kanban"`, `bucket_configuration_mode: "manual"`) with three buckets (`To-Do`, `Doing`, `Done`) and sets `done_bucket_id` to the `Done` bucket.
- **View-scoped reads are mandatory (`AC-124`):** Direct `GET /api/v1/tasks/:id` returns `bucket_id: 0` because a task's bucket depends on the selected Kanban view. Board must read bucket membership from `GET /api/v1/projects/:id/views/:viewId/tasks` (which returns buckets containing their tasks) and move tasks via `POST /api/v1/projects/:id/views/:viewId/buckets/:bucketId/tasks`.
- **Bi-directional `done_bucket_id` coupling:**
  - Moving a task into `done_bucket_id` automatically sets `done: true` and `done_at`.
  - Moving a task out of `done_bucket_id` (for example to a separate `Cancelled` bucket or back to `Doing`) automatically clears `done: false`.
  - Setting `done: true` directly via `POST /api/v1/tasks/:id` automatically moves the task into `done_bucket_id` when `done_bucket_id` is configured.
  - Existing Vikunja projects whose Kanban view has `done_bucket_id: 0` (unset) or multiple Kanban views can still exhibit bucket/flag divergence, so Board must explicitly verify both the configured view's bucket and `done` flag on reads and after moves (`AC-125`, `AC-126`).

### Concurrency and Conflict Detection

- Vikunja `v2.9.1` does **not** return `ETag` headers on task endpoints and does not support `If-Match` conditional updates.
- Board must rely on best-effort `updated` timestamp prechecks and disclose best-effort assignment and conflict checks (`FR-02`, `FR-06`, `AC-83`, `AC-106`).

## 6. Limitations and Remaining Risks

1. **PTY dependency for password-free-argv user creation:** `vikunja user create` requires a TTY when omitting `-p`. The probe uses `python3`'s standard `pty` module on POSIX; the production TypeScript installer will need a clean cross-platform PTY strategy (or Windows ConPTY verification) before qualifying Windows native installs.
2. **Token expiration:** `PUT /api/v1/tokens` accepts an ISO-8601 `expires_at` timestamp (1 year in the probe). Production setup should surface token expiry in `faber-board doctor` and document rotation without recreating the instance.
3. **Untested modes:** Docker Compose (`vikunja/vikunja:2.9.1`), Linux native, Intel macOS native, and Windows native remain untested and must not be advertised until qualified on their respective environments (`AC-132`).
4. **Process identity after crash/reboot (`FR-12`, `AC-127`):** `vikunja` does not write a signed PID/identity file itself; the Board installer must record executable path, process start time, and config path, and verify both process metadata and `GET /api/v1/info` before reusing or stopping a managed process.
