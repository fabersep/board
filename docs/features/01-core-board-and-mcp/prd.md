---
id: feature.core-board-and-mcp.prd
type: prd
feature: core-board-and-mcp
status: draft # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-16
---

# Core Board Contract, Policy, Lease Claiming, CLI & `stdio` MCP — Product Requirements Document (PRD)

> **Purpose:** Defines the intended behavior, user goals, functional requirements (`FR-XX`), boundaries, security threat model, and edge cases for the `v0.1` foundation of `@fabersep/board` (**WHAT** and **WHY**). Verification scenarios live in [acceptance_criteria.md](acceptance_criteria.md).

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Canonical Card Model & Stage Mapping (`cancelled` included)** | `v0.1` | `P0 (Must Have)` | All callers & adapters | `Planned` |
| **Trust-Separated Adapter Contract & Fenced Metadata Fallback** | `v0.1` | `P0 (Must Have)` | Interactive developers & adapter authors | `Planned` |
| **Startup-Bound Role Policy, `board_arm` Controls & `content_hash`** | `v0.1` | `P0 (Must Have)` | Owner, runner, reviewer, readonly callers | `Planned` |
| **Lease-Based Claiming, Renewal & Conflict Resolution** | `v0.1` | `P0 (Must Have)` | Autonomous runners & owners | `Planned` |
| **Two-Phase Fail-Closed Audit Log (CLI + MCP)** | `v0.1` | `P0 (Must Have)` | Operators & security auditors | `Planned` |
| **Standalone CLI (`init`, `doctor`, card commands) & `stdio` MCP** | `v0.1` | `P0 (Must Have)` | Antigravity, Claude Code/Desktop, Codex, Cursor | `Planned` |
| **Initial Adapter Pair & Conformance Suite** | `v0.1` | `P0 (Must Have)` | External users & maintainers | `Planned` |

---

## 2. Problem Statement & Value

### 2.1 Problem
Developers using AI coding agents today must either wire vendor-specific board integrations per tool (each with different schemas, column names, and unsafe full-access tokens) or manage tasks manually in chat without structured persistence, scheduling (`start_at`), lease-safe claiming, or content-integrity protection against prompt injection.

### 2.2 Expected Outcome
A developer running Node.js `>=24` LTS installs `@fabersep/board`, runs `npx @fabersep/board init`, selects a supported backend, and immediately gains a uniform, role-scoped, audited CLI and `stdio` MCP server across Antigravity, Claude, and Codex—with zero native addon compilation and zero dependency on any other FaberSEP tool.

---

## 3. Explicit Non-Goals

- **NG-01 (No Remote HTTP Server in Feature 01):** Streamable HTTP transport, remote bearer/OAuth authentication, and mobile direct connectors belong to Feature 02 (`v0.2`, `OQ-04`).
- **NG-02 (No Autonomous Runner Execution):** Polling loops, git cloning, container isolation, and PR creation belong to external runners consuming this contract, not inside Feature 01. Multi-lane `area` overlap avoidance and host-only context packet bundling (including filtering untrusted non-allowlisted comments) belong to Feature 03 (`v0.2`).
- **NG-03 (No Destructive MCP Operations):** No delete tool for cards, comments, labels, or projects is exposed via MCP under any role.
- **NG-04 (No Cross-Provider Migration in v0.1):** Full `export` / `import` migration tooling is deferred to `v1+`.
- **NG-05 (No Automatic Memory Proposals):** Card state changes never automatically write to or propose entries for `@fabersep/memory`.
- **NG-06 (No HMAC Metadata Signing or Author Allowlists in v0.1):** Optional HMAC signing and public-repo author allowlists for fallback metadata are deferred to a later feature; `v0.1` relies on trust-bearing storage for `unattended`, `content_hash`, and `arm_requires`.

---

## 4. Functional Requirements

### FR-01: Canonical Card Model, Lifecycle Stages & Dependencies
- Every card exposed through the CLI or MCP uses one canonical structure: identity (`id`, `key`, `project`, optional `parent_id`, optional `external_ref` for future external sync bridges), content (`title`, `description`, `comments`, typed `links`), lifecycle `stage`, scheduling (`priority` 1–5, `start_at`, `due_at`), coordination (`assignee_type`, `labels`, `blocked_by`, optional `area`, optional `spec_ref`), and execution/leasing metadata (`unattended`, `content_hash`, `lease` containing `runner_id`, `nonce`, `lease_until`, derived `running`, optional `stale_claim`, optional `needs_reapproval`, optional `model_hint`).
- Canonical lifecycle stages are: `ideas`, `backlog`, `ready`, `in_progress`, `in_review`, `waiting_human`, `waiting_release`, `done`, and `cancelled` (`OQ-03`).
- The `active` stage filter is explicitly defined as: `ready`, `in_progress`, `in_review`, and `waiting_human` (excluding `ideas`, `backlog`, `waiting_release`, `done`, and `cancelled`).
- Only cards in `done` satisfy a `blocked_by` dependency. A blocker in `cancelled` does **not** unblock dependent cards; dependents remain blocked until the owner removes or updates the dependency.
- A user-editable configuration file maps each backend's native columns/labels to canonical stages. Unmapped columns are surfaced transparently on reads without crashing; writes targeting an unmapped canonical stage fail with a validation error listing configured stage mappings.

