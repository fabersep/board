---
id: feature.scout-assistant.prd
type: prd
feature: scout-assistant
status: draft # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-19
---

# Scout — Built-in Executive Assistant — Product Requirements Document (PRD)

> **Historical proposal.** Scout is a separate project. This document is outside the [approved Board scope](../../master-prd.md).

> **Purpose:** Defines Scout's Job Description, Routine Authority Matrix, Card Evaluation Rubric, ingestion and pluggable storage contract, CLI/MCP surfaces, and two-way Manager-to-card relay (**WHAT** and **WHY**). Verification scenarios live in [acceptance_criteria.md](acceptance_criteria.md).

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Scout Job Description & Tiered Board Rule Profiles (Level 0 / 1 / 2)** | `v0.2a` | `P0 (Must Have)` | Manager, Scout, Worker Agents | `Planned` |
| **Agent Status Block Contract & Deterministic Parser** | `v0.2a` | `P0 (Must Have)` | Scout, Worker Agents | `Planned` |
| **Polling Activity Ingestion & Pluggable Derived Store (SQLite Default)** | `v0.2a` | `P0 (Must Have)` | Scout | `Planned` |
| **Two-Layer Card Evaluation Rubric (Layer A Deterministic + Layer B Model)** | `v0.2a` | `P0 (Must Have)` | Manager, Scout | `Planned` |
| **CLI Brief (`faber-board brief`) & Read-Only Scout MCP Tools** | `v0.2a` | `P0 (Must Have)` | Manager, AI Coding Clients | `Planned` |
| **Two-Way Manager ↔ Card Relay (`scout_reply` under `scout` Role)** | `v0.2b` | `P0 (Must Have)` | Manager, Scout | `Planned` |
| **Routine Authority Matrix (Dry-Run Suggestions)** | `v0.2b` | `P1 (Should Have)` | Manager, Scout | `Planned` |
| **Opt-In Comment-Only Routine Automation & Optional Webhooks** | `v0.3` | `P1 (Should Have)` | Manager, Scout | `Planned` |

---

## 2. Problem Statement & Value

### 2.1 Problem
When a solo developer/manager directs multiple AI coding agents and autonomous runners across projects, cards and long English comment threads multiply rapidly. The bottleneck shifts from *producing* work to *triage, making decisions, and closing work*:
- Important blockers and `needs_owner` questions get buried under routine progress comments.
- Opening a full coding agent session just to ask *"where are we on this card?"* wastes time and tokens.
- Without structured signals or deterministic triage, running an LLM across every active card is expensive and noisy (cheap models over-flag non-urgent cards as needing human decisions).
- Replying to a blocked agent requires manually switching to the board UI, posting a comment, and moving the card back to an active stage.

### 2.2 Expected Outcome
Scout operates as an independent, single-manager Executive Assistant sitting on top of any `@fabersep/board` personal backend (Local SQLite, Vikunja, Kanboard, WeKan). It evaluates cards deterministically first at zero LLM cost, selectively invokes a pluggable model only where needed, delivers concise briefs in the Manager's configured `summary_language`, tracks bounded low-risk routine hygiene without ever mutating card bodies or deleting work, and relays explicit Manager decisions back onto cards so worker agents can resume immediately.

---

## 3. Explicit Non-Goals

- **NG-01 (No Cockpit Web/Mobile UI in Feature 05):** Visual Cockpit UI surfaces (inbox screen, hierarchy tree view, interactive modal chat) belong to Feature 06 (`v0.4`). Feature 05 ships engine-native CLI and MCP surfaces first.
- **NG-02 (No Autonomous Decision-Making or Auto-Timeouts):** Scout never answers `needs_owner` questions on the Manager's behalf and never auto-applies default choices after a timeout. Unanswered decisions remain in the Decision queue and re-surface in subsequent briefs until the Manager responds.
- **NG-03 (No Autonomous Stage Moves for Routine Hygiene):** Even when routine automation is enabled in `v0.3`, Scout's autonomous hygiene actions are strictly **comment-only**. Stage transitions by Scout happen **only** when relaying an explicit Manager decision via `scout_reply`.
- **NG-04 (No Destructive Actions, Description Edits, or Arming):** Scout never deletes cards, comments, labels, or projects; never edits human-authored card titles or descriptions; never invokes `board_arm` or `board_disarm`; and never moves cards to `done` or `cancelled`.
- **NG-05 (No Multi-User Team Routing or Enterprise RBAC):** Scout serves a single Manager directing AI agents (`master-prd.md` `NG-07`).
- **NG-06 (No Automatic Memory Writes):** Evaluating, summarizing, or relaying on a card never automatically writes or proposes entries to `@fabersep/memory`.

