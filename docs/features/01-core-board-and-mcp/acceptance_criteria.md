---
id: feature.core-board-and-mcp.acceptance_criteria
type: acceptance_criteria
feature: core-board-and-mcp
status: draft # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-16
---

# Core Board Contract, Policy, Lease Claiming, CLI & `stdio` MCP — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavioral contract for Feature 01 using atomic **GIVEN / WHEN / THEN** scenarios. Serves as the shared verification truth for developers, reviewers, and AI coding agents.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status |
| :--- | :--- | :--- | :--- | :--- |
| `AC-01` | `FR-01` | Happy Path | List cards normalized into canonical stages and fields | `Pending` |
| `AC-02` | `FR-01` | Edge Case | Reading a card in an unmapped native column surfaces it transparently without crashing | `Pending` |
| `AC-03` | `FR-01` | Error Handling | Reject moving a card to an unmapped canonical stage | `Pending` |
| `AC-04` | `FR-01` | Edge Case | Blocker in `cancelled` does not unblock a dependent card | `Pending` |
| `AC-05` | `FR-02` | Happy Path | Persist low-trust fallback fields in a visible fenced `faber-board` block | `Pending` |
| `AC-06` | `FR-02` | Security | Untrusted description block cannot set trust-bearing `unattended` or `stage` | `Pending` |
| `AC-07` | `FR-02` | Edge Case | Preserve human description text, links, and metadata when updating a card | `Pending` |
| `AC-08` | `FR-02` | Edge Case | Reading a card with a malformed metadata block returns a warning and treats fields as absent | `Pending` |
| `AC-09` | `FR-02` | Error Handling | Writing metadata to a card with a malformed block is rejected without `--repair` | `Pending` |
| `AC-10` | `FR-02` | Error Handling | Stale optimistic-concurrency stamp rejects write instead of clobbering human edit | `Pending` |
| `AC-11` | `FR-03` | Happy Path | Interactive setup creates config, named profiles, stage map, and MCP registrations | `Pending` |
| `AC-12` | `FR-03` | Edge Case | Preview mode outputs planned setup changes without writing files | `Pending` |
| `AC-13` | `FR-03` | Happy Path | Doctor validates config, connectivity, stage mappings, permissions, and audit log | `Pending` |
| `AC-14` | `FR-03` | Security | Doctor warns when agent profiles share a provider identity with each other or `human_approvers` | `Pending` |
| `AC-15` | `FR-04` | Happy Path | `stdio` MCP advertises expected tools and serves add, comment, and show on `stdout` | `Pending` |
| `AC-16` | `FR-04` | Happy Path | Eligible queue filter honors `ready`, `unattended`, `start_at`, lease, and `blocked_by` | `Pending` |
| `AC-17` | `FR-04` | Edge Case | Card with unset `start_at` is excluded from `eligible` | `Pending` |
| `AC-18` | `FR-04` | Security | Editing an armed card's title or body excludes it from `eligible` and marks `needs_reapproval` | `Pending` |
| `AC-19` | `FR-04` | Security | `board_claim` rejects a card whose `content_hash` does not match its current text | `Pending` |
| `AC-20` | `FR-04` | Security | Content edited during review plus `board_send_back` still leaves the card `needs_reapproval` | `Pending` |
| `AC-21` | `FR-04` | Error Handling | No destructive delete tool exists on the MCP server under any role | `Pending` |
| `AC-22` | `FR-05` | Security | Missing startup role profile defaults to `readonly` and rejects writes | `Pending` |
| `AC-23` | `FR-05` | Happy Path | `runner` claims, links a PR, comments, and atomically moves to `in_review` releasing its lease | `Pending` |
| `AC-24` | `FR-05` | Error Handling | `runner` is blocked from moving a card to `done` | `Pending` |
| `AC-25` | `FR-05` | Error Handling | `runner` is blocked from commenting on a card whose lease it does not hold | `Pending` |
| `AC-26` | `FR-05` | Happy Path | `reviewer` atomically returns an `in_review` card to `ready` with `start_at = now` via `board_send_back` | `Pending` |
| `AC-27` | `FR-05` | Error Handling | `reviewer` is blocked from moving an `in_review` card to `done` | `Pending` |
| `AC-28` | `FR-05` | Error Handling | `reviewer` is blocked from commenting on a card outside `in_review` | `Pending` |
| `AC-29` | `FR-05` | Happy Path | `board_arm` writes an `arm` audit entry, stores `content_hash`, and posts a visible arm comment | `Pending` |
| `AC-30` | `FR-05` | Security | Under `cli_confirm`, `board_arm` over MCP creates only a pending request without arming | `Pending` |
| `AC-31` | `FR-05` | Security | Non-TTY confirmation under `cli_confirm` is rejected and logs `arm_confirm` `denied` | `Pending` |
| `AC-32` | `FR-05` | Security | Native-UI confirmation under `cli_confirm` counts only when authored by a `human_approvers` identity | `Pending` |
| `AC-33` | `FR-06` | Edge Case | Concurrent claim on Local SQLite grants lease to exactly one runner via atomic transaction | `Pending` |
| `AC-34` | `FR-06` | Edge Case | Concurrent claim on a weak provider elects earliest server-ordered comment (nonce tiebreak) | `Pending` |
| `AC-35` | `FR-06` | Edge Case | `board_renew` edits the existing claim comment without posting new comments | `Pending` |
| `AC-36` | `FR-06` | Edge Case | Expired lease surfaces `stale_claim` and does not silently auto-revert to `ready` | `Pending` |
| `AC-37` | `FR-06` | Happy Path | Owner recovers a `stale_claim` card by moving it back to `ready` and clearing the expired lease | `Pending` |
| `AC-38` | `FR-06` | Error Handling | Runner write returns `lease_lost` with zero mutation after native-UI drag out of `in_progress` | `Pending` |
| `AC-39` | `FR-07` | Happy Path | Allowed write records `intent` and `outcome: ok` JSONL lines linked by `op_id` with zero secrets | `Pending` |
| `AC-40` | `FR-07` | Error Handling | Failed backend write records `intent` followed by `outcome: error` linked by `op_id` | `Pending` |
| `AC-41` | `FR-07` | Edge Case | Concurrent writes from multiple processes serialize cleanly without interleaved JSON lines | `Pending` |
| `AC-42` | `FR-07` | Error Handling | Pre-write audit failure fails closed with zero backend mutation | `Pending` |
| `AC-43` | `FR-07` | Error Handling | Post-write audit failure returns backend result with an explicit audit warning | `Pending` |
| `AC-44` | `FR-08` | Happy Path | All `v0.1` adapters pass the shared conformance suite (including `content_hash` normalization) | `Pending` |
| `AC-45` | `FR-08` | Error Handling | Transient backend error retries up to 3 total attempts; permanent failure returns secret-free error | `Pending` |
| `AC-46` | `FR-02` | Security | Native `unattended` label without a valid `arm_record` is excluded from `eligible` | `Pending` |
| `AC-47` | `FR-05` | Security | Free-text `board_comment` containing a forged `faber-board` record marker is rejected and logged `denied` | `Pending` |
| `AC-48` | `FR-06` | Edge Case | Simulated crash between stage move and lease release on a weak provider does not block subsequent `board_send_back` | `Pending` |
| `AC-49` | `FR-02` | Security | Re-adding the `unattended` label in the native UI after `board_disarm` does not re-arm the card | `Pending` |
| `AC-50` | `FR-02` | Security | Removing and re-adding the `unattended` label in the native UI without `board_disarm` invalidates eligibility | `Pending` |
| `AC-51` | `FR-02` | Security | An adapter that cannot observe `unattended` flag changes or verify recorded state/version yields no eligible cards | `Pending` |

