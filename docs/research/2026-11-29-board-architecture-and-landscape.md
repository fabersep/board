---
id: board.research.architecture_and_landscape
type: research
status: draft
last_updated: 2026-12-19
---

# FaberSEP Board — Architectural Analysis & Provider Landscape

> **Historical design.** The unified Board, Scout and runner scope is superseded. Use the [Master PRD](../master-prd.md) and [provider assessment](2026-12-19-provider-selection.md) for current decisions.

> **Purpose:** Captures the architectural rationale, provider capability matrix, security threat model, and multi-client connectivity topology for `@fabersep/board`.

---

## 1. Context & Motivation

Modern AI-assisted software development has a missing operational layer between **specifications/code** and **execution**: a structured, agent-ready **work board**.

- Teams and solo developers already use diverse boards (GitHub Issues/Projects, Vikunja, Trello, Jira, Linear, or local files).
- Each tool has its own API, column names, date fields, permission model, and quirks.
- AI coding agents (Antigravity, Claude Code/Desktop, Codex, Cursor) and autonomous runners (running overnight on a laptop or 24/7 on a server) need one stable, safe contract to read tasks, schedule runs (`start_at`), claim work with expiring leases, post progress/PR links, and hand items back for human review.
- Making `@fabersep/board` a **standalone open-source package** lets any developer adopt it without installing other FaberSEP tools, avoid vendor lock-in, and bind external runners to one stable contract.

---

## 2. Core Architectural Pillars

### 2.1 Canonical Card Model & Stage Mapping
Regardless of the underlying board tool, agents interact with one normalized card model:

| Group | Canonical Fields | Trust Class | Notes |
| :--- | :--- | :--- | :--- |
| **Identity** | `id`, `key`, `project` | Native | Human-readable key (e.g., `PROJ-12`) + provider ID |
| **Content** | `title`, `description`, `comments[]`, `links[]` | Untrusted user text | `links` typed by kind (`pr`, `spec`, `issue`, `url`) |
| **Lifecycle** | `stage` | Trust-bearing | Mapped via config: `ideas`, `backlog`, `ready`, `in_progress`, `in_review`, `waiting_human`, `waiting_release`, `done`, `cancelled` |
| **Scheduling & Ordering** | `priority` (1–5), `start_at`, `due_at`, `blocked_by[]` | Native / low-trust fallback | `start_at` triggers scheduled autonomous runs (only when card is also armed via trust-bearing `unattended`) |
| **Coordination** | `assignee_type` (`human` \| `agent` \| `unassigned`), `labels[]`, `area`, `spec_ref` | `assignee_type` trust-bearing; `area`/`spec_ref` low-trust | `area` helps parallel lanes avoid overlapping files |
| **Execution & Leasing** | `unattended`, `content_hash`, `lease` (`runner_id`, `nonce`, `lease_until`), derived `running`, `model_hint` | Trust-bearing (`model_hint` low-trust) | Prevents prompt-injected arming, post-approval tampering, and concurrent-runner races |

### 2.2 Provider Adapter Interface & Capabilities Matrix
Each backend implements a narrow adapter contract (`list`, `get`, `create`, `update`, `move`, `comment`, `link`, `add_dependency`, `claim`, `release`, `capabilities`).

| Provider | Native Columns/Stages | Native `start_at` | Native `blocked_by` | Native Priority (1–5) | Typical Setup |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Local (SQLite)** | Yes (`node:sqlite`) | Yes | Yes | Yes | Zero external setup; single file |
| **GitHub Issues / Projects** | Labels (v0.1) / Projects v2 (v0.2) | Fallback / custom field | Sub-issues or fallback | Labels / custom field | Token + repo/project |
| **Vikunja** | Yes (Kanban buckets) | Yes | Yes (`blocked` relation) | Yes (1–5) | Self-hosted URL + API token |
| **Trello** | Yes (Lists) | Yes (`start` field) | Fallback | Labels fallback | API key + token + board ID |
| **Linear** | Yes (Workflow states) | Custom / fallback | Yes (`blocks` relation) | Yes (0–4 mapped) | API key + team ID |
| **Jira** | Yes (Workflow statuses) | Start date field | Yes (Issue links) | Yes (mapped) | Site URL + email + API token |

**Trust-Separated Metadata Fallback Strategy:**
- **Trust-bearing fields** (`unattended`, `stage`, lease/claim, `assignee_type`) must live ONLY in permission-gated native storage (e.g., maintainer/triage-only labels, authenticated DB columns, or allowlisted runner comments). They are never read from an untrusted issue body.
- **Low-trust fields** (`blocked_by`, `area`, `spec_ref`, `model_hint`, and optionally `start_at` when gated by trust-bearing `unattended`) may be stored in a visible fenced block (` ```faber-board `) at the end of the description so they survive sanitizers (such as Jira ADF) that strip HTML comments.

### 2.3 Multi-Client & Mobile Connectivity Topology
1. **Local Desktop / IDE Agents (Antigravity, Claude Code, Claude Desktop, Codex, Cursor):**
   - Primary transport (`v0.1`): **`stdio` MCP** with protocol traffic strictly on `stdout` and any runtime warnings on `stderr`.
   - Optional (`v0.2`): **Streamable HTTP MCP** for shared server instances.
2. **Autonomous Runner (Developer PC overnight or 24/7 Linux Server):**
   - Connects via host CLI or MCP under a startup-bound `runner` profile with a fixed `runner_id`.
   - **Container isolation rule:** An unattended coding-agent container never receives board tokens or direct MCP access. The host runner fetches card context, executes the agent, and posts results on the host after completion.
3. **Mobile / Remote Chat Clients (`v0.2`):**
   - **Pattern A (Server-Side Remote Session):** Mobile client steers an agent running on the user's own host, which connects locally via `stdio` or loopback.
   - **Pattern B (Direct Remote MCP):** Streamable HTTP over HTTPS behind a user-configured tunnel/reverse proxy with hashed bearer tokens or OAuth 2.1.

### 2.4 Security, Scopes & Prompt-Injection Containment
- **Startup-bound profiles:** Role (`owner`, `runner`, `reviewer`, `readonly`) and `runner_id` are fixed at process startup via `--profile <name>`. Missing role defaults to `readonly`.
- **Content integrity (`content_hash`):** Arming a card records a SHA-256 hash of canonicalized title + human description body; any subsequent edit invalidates eligibility (`needs_reapproval`).
- **Arming controls (`arm_requires`):** Supports `any_owner` (visible arm comment + `arm` audit event) or `cli_confirm` (interactive real-TTY prompt with no `--yes` bypass, or native-UI confirmation by a separate `human_approvers` identity).
- **Local threat model honesty:** Local role profiles contain prompt-injected MCP tool calls; they are not an OS sandbox against local code with direct filesystem, PTY, or secret-file access.
- **Two-phase fail-closed audit:** Writes append an `intent` JSONL line before calling the backend (aborting with zero mutation if unwritable) and an `outcome` line afterward, protected by lockfile + atomic line appends across CLI and MCP.

### 2.5 Standalone First, Optional Ecosystem Synergy
- **Zero hard dependencies** on `@fabersep/spec`, `@fabersep/memory`, or `@fabersep/atlas`.
- Optional `spec_ref` and `area` fields allow loose integration when those tools are present.
- Closing or commenting on a card never automatically proposes entries to `@fabersep/memory`.
- Cross-provider `export` / `import` migration is structurally enabled by the canonical model but intentionally deferred to `v1+`.