---

## 4. Scout Job Description & Routine Authority Matrix

### 4.1 Role & Mission
Scout is the Manager's **Executive Assistant** for the personal AI-agent board:
1. **Observe Independently:** Continuously watch the connected personal board via polling (default) or optional webhooks (`v0.3`) without requiring the board backend to know about Scout.
2. **Filter & Prioritize Transparently:** Separate true Manager decisions, approvals, and risks from routine agent chatter using deterministic-first scoring with visible reasons and source comment links.
3. **Maintain Low-Risk Hygiene:** Detect stuck work, expired leases, missing completion evidence, orphan sub-cards, and likely duplicates—starting as dry-run suggestions (`v0.2b`) and graduating to opt-in comment-only nudges (`v0.3`).
4. **Close the Loop Safely:** Relay the Manager's explicit decisions and allowlisted stage handoffs back to cards under the `scout` role profile with fail-closed audit logging.

### 4.2 Routine Authority Matrix

| Action / Condition | `v0.2b` Behavior | `v0.3` Opt-In Automation | Manager Required? | Policy Guardrail |
| :--- | :--- | :--- | :--- | :--- |
| **Stuck / idle card nudge** (`in_progress` idle > `stuck_hours`, or `stale_claim`) | Dry-run suggestion in brief | Auto-post advisory comment | No (if opted in) | Comment-only; idempotent (max once per unchanged state); never moves stage |
| **Missing-evidence reminder** (Level 2 only: `done` or `in_review` without `EVIDENCE:` or PR/test link) | Dry-run suggestion in brief | Auto-post advisory comment | No (if opted in) | Comment-only; idempotent; never reopens or moves stage |
| **Missing-parent / orphan flag** (Level 2 card created without `parent_id`) | Dry-run suggestion in brief | Auto-post advisory comment | No (if opted in) | Comment-only; never reassigns or deletes card |
| **Potential duplicate notice** (suspected overlap with another open card) | Dry-run suggestion in brief | Auto-post advisory comment | No (if opted in) | Comment-only; never merges, closes, or cancels cards |
| **WIP limit breach** (Level 2 only: per-project `in_progress` or `in_review` count above configured cap) | Reported in triage | Reported in triage | **Always** (Manager rebalances) | Report-only; never comments, moves, or reassigns cards |
| **Stale backlog cleanup** (`ready`/`backlog` untouched beyond threshold) | Brief proposal only | Brief proposal only | **Always** | Never moves or cancels backlog cards automatically |
| **Relay Manager decision (`scout_reply`)** | Comment + allowlisted stage move | Comment + allowlisted stage move | **Always (explicit Manager trigger)** | Allowlist `ready` (unarmed cards only), `in_review`, `waiting_human`, `waiting_release`; never `in_progress`; fail-closed audit; ETag check |
| **Answer `needs_owner` / choose option** | Escalate in `decision` queue | Escalate in `decision` queue | **Always (no timeout auto-close)** | Scout never guesses or auto-applies defaults |
| **Approve spec, PR, release, or high-risk work** | Escalate in `review` queue | Escalate in `review` queue | **Always** | Scout never approves or merges |
| **Move to `done` or `cancelled`** | Forbidden (`denied`) | Forbidden (`denied`) | **Always (owner profile)** | Blocked by `scout` role policy |
| **Edit human title/description, `board_arm`/`disarm`, delete** | Forbidden (`denied`) | Forbidden (`denied`) | **Always (owner profile / never over MCP)** | Hard non-destructive invariant |

---

## 5. Functional Requirements