---

## 2. BDD Authoring Rules

1. **Behavior Over Implementation:** Describe observable user, CLI, or MCP outcomes—never internal class names, variable names, or private function signatures. Public CLI commands and MCP tool names are permitted as user-facing touchpoints.
2. **Atomic Scenarios:** Each scenario verifies **one** concrete observable outcome.
3. **Observable Assertions:** Assertions specify exact exit codes, structured responses, state transitions, or audit log records.

---

## 3. Detailed BDD Scenarios

### Group A: Canonical Model, Stages & Trust-Separated Fallbacks

#### Scenario AC-01: List cards normalized into canonical stages and fields
- **GIVEN:** A configured board backend containing cards across native columns mapped to `ready`, `in_progress`, and `done`
- **WHEN:** A caller invokes `board_list` (via MCP or CLI `--json`)
- **THEN:** The response returns structured card records using canonical stage names, normalized priority (1–5), labels, dependencies, and scheduling fields regardless of the underlying provider

#### Scenario AC-02: Reading a card in an unmapped native column surfaces it transparently without crashing
- **GIVEN:** A board backend containing a card in a native column that is not listed in the stage mapping config
- **WHEN:** A caller invokes `board_list` or `board_show`
- **THEN:** The read succeeds without error and exposes the card's native column alongside an unmapped stage indicator