### FR-02: Trust-Separated Adapter Contract, Metadata Fallback & Content Hash
- Every adapter declares its native capabilities (`start_at`, `blocked_by`, `priority`, `links`, `custom_labels`, `optimistic_concurrency`) and enforces a strict trust split:
  - **Trust-bearing fields** (`unattended`, `stage`, `lease`, `assignee_type`, `content_hash`, `arm_record`) must be stored **only** in permission-gated native storage (e.g., authenticated DB columns, server-side labels, or allowlisted structured comments). They are never read from an untrusted card description body. On comment-based providers, the `arm_record` (carrying `content_hash`, card ID, and `op_id`) is a structured comment that counts only when authored by the `owner` profile's identity or a `human_approvers` identity. A card is armed only when **both** the `unattended` flag and a valid `arm_record` are present, that `arm_record` is the most recent arm/disarm record by server order (`board_disarm` writes a structured disarm record), and the adapter can verify that the `unattended` flag/label has not been removed or replaced since the `arm_record` was posted (via provider timeline/label-removal events or a recorded flag state/version). Fail closed: an adapter that cannot observe changes to `unattended` or verify the recorded state/version declares that capability absent and yields no eligible cards. A native `unattended` label alone—or a re-added label after disarm or native removal—is never eligible. If an adapter cannot provide permission-gated storage for `unattended` or `stage`, it declares that capability absent and cards on that backend are never eligible for autonomous execution.
  - **Low-trust fields** (`blocked_by`, `area`, `spec_ref`, `model_hint`, and `start_at` when non-native) may be stored in a visible fenced markdown block tagged `faber-board` (`key: value` lines) at the end of the description. A non-native `start_at` can never trigger execution unless trust-bearing `unattended` and `stage = ready` are also set.
- Updating a card's description preserves existing human text, links, and valid metadata. If the fenced `faber-board` block is malformed, reads return a clear warning and treat its fields as absent (making the card ineligible), and writes refuse to overwrite the malformed block unless `owner` explicitly invokes `--repair`.
- Where the backend exposes an optimistic-concurrency stamp (`updated_at` or ETag), adapters verify it before writing and reject stale writes with a conflict error rather than silently overwriting concurrent human edits.
- **Canonical `content_hash`:** Computed **only** when `owner` invokes `board_arm` (or re-approves a `needs_reapproval` card via `board_arm`). `board_schedule` and `board_send_back` **never** compute or overwrite `content_hash`. The hash is SHA-256 over the adapter's canonicalized title and human description body (normalized line endings, trimmed trailing whitespace, `faber-board` fenced block excluded) and stored alongside trust-bearing/arm metadata. **Boundary:** `content_hash` covers title and description body only; comments from non-allowlisted authors remain untrusted input (Feature 03's context bundler must isolate them).

### FR-03: Interactive Setup (`init`) & Health Diagnostics (`doctor`)
- Running `faber-board init` (or `npx @fabersep/board init`) guides the user through selecting a backend provider, validating credentials, mapping native columns/labels to canonical stages, creating named startup profiles (including an explicit `owner` profile for interactive IDE clients), and optionally registering the `stdio` MCP server in detected AI clients (Antigravity, Claude Code, Claude Desktop, Codex, Cursor).
- `faber-board init --preview` prints planned config and client registration changes and exits with status 0 without creating or modifying files.
- Credentials and audit logs are stored only in user-only local files (mode-600 on POSIX; user-only ACL on Windows) or OS secret stores / environment variables—never written into project git repositories.
- Running `faber-board doctor` checks config validity, stage mapping completeness, backend connectivity, credential validity, user-only file permissions on secrets and audit log (mode-600 on POSIX, user-only ACL on Windows), audit log writability, and security hygiene—specifically warning when `owner`, `reviewer`, and `runner` profiles resolve to the same provider identity, or when any agent profile's credential resolves to an identity listed in `human_approvers`.