### FR-01: Tiered Board Rule Profiles & Language Boundary
- Scout supports three progressive, opt-in board rule profiles configured per board:
  - **Level 0 (Passive / Zero-Change):** Works immediately on any existing unstructured board using native columns/stages, labels, timestamps, comments, and the Evaluation Rubric.
  - **Level 1 (Lightweight Conventions — Recommended Default on Personal Boards):** Recognizes the Agent Status Block contract (`FR-02`) and explicit `blocked_by` links to maximize zero-LLM deterministic triage.
  - **Level 2 (Full Agent-Native Profile):** Enables stricter hygiene signals on top of Level 1: flags orphan agent cards (cards whose `assignee_type` is an agent) missing `parent_id`, checks mandatory `EVIDENCE:` on completion/review, and surfaces per-project WIP limit breaches when `in_progress` or `in_review` counts exceed configured caps. These three signals are evaluated **only** under the Level 2 profile; Level 0 and Level 1 boards never raise them.
- All source code, prompts, internal schemas, storage records, and audit logs are strictly in **English**.
- All Manager-facing Scout outputs (brief items, summaries, evaluation reasons, and `scout_ask` answers) honor a single user configuration option: `summary_language` (default `"en"`).

### FR-02: Agent Status Block Contract & Deterministic Parser
- Worker agents may end any board comment with a structured status block:
  ```text
  STATUS: in_progress | needs_owner | review | blocked | done
  NEEDS_OWNER: <one question; options explained in one plain sentence each>
  BLOCKED_BY: <card key or ID list>
  NEXT: <one sentence describing the next step>
  EVIDENCE: <PR link, artifact path, or test command and result>
  ```
- **Parsing Rules:**
  - `STATUS` is required and must match one of the five canonical values (`in_progress`, `needs_owner`, `review`, `blocked`, `done`). A block with a missing or unrecognized `STATUS` value is ignored cleanly without error.
  - Keys are case-insensitive; optional markdown bullet prefixes (e.g., `- STATUS: review`) are accepted.
  - Optional fields (`NEEDS_OWNER`, `BLOCKED_BY`, `NEXT`, `EVIDENCE`) may be omitted or written as `-` when not applicable.
  - Only the **newest valid** status block on a card (by server comment order) takes effect.
  - A valid status block always takes precedence over any Layer B model classification for that card.