#### Scenario AC-03: Reject moving a card to an unmapped canonical stage
- **GIVEN:** A board configuration where `waiting_release` is not mapped to any backend column
- **WHEN:** An `owner` caller invokes `board_move` targeting `waiting_release`
- **THEN:** The command fails with a validation error naming `waiting_release` and listing configured stages, and the card's backend state remains unchanged

#### Scenario AC-04: Blocker in `cancelled` does not unblock a dependent card
- **GIVEN:** Card A in `ready` (`unattended = true`, `start_at` in the past, valid `content_hash`) blocked by Card B, where Card B is moved to `cancelled`
- **WHEN:** A caller invokes `board_list` with `eligible = true`
- **THEN:** Card A is excluded from the eligible list because only `done` satisfies `blocked_by`

#### Scenario AC-05: Persist low-trust fallback fields in a visible fenced `faber-board` block
- **GIVEN:** A backend adapter whose declared capabilities do not include native `blocked_by` or `area`
- **WHEN:** An `owner` caller adds a `blocked_by` dependency and sets `area` on a card
- **THEN:** The fields are stored in a visible fenced `faber-board` block at the end of the description and returned identically by subsequent `board_show` and `board_list` calls

#### Scenario AC-06: Untrusted description block cannot set trust-bearing `unattended` or `stage`
- **GIVEN:** A card whose native permission-gated storage does not mark it `unattended`, but whose description body contains `unattended: true` inside a `faber-board` block
- **WHEN:** A caller invokes `board_show` or `board_list` with `eligible = true`
- **THEN:** `unattended` resolves to `false` and the card is excluded from `eligible`

#### Scenario AC-07: Preserve human description text, links, and metadata when updating a card
- **GIVEN:** An existing card containing human-written prose, attached links, and a valid `faber-board` metadata block
- **WHEN:** An `owner` caller edits the card's title or description text via `board_edit`
- **THEN:** Existing links and the `faber-board` metadata block remain intact alongside the updated human text

#### Scenario AC-08: Reading a card with a malformed metadata block returns a warning and treats fields as absent
- **GIVEN:** A card whose `faber-board` fenced block was corrupted by a manual edit
- **WHEN:** A caller invokes `board_show`
- **THEN:** The read succeeds with a structured warning and treats the fallback metadata fields as absent (making the card ineligible)

#### Scenario AC-09: Writing metadata to a card with a malformed block is rejected without `--repair`
- **GIVEN:** A card whose `faber-board` fenced block is malformed
- **WHEN:** An `owner` caller attempts a metadata-touching write without passing `--repair`
- **THEN:** The write is rejected with a validation error and the card's description remains unmodified

#### Scenario AC-10: Stale optimistic-concurrency stamp rejects write instead of clobbering human edit
- **GIVEN:** A backend adapter supporting optimistic concurrency (`updated_at` or ETag) where a human edits the card in the native UI after a caller read it
- **WHEN:** The caller submits a description update carrying the stale concurrency stamp
- **THEN:** The write fails with a conflict error and the human's native-UI edit remains untouched

---

### Group B: Setup, Diagnostics, MCP Surface & Eligibility

#### Scenario AC-11: Interactive setup creates config, named profiles, stage map, and MCP registrations
- **GIVEN:** A clean environment with no existing board configuration
- **WHEN:** The user completes `faber-board init`, selects a backend, confirms stage mappings, and chooses Antigravity and Claude Code
- **THEN:** A valid board config with an explicit `owner` startup profile is created, credentials are stored only in a user-only local secret location outside git, and the `stdio` MCP entry referencing `--profile owner` is registered in both clients