### FR-04: Standard CLI & `stdio` MCP Tool Surface
- The `stdio` MCP server writes JSON-RPC protocol messages strictly to `stdout` and sends any runtime diagnostics or warnings only to `stderr`.
- The `stdio` MCP server exposes read tools (`board_list`, `board_show`) and non-destructive write tools (`board_add`, `board_edit`, `board_move`, `board_comment`, `board_link`, `board_needs`, `board_arm`, `board_disarm`, `board_schedule`, `board_claim`, `board_renew`, `board_release`, `board_send_back`).
- `board_list` supports filtering by `stage`, `active`, `project`, `parent_id`, `assignee_type`, `priority`, `label`, `unattended`, `eligible`, and incremental `updated_since` (for efficient polling by Scout and external callers).
- **Fixed `eligible` rule (`OQ-02`):** A card is eligible if and only if: `stage == ready`, `unattended == true` **with a valid trust-bearing `arm_record`**, `start_at` is explicitly set and `start_at <= now` (unset `start_at` is **never** eligible; `board_schedule now` is the one-step way to queue a card), no active unexpired lease exists, `content_hash` matches the card's current canonicalized title and body, and every `blocked_by` card is in `done`. Any armed card whose current content does not match `content_hash` is excluded from `eligible` and reported as `needs_reapproval`.
- The CLI (`faber-board`) exposes equivalent human-readable and `--json` commands for all core read and write operations.
- No MCP tool deletes cards, comments, labels, or projects under any role.

### FR-05: Startup-Bound Role Policy, Arming Controls & Local Threat Model
- Every CLI and MCP invocation runs under a named profile (for example `--profile owner`) fixed at process startup in configuration or MCP client launch arguments. Role (`owner`, `runner`, `reviewer`, `readonly`, with `scout` reserved for Feature 05 in `v0.2`) and `runner_id` are never selectable or overridable via tool arguments.
- If no role profile is specified, the server defaults to **`readonly`** (fail-safe least privilege). Each role profile references its own credential entry.
- **Explicit role allowlists** enforced before any backend write:
  - `readonly`: read tools only; all write tools rejected.
  - `runner`: may read all cards; may invoke `board_claim` on an eligible `ready` + `unattended` card (its sole path into `in_progress`). On cards whose active lease it currently holds (and that remain in `in_progress`), it may only call `board_renew`, `board_release` (giving up without moving), `board_comment`, `board_link` (kind `pr` only), and atomic hand-back `board_move` (`in_progress -> in_review | waiting_human`, which releases the lease in the same operation). Cannot create cards, edit card title/description/priority, arm/disarm, or move cards to `done`.
  - `reviewer`: may read all cards; on cards currently in `in_review`, may post comments, move `in_review -> waiting_human`, or invoke the atomic `board_send_back` operation (transitions `in_review -> ready` and sets `start_at = now` in one step without recomputing `content_hash`). Cannot move cards to `done`.
  - `owner`: full non-destructive read and write access across all stages, and the **only** role allowed to invoke `board_arm` / `board_disarm` (setting/clearing `unattended` and computing `content_hash`) or recover `stale_claim` cards.
- **Arming controls (`board_arm`, `arm_requires`, `OQ-07`):**
  - `board_arm` records a distinct `arm` event in the audit log, computes and stores `content_hash`, and posts a visible arm comment on the card. Re-approving a `needs_reapproval` card requires an explicit `owner` `board_arm` call.
  - Config option `arm_requires` accepts `any_owner` (recommended default) or `cli_confirm`.
  - Under `cli_confirm`, invoking `board_arm` over MCP records only a pending arm request (does not set `unattended = true`); activating `unattended` requires either (a) an interactive CLI confirmation in a real terminal (TTY) displaying the card key and opening lines of content, with **no `--yes` flag and no non-interactive bypass** (non-TTY attempts are rejected and logged as `arm_confirm` `denied`), or (b) native-UI confirmation performed by a separately configured `human_approvers` identity distinct from the agent's credential.
- **Comment marker protection:** `board_comment` and `board_send_back` reject, for **every** role, any free-text comment body that the structured record parser would recognize as a `faber-board` record (using the same parser to prevent filter/parser drift, verified in the conformance suite, and logging a `denied` audit entry). Only `board_arm` (including pending-arm records under `cli_confirm`), `board_disarm`, `board_claim`, `board_renew`, `board_release`, and the lease-clear edit performed during runner hand-back (`board_move`) or `board_send_back` may emit or update structured record markers.
- **Local Threat Model (Explicit Boundary):** On a local developer machine, role profiles and `cli_confirm` contain prompt-injected MCP tool calls and non-TTY agent shell commands. They are **not** an operating-system sandbox against local code that already has direct filesystem access to config/secret files or can allocate a PTY. Additionally, `content_hash` protects title and description body only; comments from non-allowlisted authors remain untrusted.