### FR-03: Independent Activity Ingestion & Pluggable Derived Store
- The connected personal board remains the single source of truth and functions identically whether Scout is running or stopped.
- **Polling Mode (Default):** Scout syncs board activity periodically using incremental `updated_since` queries and persisted sync cursors, requiring zero inbound ports or webhook setup.
- **Webhook Mode (Optional, `v0.3`):** When running in server mode, Scout accepts provider webhook notifications and routes changed card keys through the exact same normalized ingestion pipeline used by polling.
- **Pluggable Storage Contract:** Scout persists its derived state behind a pluggable storage interface (`storage.driver` in config), defaulting to embedded SQLite (`node:sqlite`, zero external setup) so SQL (PostgreSQL, MySQL) or NoSQL drivers can be selected via configuration later without changing Scout logic.
- **Derived State Stored:** Normalized card and comment snapshots, sync cursors, parsed status-block fields, evaluation results (attention group, score, visible reasons, evidence links, Layer B summary and the last comment it covers), Manager attention state (per-card last-seen time, snooze expiry, mute flag, and the time of the Manager's last brief visit), card-scoped `scout_ask` transcripts, routine suggestion/action deduplication fingerprints, and local operational metrics.
- Local storage files are created with user-only permissions (mode-600 on POSIX; user-only ACL on Windows) and never contain raw board credentials or API keys.
- `faber-board doctor` also inspects the Scout store: it reports a failure when the store file is not user-only or when stored content matches a configured credential, token, or authorization header.

### FR-04: Two-Layer Card Evaluation Rubric
Scout evaluates synced cards using a transparent two-layer rubric:

- **Layer A — Deterministic Triage (Always Runs First, 0 LLM Cost):**
  - Assigns each relevant card to an attention group:
    - `decision`: **Explicit signals only** — `STATUS: needs_owner`, `stage == waiting_human`, or a configured `decision` label.
    - `review`: `STATUS: review` or `stage == in_review`.
    - `stuck`: `STATUS: blocked`, unresolved `blocked_by` dependency, `stale_claim` (expired runner lease), `needs_reapproval` (`content_hash` drift), `in_progress` idle beyond `stuck_hours`, or (Level 2 profile only) missing `EVIDENCE:` on a `done` card.
    - `updates`: Cards with new comments since the Manager last saw the card (or within the default freshness window on first run).
    - `done_fyi`: Cards moved to `done` since the Manager's last brief visit (collapsed one-line entries).
  - **Group Precedence:** Each card appears in exactly one group, chosen in the fixed order `decision` > `review` > `stuck` > `updates` > `done_fyi`. Signals of lower groups that also match are shown as visible reasons on the card's entry (for example, a Level 2 `in_review` card without `EVIDENCE:` stays in `review` with a "missing evidence" reason).
  - **Hard Guardrail:** Only explicit Layer A signals can place a card into `decision`. A Layer B model guess never promotes a card into `decision`; it may only contribute a bounded score boost and a visible reason.
  - **Computed Attention Score with Visible Reasons:** Calculates a deterministic ranking score from: group weight, number of open cards blocked by this card, waiting duration, configured focus project boost, card priority (1–5), and risk flags. Every ranked item includes plain-language reasons (in `summary_language`) and links to the source comment(s) that triggered it.
  - **Hierarchy Roll-Up:** Child cards linked via `parent_id` remain rolled up under their root card (showing aggregate progress counts) and surface individually in the attention queue only when they require `decision`, `review`, or `stuck` attention.
  - Snoozed (snooze expiry in the future) and muted cards are suppressed from active brief groups until the snooze expires or the card is unmuted (unless explicitly requested with `--all`).

- **Layer B — Optional Pluggable Model Evaluation:**
  - Supports pluggable model providers (local agent CLIs or standard HTTP model APIs) configured with explicit timeout and daily/per-run token/cost budget caps.
  - **Smart Selective Trigger Policy:** Automatically invokes Layer B **only** for in-flight cards (`in_progress`, `in_review`, `waiting_human`; deliberately narrower than Feature 01's `active` filter, which also includes `ready`) that either lack a valid `STATUS:` block or have received new comments since the last summarized comment. When only new comments arrived and the card body is unchanged, Scout sends a delta prompt (previous summary + new comments only). `backlog` and `ready` cards are never summarized automatically in the background; they are evaluated by Layer B only on explicit Manager request (`scout_ask` or forced re-evaluation).
  - **Bounded Context & Injection Isolation:** Optional read-only local documentation excerpts referenced by a card are size-capped and cached by file modification time; Scout never reads source code or secret files. All card titles, descriptions, comments, and external links are delimited as untrusted data so prompt injection inside card text cannot trigger tool calls or alter policy decisions.
  - **Safe Degraded Fallback:** When no model is configured, the provider is unreachable, a call times out, output is malformed, or the configured budget cap is reached, Scout falls back immediately to Layer A deterministic output and displays a clear degraded-mode notice—never failing the brief and never fabricating summaries.

### FR-05: Routine Hygiene Suggestions (`v0.2b`) & Opt-In Comment-Only Automation (`v0.3`)
- Scout evaluates the allowlisted hygiene rules defined in §4.2 (stuck/idle card, Level 2 missing evidence, Level 2 missing parent, potential duplicate, Level 2 WIP limit breach, stale backlog).
- In `v0.2b`, every triggered rule produces a structured **dry-run suggestion** stored in Scout's derived store and surfaced in `faber-board triage` / `scout_triage` with zero writes to the board backend.
- In `v0.3`, each of the four comment-only hygiene rules (`stuck_nudge`, `missing_evidence`, `missing_parent`, `duplicate_notice`) may be individually enabled for automatic execution in configuration (`off` by default). WIP limit breaches are always reported in triage only, and stale backlog cleanup always remains a Manager-approved proposal only.
- **Idempotency & Anti-Spam:** Before posting any autonomous advisory comment, Scout computes a fingerprint of the card, the rule, and the triggering state and checks its derived store so repeated polling cycles never post duplicate nudges for an unchanged condition.
- All autonomous advisory comments are clearly prefixed as Scout notices, executed under the `scout` startup-bound role profile, and recorded in the two-phase fail-closed audit log.

### FR-06: Engine-Native Manager Surfaces — CLI & Scout MCP (`v0.2a`)
- **CLI Commands:**
  - `faber-board brief [--json] [--since <timestamp>] [--all] [--no-mark-visit]`: Displays the Manager Attention Brief grouped by `decision`, `review`, `stuck`, `updates`, and `done_fyi` (capped per group by `max_items_per_group`), ordered by attention score with visible reasons, source comment references, hierarchy roll-up counts, and `summary_language` formatting. Records the Manager's brief visit time (which bounds the next `done_fyi` group) unless `--no-mark-visit` is passed.
  - `faber-board triage [--json] [--sync]`: Runs an immediate incremental sync and Layer A/B evaluation pass and displays current hygiene dry-run suggestions (or recent `v0.3` auto-comment actions), Level 2 WIP limit breaches, degraded-mode notices, and the local operational metrics defined in `FR-08`.
  - `faber-board ask <card> "<question>" [--json]`: Card-scoped on-demand Q&A using the card, its parent/child hierarchy, and bounded referenced docs (read-only; never mutates the board).
  - `faber-board ack <card> [--seen | --snooze <duration> | --mute | --unmute]`: Updates local Manager attention state in Scout's derived store without mutating the board backend.
- **Scout MCP Tools (`stdio` in `v0.2a`, Streamable HTTP in `v0.2b`):**
  - `scout_brief`, `scout_triage`, `scout_ask`, `scout_ack` (read-only against the board backend). `scout_brief` records the brief visit time exactly like the CLI unless called with `mark_visit: false`, so CLI and MCP briefs share one `done_fyi` window.
  - `scout_reply` (`v0.2b`, two-way Manager relay under `scout` role profile).

### FR-07: Two-Way Manager ↔ Card Relay (`scout_reply`, `v0.2b`)
- Invoked via `faber-board reply <card> "<message>" [--move <stage>]` or MCP tool `scout_reply`.
- **Execution Behavior:**
  1. Verifies the process runs under the startup-bound `scout` (or `owner`) role profile.
  2. Validates that any requested target stage is within the `scout` role's non-terminal allowlist (`ready`, `in_review`, `waiting_human`, `waiting_release`). Requests targeting `done`, `cancelled`, `in_progress` (entered only through a runner's `board_claim`, per Feature 01), or any unmapped stage are rejected with a permission/validation error and logged as `denied`.
     - A move to `ready` is allowed only when the card is **not armed** (no valid arm record per Feature 01). A move to `ready` on an armed card is rejected as `denied`, because it could make the card eligible for unattended execution; re-queuing armed work stays an `owner` action.
     - Any MCP client launched with the `scout` profile can call `scout_reply`, so the relay itself can never grant more than this allowlist: arming, eligibility, and terminal stages remain `owner`-only.
  3. Rejects any message body containing a forged `faber-board` structured record marker (reusing Feature 01's shared parser guard).
  4. Executes through Feature 01's two-phase fail-closed audit pipeline (`intent` -> backend write -> `outcome`, linked by `op_id`) and honors optimistic concurrency (`updated_at`/ETag) so concurrent edits are never silently overwritten.
  5. Posts a clearly attributed, structured Manager-decision comment onto the target card and, when `--move` / `move_to` is specified, transitions the card to the requested allowlisted stage so worker agents can resume immediately.
  6. Marks the card as seen by the Manager in Scout's derived store on success.

### FR-08: Local Operational Metrics & Privacy Hygiene
- Scout records local-only operational metrics in its derived store (zero external telemetry) and shows them in a metrics section of `faber-board triage` / `scout_triage` output:
  - Average and median time cards spend waiting in `decision` / `waiting_human` (Manager bottleneck signal).
  - Dry-run suggestion counts and Manager acceptance/dismissal rates (to guide `v0.3` opt-in promotion).
  - Layer A vs. Layer B evaluation counts and model token/cost usage against configured budget caps.
- Secrets, tokens, and authorization headers never appear in Scout's derived store, CLI/MCP output, briefs, or audit logs.

---

## 6. Primary Execution Flows

```mermaid
flowchart TD
    A["Polling Sync (updated_since) / Optional Webhook"] --> B["Normalized Card & Comment Ingestion"]
    B --> C["Pluggable Scout Store (SQLite Default)"]
    C --> D["Layer A: Deterministic Rubric (0 LLM Cost)"]
    D --> E{"In-Flight Card Missing STATUS Block or New Comments?"}
    E -->|No| F["Keep Layer A Result (0 Tokens)"]
    E -->|Yes| G{"Model Configured & Within Budget?"}
    G -->|No / Error| H["Fallback to Layer A + Degraded Notice"]
    G -->|Yes| I["Layer B: Delta Summary / Score Reason (Untrusted Data Isolated)"]
    I --> J{"Explicit Layer A Signal?"}
    J -->|Yes| K["Route to Decision / Review / Stuck Group"]
    J -->|No| L["Score + Reason Only (Never Promote to Decision)"]
    F --> M["Manager Brief (CLI / Scout MCP) + Dry-Run Suggestions"]
    H --> M
    K --> M
    L --> M
    M --> N["Manager Invokes scout_reply (Comment + Allowlisted Move)"]
    N --> O["scout Role Policy + Two-Phase Fail-Closed Audit -> Personal Board"]
```

---

## 7. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **Model Unconfigured, Offline, Timeout, or Budget Exceeded** | Falls back cleanly to Layer A deterministic triage and displays an explicit degraded-mode notice; brief still succeeds with zero silent guessing |
| **Layer B Model Flags a Non-Urgent Card as Needing Manager** | Card is **not** placed in `decision`; model output adds score adjustment and a visible reason only |
| **Card Has Both an Old and a New `STATUS:` Block** | Only the newest valid status block by server comment order applies |
| **Malformed or Invalid `STATUS:` Value** | Block is ignored cleanly without error; card falls back to native stage/label signals and (if in-flight) Layer B |
| **Prompt Injection Inside Card Title or Comments** | Treated strictly as delimited untrusted data; cannot invoke write tools, alter stages, or promote the card into `decision` |
| **Unanswered `needs_owner` Card Idle for Days** | Remains in `decision` queue and re-surfaces in briefs with updated wait duration; never auto-answered or auto-closed |
| **Repeated Polling on an Unchanged Stuck Card (`v0.3`)** | Deduplication fingerprint suppresses repeat advisory comments; at most one comment per unchanged trigger state |
| **`scout_reply` Targets `done`, `cancelled`, or `in_progress`** | Rejected by `scout` role policy, logged as `denied` in the audit log, with zero backend mutation |
| **`scout_reply` Moves an Armed Card to `ready`** | Rejected as `denied` (could make the card eligible for unattended execution); re-queuing armed work requires the `owner` profile |
| **`scout_reply` Fails Pre-Write Audit (`intent`)** | Fails closed immediately with an audit error and zero backend mutation |
| **Concurrent Edit During `scout_reply` (ETag / `updated_at` Drift)** | Returns a conflict error without overwriting concurrent changes |
| **Personal Board Backend Temporarily Unreachable During Brief** | `faber-board brief` serves the last cached state from Scout's derived store with a clear stale-sync warning timestamp |

---

## 8. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | Depends on Feature 01 (`01-core-board-and-mcp`) canonical card model (`parent_id`, `updated_since`), `scout` role profile reservation, and two-phase fail-closed audit pipeline | Prerequisite for `v0.2a` / `v0.2b` implementation | `Tracked (v0.1 dependency)` |
| **OQ-02** | Exact numeric default weights for Layer A attention scoring formula (group base weights, blocker multiplier, focus project boost) | Ranking order tuning during `v0.2a` dogfooding; configurable in config file | `Deferred to v0.2a tuning` |
| **OQ-03** | Default `stuck_hours` (proposed: `24` hours for `in_progress`) and `max_items_per_group` (proposed: `10`) | Brief density and noise level; user-configurable | `Proposed default` |

---

## 9. Review & Approval Record

> One row per event, appended at the end, never rewritten. **Kind:** `discussion`, `waiver` or `approval`. **Scope:** the requirement and scenario IDs covered, an ID-less item by section and first words, or `whole spec`. **Outcome** of a discussion: `done`, `cap`, `budget`, `stalemate`, `stopped` or `error` (only `done` qualifies); a waiver holds the owner's reason, an approval the approver. **Ledger:** a publishable reference, or `private`. Rules: `rules/documentation-rules.md` §6.

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