#### Scenario AC-12: Preview mode outputs planned setup changes without writing files
- **GIVEN:** A clean environment with no existing board configuration
- **WHEN:** The user runs `faber-board init --preview`
- **THEN:** The CLI prints the planned config and client registration changes and exits with status 0 without creating or modifying any files on disk

#### Scenario AC-13: Doctor validates config, connectivity, stage mappings, permissions, and audit log
- **GIVEN:** A configured `@fabersep/board` installation
- **WHEN:** The user runs `faber-board doctor`
- **THEN:** The CLI reports explicit pass/warn/fail checks for config syntax, backend reachability, credential validity, stage mapping completeness, user-only file permissions, and audit log writability

#### Scenario AC-14: Doctor warns when agent profiles share a provider identity with each other or `human_approvers`
- **GIVEN:** A configuration where `owner`, `reviewer`, or `runner` profiles resolve to the same provider identity (or match an identity listed in `human_approvers`)
- **WHEN:** The user runs `faber-board doctor`
- **THEN:** The CLI outputs a security warning identifying the overlapping profiles and explaining the reduced role separation

#### Scenario AC-15: `stdio` MCP advertises expected tools and serves add, comment, and show on `stdout`
- **GIVEN:** A configured `@fabersep/board` server started in `stdio` MCP mode with `--profile owner`
- **WHEN:** An MCP client lists available tools and invokes `board_add`, `board_comment`, and `board_show`
- **THEN:** The tool list includes all core read and non-destructive write tools, protocol messages appear exclusively on `stdout`, and the created card with its comment is returned canonically

#### Scenario AC-16: Eligible queue filter honors `ready`, `unattended`, `start_at`, lease, and `blocked_by`
- **GIVEN:** Four armed (`unattended = true`, valid `content_hash`) cards in `ready`: Card A (`start_at` in the past, unblocked, no lease), Card B (`start_at` in the future), Card C (blocked by an open card), and Card D (active unexpired lease)
- **WHEN:** A caller invokes `board_list` with `eligible = true`
- **THEN:** Only Card A is returned as eligible

#### Scenario AC-17: Card with unset `start_at` is excluded from `eligible`
- **GIVEN:** A card in `ready` with `unattended = true`, valid `content_hash`, no blockers, no lease, and no `start_at` timestamp
- **WHEN:** A caller invokes `board_list` with `eligible = true`
- **THEN:** The card is not returned as eligible until `start_at <= now` is explicitly set

#### Scenario AC-18: Editing an armed card's title or body excludes it from `eligible` and marks `needs_reapproval`
- **GIVEN:** An eligible card armed with a recorded `content_hash`
- **WHEN:** Anyone modifies the card's title or human description body without re-arming it
- **THEN:** `board_list` with `eligible = true` excludes the card and `board_show` reports `needs_reapproval = true`

#### Scenario AC-19: `board_claim` rejects a card whose `content_hash` does not match its current text
- **GIVEN:** A card in `ready` whose title or human description body was modified after arming
- **WHEN:** A `runner` profile invokes `board_claim` on that card
- **THEN:** `board_claim` rejects the call with a `needs_reapproval` error and leaves the card unclaimed

#### Scenario AC-20: Content edited during review plus `board_send_back` still leaves the card `needs_reapproval`
- **GIVEN:** An armed card in `in_review` whose description body is edited while awaiting review
- **WHEN:** A `reviewer` profile invokes `board_send_back` (moving the card to `ready` with `start_at = now`)
- **THEN:** `content_hash` is not recomputed, the card remains `needs_reapproval`, and `board_list` with `eligible = true` excludes it until `owner` re-arms via `board_arm`

#### Scenario AC-21: No destructive delete tool exists on the MCP server under any role
- **GIVEN:** A running `@fabersep/board` MCP server under any startup profile (including `owner`)
- **WHEN:** An MCP client inspects the advertised tool list
- **THEN:** No tool exists to delete cards, comments, labels, or projects

---