### FR-06: Lease-Based Claiming, Atomic Hand-Back & Conflict Resolution
- `running` is a derived boolean (`lease_until > now`), backed by a lease record (`runner_id`, random `nonce`, `lease_until`). `runner_id` comes strictly from the startup profile.
- **Concrete defaults:** Default lease duration is **30 minutes**, recommended renewal interval is **10 minutes** via `board_renew`, and clock-skew allowance is **60 seconds** (all configurable).
- **Local SQLite adapter:** Acquires and renews leases inside an atomic database transaction.
- **Weak providers without compare-and-swap:** `board_claim` appends a structured claim comment authored by an identity on the configured runner allowlist, then re-reads comments in server-assigned order. The earliest unexpired valid claim comment wins (with `nonce` as deterministic tiebreak); losers detect conflict and back off without mutating stage.
- **Renewal without spam:** `board_renew` edits the runner's existing claim comment (or updates a permission-gated field) rather than posting new heartbeat comments.
- **Hand-back order & lease scope across stages:** On Local SQLite, a runner's `board_move` from `in_progress` to `in_review` or `waiting_human` releases the lease inside the same transaction. On weak providers (where stage move and lease release are two API calls), hand-back moves the stage **first** (`in_progress -> in_review | waiting_human`), then clears the lease comment. A lease is active only in `in_progress` (or in `ready` if a crash occurred mid-claim before moving to `in_progress`); any leftover lease on `in_review`, `waiting_human`, `waiting_release`, `done`, or `cancelled` is ignored as inactive and cleaned up on the next owner, reviewer (`board_send_back`), or runner write. Standalone `board_release` (abandoning work without moving) is permitted only while the card is still in `in_progress` and the caller holds the active lease.
- **Server-time expiry & owner-only recovery (`stale_claim`):** Lease expiration is evaluated against provider server timestamps with the 60-second clock-skew allowance. An expired lease surfaces as `stale_claim` and is never silently moved back to `ready`. Recovery is **owner-only**: the owner moves the card back to `ready` (clearing the stale lease) or to `waiting_human`.
- **Pre-write verification (`lease_lost`):** Before every `runner` write (`board_renew`, `board_release`, `board_comment`, `board_link`, `board_move`), the system re-verifies that the caller still holds the active lease and the card is still in `in_progress`; otherwise it returns a `lease_lost` conflict error and writes nothing.

### FR-07: Two-Phase Fail-Closed Write Audit Log
- Both CLI and MCP write operations pass through the exact same policy and audit pipeline.
- **Two-phase append:**
  1. Before calling the backend adapter, append an `intent` JSON line (containing `op_id`, UTC ISO-8601 timestamp, stable `caller_id`, role, tool/command name, target card key, and action summary) to the local user-only JSONL audit log (mode-600 on POSIX, user-only ACL on Windows). **This is the fail-closed gate:** if appending `intent` fails (unwritable path, disk full, lock failure), abort immediately with an explicit audit error and zero backend mutation.
  2. Policy-denied calls append a `denied` JSON line and return a structured permission error with zero backend mutation.
  3. After the backend call completes, append the `outcome` (`ok` or `error`) JSON line linked by `op_id`. If appending `outcome` fails after a backend write, return the operation result accompanied by a prominent audit-write warning.
- Concurrent writes from multiple CLI/MCP processes are serialized with atomic single-line appends and a lockfile so lines are never interleaved or truncated.
- Tokens, API keys, authorization headers, and raw credential values must never appear in audit logs or error output.

### FR-08: Initial Adapter Set, Timeouts, Retries & Conformance Parity
- `v0.1` ships on Node.js `>=24` LTS (`OQ-05`) with two production-ready personal-board adapters (`OQ-01`: **Local SQLite** via built-in `node:sqlite` behind a pluggable storage interface so SQL/NoSQL drivers can be added via config later, plus self-hosted **Vikunja** via its REST API) passing one shared behavioral conformance suite verifying CRUD, stage mapping, trust-separated fallbacks, `content_hash` normalization, lease claiming, incremental `updated_since` reads, and error handling. Second self-hosted open-source alternatives (starting with MIT-licensed **Kanboard** in `v0.2b`) run against the same conformance suite.
- Every remote backend request enforces a configurable request timeout (default 15 seconds) and bounded retries with exponential backoff (default **3 total attempts**) on transient errors (rate limits, 5xx, temporary network/lock contention) before returning a structured, secret-free error.
- CI enforces an open-source hygiene denylist check scanning both tracked files and git history (`git log` authors and commit messages) to prevent personal data, personal emails, private repo names, internal hostnames, or internal card numbers from being published (`OQ-08`).