### Group C: Startup Roles, Policy Enforcement & Arming

#### Scenario AC-22: Missing startup role profile defaults to `readonly` and rejects writes
- **GIVEN:** A `@fabersep/board` MCP server or CLI command started without an explicit role profile
- **WHEN:** The caller invokes any write tool (such as `board_comment` or `board_move`)
- **THEN:** The call is rejected with a permission error naming `readonly`, zero backend mutation occurs, and a `denied` audit entry is recorded

#### Scenario AC-23: `runner` claims, links a PR, comments, and atomically moves to `in_review` releasing its lease
- **GIVEN:** An eligible card in `ready` and a caller started with a `runner` profile
- **WHEN:** The caller invokes `board_claim`, attaches a `pr` link via `board_link`, posts a summary via `board_comment`, and invokes `board_move` to `in_review`
- **THEN:** Each operation succeeds in order, the atomic move releases the lease in the same operation, the card ends in `in_review` with no active lease, and every write is recorded in the audit log

#### Scenario AC-24: `runner` is blocked from moving a card to `done`
- **GIVEN:** A card leased by a `runner` profile in `in_progress`
- **WHEN:** The caller invokes `board_move` targeting `done`
- **THEN:** The policy engine rejects the call with a permission error, leaves the backend unchanged, and logs a `denied` audit entry

#### Scenario AC-25: `runner` is blocked from commenting on a card whose lease it does not hold
- **GIVEN:** An `unattended` card in `ready` (or leased by another runner) and a caller started with a `runner` profile
- **WHEN:** The caller invokes `board_comment` on that card
- **THEN:** The policy engine rejects the call with a permission error, leaves the backend unchanged, and logs a `denied` audit entry

#### Scenario AC-26: `reviewer` atomically returns an `in_review` card to `ready` with `start_at = now` via `board_send_back`
- **GIVEN:** A card in `in_review` and a caller started with a `reviewer` profile
- **WHEN:** The caller invokes `board_send_back` with a review comment
- **THEN:** In one policy-checked operation, the comment is posted, the stage moves to `ready`, and `start_at` is set to `now` without recomputing `content_hash`

#### Scenario AC-27: `reviewer` is blocked from moving an `in_review` card to `done`
- **GIVEN:** A card in `in_review` and a caller started with a `reviewer` profile
- **WHEN:** The caller invokes `board_move` targeting `done`
- **THEN:** The policy engine rejects the call with a permission error, leaves the backend unchanged, and logs a `denied` audit entry

#### Scenario AC-28: `reviewer` is blocked from commenting on a card outside `in_review`
- **GIVEN:** A card in `in_progress` and a caller started with a `reviewer` profile
- **WHEN:** The caller invokes `board_comment` on that card
- **THEN:** The policy engine rejects the call with a permission error, leaves the backend unchanged, and logs a `denied` audit entry

#### Scenario AC-29: `board_arm` writes an `arm` audit entry, stores `content_hash`, and posts a visible arm comment
- **GIVEN:** A card in `ready` on a board configured with `arm_requires: any_owner`
- **WHEN:** An `owner` profile invokes `board_arm` on the card
- **THEN:** `unattended` becomes `true`, `content_hash` is stored, a visible arm comment is posted on the card, and an `arm` event is recorded in the audit log

#### Scenario AC-30: Under `cli_confirm`, `board_arm` over MCP creates only a pending request without arming
- **GIVEN:** A board configured with `arm_requires: cli_confirm` and an unarmed card in `ready`
- **WHEN:** An `owner` MCP client invokes `board_arm`
- **THEN:** Only a pending arm request is recorded, `unattended` remains `false`, and the card is excluded from `eligible`

#### Scenario AC-31: Non-TTY confirmation under `cli_confirm` is rejected and logs `arm_confirm` `denied`
- **GIVEN:** A board configured with `arm_requires: cli_confirm` and a card with a pending arm request
- **WHEN:** A non-interactive process (no TTY) invokes the CLI arm-confirm command
- **THEN:** The command exits non-zero without arming the card and appends an `arm_confirm` `denied` entry to the audit log

#### Scenario AC-32: Native-UI confirmation under `cli_confirm` counts only when authored by a `human_approvers` identity
- **GIVEN:** A board configured with `arm_requires: cli_confirm` and a `human_approvers` list distinct from agent profiles
- **WHEN:** An identity not in `human_approvers` applies the native arming label or confirmation action
- **THEN:** The card is not treated as armed and remains excluded from `eligible`

---

### Group D: Lease Claiming, Audit Log & Backend Resilience

#### Scenario AC-33: Concurrent claim on Local SQLite grants lease to exactly one runner via atomic transaction
- **GIVEN:** An eligible card in a Local SQLite board and two runners invoking `board_claim` concurrently
- **WHEN:** Both transactions execute against the SQLite database
- **THEN:** Exactly one runner receives the active lease and moves the card to `in_progress`, while the other receives a conflict error

#### Scenario AC-34: Concurrent claim on a weak provider elects earliest server-ordered comment (nonce tiebreak)
- **GIVEN:** An eligible card on a comment-based provider without native compare-and-swap and two allowlisted runners invoking `board_claim` concurrently
- **WHEN:** Both runners append claim comments and re-read server-ordered comments
- **THEN:** Only the runner with the earliest server-ordered valid claim comment (tiebroken deterministically by `nonce`) wins the lease; the loser receives a conflict error and does not mutate stage

#### Scenario AC-35: `board_renew` edits the existing claim comment without posting new comments
- **GIVEN:** A card currently leased by a runner on a weak provider
- **WHEN:** The runner invokes `board_renew` before `lease_until`
- **THEN:** The runner's existing claim comment is updated in place with the extended `lease_until`, and the total comment count on the card does not increase

#### Scenario AC-36: Expired lease surfaces `stale_claim` and does not silently auto-revert to `ready`
- **GIVEN:** A card in `in_progress` whose `lease_until` has passed according to provider server time (plus 60-second clock-skew allowance)
- **WHEN:** A caller invokes `board_show` or `board_list`
- **THEN:** The card remains in `in_progress` with `stale_claim = true` and `running = false`, awaiting owner recovery

#### Scenario AC-37: Owner recovers a `stale_claim` card by moving it back to `ready` and clearing the expired lease
- **GIVEN:** A card in `in_progress` marked `stale_claim = true`
- **WHEN:** An `owner` profile invokes `board_move` targeting `ready`
- **THEN:** The expired lease is cleared, the card moves to `ready`, and `stale_claim` becomes `false`

#### Scenario AC-38: Runner write returns `lease_lost` with zero mutation after native-UI drag out of `in_progress`
- **GIVEN:** A card claimed by a runner that a human subsequently moves to `waiting_human` in the provider's native UI
- **WHEN:** The runner attempts to post a comment, attach a PR link, renew, release, or move the card
- **THEN:** The pre-write verification returns a `lease_lost` conflict error and makes no backend mutation

#### Scenario AC-39: Allowed write records `intent` and `outcome: ok` JSONL lines linked by `op_id` with zero secrets
- **GIVEN:** A configured board with an active user-only audit log file and API credentials in the environment
- **WHEN:** An allowed write succeeds via CLI or MCP
- **THEN:** Two valid JSON lines linked by `op_id` (`intent` then `outcome: ok`) are appended with UTC timestamp, stable `caller_id`, role, tool/command name, and target key, containing zero credential values

#### Scenario AC-40: Failed backend write records `intent` followed by `outcome: error` linked by `op_id`
- **GIVEN:** A configured board where appending `intent` succeeds but the backend write fails with a provider error
- **WHEN:** An allowed write fails at the backend
- **THEN:** An `outcome: error` JSON line linked by the same `op_id` is appended to the audit log with zero credential values

#### Scenario AC-41: Concurrent writes from multiple processes serialize cleanly without interleaved JSON lines
- **GIVEN:** Two CLI or MCP processes executing allowed writes against the same audit log concurrently
- **WHEN:** Both writes append their `intent` and `outcome` records
- **THEN:** Every line in the JSONL audit log parses as valid JSON with no interleaved or truncated bytes

#### Scenario AC-42: Pre-write audit failure fails closed with zero backend mutation
- **GIVEN:** A configured board whose audit log path is unwritable
- **WHEN:** An `owner` caller invokes `board_add` or `board_move`
- **THEN:** Appending the `intent` line fails before calling the backend adapter, returns an explicit audit error, and leaves the backend unchanged