---

## 5. Primary Execution Flow

```mermaid
flowchart TD
    A["CLI Command or stdio MCP Tool Call (Startup Profile)"] --> B{"Read or Write?"}
    B -->|Read| C["Adapter Read + Trust Split + Hash Check"]
    C --> D["Structured Output"]
    B -->|Write| E{"Policy, Role & Lease Valid?"}
    E -->|No| F["Append 'denied' Audit Line"]
    F --> G["Return Permission / Conflict Error (No Mutation)"]
    E -->|Yes| H{"Append 'intent' Audit Line?"}
    H -->|No| I["Fail Closed (No Backend Mutation)"]
    H -->|Yes| J["Adapter Write (Timeout + 3 Total Attempts + ETag Check)"]
    J --> K["Append 'outcome' Audit Line (Warn if Failed)"]
    K --> D
```

---

## 6. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **Missing or Corrupt Config File** | Returns a clear error naming the config path and suggesting `faber-board init` or `faber-board doctor`; makes no backend call |
| **Missing Startup Role Profile** | Defaults to `readonly` and rejects all write operations |
| **Unreachable Backend / Timeout / Expired Token** | Retries transient errors up to 3 total attempts within timeout, then returns a structured, secret-free error with no partial writes |
| **Unmapped Column on Read vs Write** | Reads surface the native column transparently without crashing; writes targeting an unmapped stage fail with a validation error |
| **Malformed `faber-board` Metadata Block** | Read returns a warning and treats fallback fields as absent (not eligible); write refuses to overwrite until `owner` runs `--repair` |
| **Concurrent Human Edit (ETag / `updated_at` Drift)** | Rejects stale write with a conflict error instead of silently overwriting human text |
| **Untrusted Description Attempts to Set `unattended`** | Ignored because `unattended` is trust-bearing and never parsed from description bodies |
| **Card Edited After Arming or During Review** | `content_hash` mismatch excludes card from `eligible`, rejects `board_claim`, and flags `needs_reapproval`; `board_send_back` never recomputes hash |
| **Concurrent Runner Claim** | SQLite atomic transaction or server-ordered claim comment + `nonce` tiebreak picks one winner; loser receives conflict and backs off |
| **Runner Crash / Lease Expiry** | Lease expires by server time (+60s skew); card surfaces `stale_claim` until owner moves it to `ready` (clearing lease) or `waiting_human` |
| **Human Drags Claimed Card Mid-Run** | Next runner write sees stage != `in_progress` (or lost lease), returns `lease_lost`, and writes nothing |
| **Non-TTY `cli_confirm` Attempt** | Rejected immediately with `arm_confirm` `denied` audit entry |
| **Audit Log Unwritable (Pre-Write vs Post-Write)** | Pre-write `intent` failure fails closed with zero mutation; post-write `outcome` failure returns result plus prominent audit-write warning |

---

## 7. Open Owner Decisions

| ID | Question | Impact | Recommended Default |
| :--- | :--- | :--- | :--- |
| **OQ-01** | Initial `v0.1` adapter pair | Personal-board ergonomics and immediate real-world testing | **Decided (2026-12-16):** `Local (SQLite) + Vikunja (self-hosted AGPL-3.0)`; `Kanboard` (MIT) in `v0.2b`; External Sync Bridges (`Jira`, `GitHub Issues`) in final phase (`v0.5+`) |
| **OQ-02** | Unset `start_at` eligibility | Runner scheduling safety vs one extra step | Never eligible without explicit `start_at <= now` |
| **OQ-03** | Terminal `cancelled` stage | Prevents discarded blockers from unblocking dependents | Include `cancelled` separate from `done` |
| **OQ-04** | `v0.1` transport scope | Local simplicity vs remote/mobile in v0.1 | `stdio` only in `v0.1`; Streamable HTTP in `v0.2b` |
| **OQ-05** | Minimum Node.js runtime | Zero native addons via built-in `node:sqlite` | Node.js `>=24` LTS |
| **OQ-06** | Research doc publication | Open-source hygiene | Sanitized analysis public; internal history private |
| **OQ-07** | Default `arm_requires` policy | IDE ergonomics vs injection friction | `any_owner` default + visible arm comment + `content_hash` |
| **OQ-08** | Clean initial git history before first push | Removes personal email and pre-scrub draft commit | **Resolved (2026-12-16):** Replaced with one clean root commit under GitHub noreply author |