#### Scenario AC-43: Post-write audit failure returns backend result with an explicit audit warning
- **GIVEN:** A configured board where appending the pre-write `intent` line and executing the backend write both succeed, but appending the post-write `outcome` line fails
- **WHEN:** The write completes
- **THEN:** The caller receives the backend write result accompanied by an explicit audit-write failure warning

#### Scenario AC-44: All `v0.1` adapters pass the shared conformance suite (including `content_hash` normalization)
- **GIVEN:** Every adapter included in the `v0.1` release
- **WHEN:** The shared adapter conformance suite runs against each adapter (including line-ending and whitespace round-trip tests for `content_hash`)
- **THEN:** Every adapter passes all required CRUD, stage mapping, trust-separated fallback, lease claiming, and error-handling checks

#### Scenario AC-45: Transient backend error retries up to 3 total attempts; permanent failure returns secret-free error
- **GIVEN:** A remote backend returning transient rate-limit or 5xx responses, or remaining unreachable past the configured request timeout
- **WHEN:** A caller invokes `board_list` or `board_move`
- **THEN:** Transient errors are retried up to 3 total attempts with exponential backoff; if still failing or timed out, the tool returns a structured error naming the backend and reason with zero credential values and no partial state changes

#### Scenario AC-46: Native `unattended` label without a valid `arm_record` is excluded from `eligible`
- **GIVEN:** A card in `ready` on a comment-based provider where a user applied the native `unattended` label directly in the web UI without invoking `board_arm` (no valid `arm_record` comment exists)
- **WHEN:** A caller invokes `board_list` with `eligible = true`
- **THEN:** The card is excluded from the eligible list because a label alone is never sufficient to arm a card

#### Scenario AC-47: Free-text `board_comment` containing a forged `faber-board` record marker is rejected and logged `denied`
- **GIVEN:** A configured board and a caller under any role (`owner`, `runner`, or `reviewer`)
- **WHEN:** The caller invokes `board_comment` (or `board_send_back`) with a body containing a `faber-board` arm or claim structured record marker
- **THEN:** The call is rejected with a validation/permission error, no comment is posted to the backend, and a `denied` audit entry is recorded

#### Scenario AC-48: Simulated crash between stage move and lease release on a weak provider does not block subsequent `board_send_back`
- **GIVEN:** A leased card in `in_progress` on a weak provider where a simulated crash occurs right after hand-back moves the card to `in_review` and before the lease comment is cleared
- **WHEN:** A `reviewer` invokes `board_send_back` on that card
- **THEN:** The leftover lease on `in_review` is treated as inactive and cleared during send-back, leaving the card immediately eligible in `ready` without waiting for the 30-minute lease timeout

#### Scenario AC-49: Re-adding the `unattended` label in the native UI after `board_disarm` does not re-arm the card
- **GIVEN:** A previously armed card in `ready` that an `owner` disarms via `board_disarm` (recording a structured disarm record and removing `unattended`)
- **WHEN:** A collaborator re-applies the native `unattended` label in the provider's web UI without calling `board_arm`
- **THEN:** `board_list` with `eligible = true` excludes the card because the disarm record supersedes the earlier `arm_record`

#### Scenario AC-50: Removing and re-adding the `unattended` label in the native UI without `board_disarm` invalidates eligibility
- **GIVEN:** An armed card in `ready` whose `unattended` label is removed directly in the provider's native UI
- **WHEN:** The `unattended` label is later re-added in the native UI without a new `board_arm` call
- **THEN:** `board_list` with `eligible = true` excludes the card because the label-removal event occurred after the `arm_record` was posted

#### Scenario AC-51: An adapter that cannot observe `unattended` flag changes or verify recorded state/version yields no eligible cards
- **GIVEN:** An adapter in the conformance suite that declares flag-change observability absent and cannot verify a recorded flag state or version on the `arm_record`
- **WHEN:** `board_list` with `eligible = true` runs against a card carrying `unattended` and an `arm_record`
- **THEN:** The adapter fails closed and returns zero eligible cards
