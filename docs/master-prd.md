---
id: project.master_prd
type: master_prd
status: draft # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-18
---

# FaberSEP Board (`@fabersep/board`) — Master Product Requirements Document (PRD)

> **Purpose:** Defines the overarching vision, target users, core capabilities, end-to-end workflows, scope boundaries, and success criteria for `@fabersep/board`. This document explains **WHAT** the product does and **WHY** — low-level implementation details belong in `docs/architecture.md`.

---

## 1. Executive Summary & Vision

### 1.1 What is FaberSEP Board?
FaberSEP Board (`@fabersep/board`) is a standalone, open-source, **personal AI-agent task board** contract, CLI (`faber-board`), Model Context Protocol (MCP) server, and built-in **Executive Assistant ("Scout")** for a single developer/manager directing AI coding agents and autonomous runners. It runs locally on macOS, Linux, and Windows (Node.js runtime) or on the user's own self-hosted server, connecting personal self-hosted board backends—starting with a built-in Local SQLite board and self-hosted **Vikunja**, followed by MIT-licensed open-source alternatives such as **Kanboard** and **WeKan**—to AI coding clients (Antigravity, Claude Code, Claude Desktop, Codex, Cursor) and background runners through one consistent, role-scoped, non-destructive interface. In a later phase, optional **External Sync Bridges** pull the user's assigned tasks from company trackers (such as Jira, GitHub Issues, Linear, or Trello) into the personal board so AI agents work freely without touching shared company systems, and push clean summaries/status updates back on close when enabled.

### 1.2 Core Value Proposition
- **For a Solo Manager Directing AI Agents:** Run a private, personal task board locally (zero-setup built-in SQLite) or on your own server (e.g., Vikunja, Kanboard, WeKan) where AI coding agents can freely create sub-tasks, post structured progress, attach PR links, and move cards without risking shared company trackers or vendor lock-in. The product is intentionally designed for **a single owner managing AI agents**, not multi-user human team administration.
- **Built-in Executive Assistant (Scout):** Rather than forcing the manager to read hundreds of long agent comments across multiple projects, Scout watches the personal board independently (via polling or optional webhooks), runs deterministic triage first with zero LLM cost (plus optional pluggable model evaluation), handles low-risk routine hygiene within strict policy bounds, reports only what needs the manager's attention in concise briefs (in the user's configured `summary_language`), and relays the manager's decisions back onto cards so worker agents can continue.
- **For Autonomous Runner Operators:** Run unattended coding agents overnight on a local computer or 24/7 on a personal server against one stable queue, lease-based claiming, and content-integrity contract (`start_at`, `unattended`, `blocked_by`, `content_hash`), regardless of which personal board backend holds the cards.
- **Key Differentiator:** Unlike thin vendor-specific MCP wrappers or human-centric Kanban tools, FaberSEP Board combines a normalized personal-board lifecycle model, pluggable storage (SQLite by default, swappable via config to SQL or NoSQL databases later), startup-bound role profiles, hard non-destructive safety invariants (no delete tools), two-phase fail-closed write audit logging, and a two-way Executive Assistant—completely standalone, with zero requirement to adopt other FaberSEP tools.

---

## 2. Problem Statement & Value Pillars

### 2.1 The Core Problem
AI coding workflows break down at the coordination layer:
1. **Unsafe Direct Agent Access to Shared Trackers:** Connecting AI agents directly to a company's Jira or GitHub Issues risks noisy sub-card explosion, broken team workflows, and prompt-injected mutations. Agents need a personal, isolated workspace they can operate freely—separate from shared team systems.
2. **Vendor Fragmentation & Lock-In:** Solo developers running local or self-hosted boards (SQLite, Vikunja, Kanboard, WeKan) face incompatible schemas, column names, date fields, and APIs. Switching boards breaks agent prompts, scripts, and automation.
3. **Disconnected Scheduling & Execution:** Developers want to queue or schedule tasks from a laptop or mobile chat app (`start_at`) and let an autonomous runner pick them up safely without concurrent-claim races, stuck crashed leases, or post-approval content tampering.
4. **Attention Overload & Closing Bottleneck:** Multi-agent work produces far more cards and long comment threads than a single human can monitor. The bottleneck shifts from *producing* work to *triage, decisions, and closing work*. Without an assistant layer to filter noise, handle low-risk routine checks, and relay concise answers back to cards, unfinished work piles up.

### 2.2 Core Value Pillars
- **Pillar 1 (Personal Self-Hosted Board First, Provider-Agnostic Contract):** One canonical card model (including optional `parent_id` and `external_ref`), stage lifecycle (`cancelled` included), and MCP tool set across personal self-hosted backends (Local SQLite, Vikunja, Kanboard, WeKan), paired with tiered rule profiles (Level 0/1/2) so boards can stay lightweight or enforce full agent-native discipline.
- **Pillar 2 (Standalone Zero-Friction Setup & Pluggable Storage):** Works out of the box via `npx @fabersep/board init` using built-in Node.js SQLite (`node:sqlite`) with zero native addon compilation and zero dependency on other FaberSEP tools. Both the Local board and Scout's derived store sit behind a clean storage contract so SQL (PostgreSQL, MySQL) or NoSQL backends can be enabled later via configuration alone.
- **Pillar 3 (Least-Privilege Safety by Default):** Startup-bound role profiles (`owner`, `scout`, `runner`, `reviewer`, `readonly`, defaulting to `readonly`), zero destructive delete tools over MCP, host-mediated access for containerized runners, content-hash integrity on armed cards, and two-phase fail-closed JSONL write audit logs.
- **Pillar 4 (Two-Way Executive Assistant — Scout):** An independent monitoring and triage engine with deterministic-first (0% LLM) scoring, an optional pluggable-model **Card Evaluation Rubric**, bounded low-risk routine automation, CLI/MCP brief surfaces (`v0.2`), and two-way relay from Manager decisions back to worker cards.
- **Pillar 5 (Isolated External Sync Bridges — Later Phase):** Rather than exposing company trackers directly to AI agents, a final-phase bridge layer pulls the user's assigned tasks from Jira, GitHub Issues, Linear, or Trello into the personal board and optionally pushes clean summaries and status updates back when work closes.

---

## 3. Target Audience & Ecosystem

`@fabersep/board` is designed around a **single-manager, three-actor model**: one human Manager directing a fleet of AI worker agents, mediated by an Executive Assistant (Scout). Multi-user human team administration and enterprise RBAC are explicitly out of scope.

```mermaid
flowchart LR
    Manager["Manager / Single Owner<br/>(CLI, Chat Client, Future Cockpit)"] <--> Scout["Scout (Executive Assistant)<br/>(Polling/Webhooks, Rubric, Local Store)"]
    Manager <--> Board["@fabersep/board Core<br/>(CLI + MCP Server + Policy)"]
    Scout <--> Board
    Workers["Worker Agents & Runners<br/>(Interactive or Autonomous)"] <--> Board
    Board <--> Providers["Personal Board Backends<br/>(Local SQLite, Vikunja, Kanboard, WeKan)"]
    Board -. "Later Phase (Sync Bridges)" .-> External["External Team Trackers<br/>(Jira, GitHub Issues, Linear, Trello)"]
```

| Persona / Role | Context / Environment | Primary Goal | Key Touchpoints |
| :--- | :--- | :--- | :--- |
| **Manager (Single Owner)** | Mac/PC using AI coding clients, CLI, or future assistant cockpit | Set direction, approve high-risk/strategic decisions, review concise briefs without drowning in raw card logs | `npx @fabersep/board init`, `faber-board` CLI, `owner` profile MCP tools, Scout briefs & two-way replies |
| **Scout (Executive Assistant)** | Background local/server watcher consuming board activity via polling or webhooks | Evaluate cards using a defined rubric, handle low-risk routine hygiene automatically, escalate important decisions/risks to the Manager, and relay Manager answers back to cards | `scout` role profile, derived local SQLite store, evaluation rubric, two-way write-back |
| **Worker Agents & Autonomous Runners** | Interactive coding sessions or unattended local/server runners | Poll eligible cards, claim with an expiring lease, build changes, leave structured status + evidence, and resume once Manager decisions arrive | Lease-based `board_claim`/`board_release`, `runner` profile MCP/CLI, host-only credentials |
| **Automated PR Reviewer** | Scheduled or webhook-triggered review wrapper | Inspect card context, post review findings, and route fix rounds back to `ready` atomically | `reviewer` profile MCP tools (`board_send_back`) |
| **Adapter Maintainer / Contributor** | Open-source developer adding a new board backend | Implement a narrow adapter contract with explicit capability and trust flags and pass the shared conformance test suite | Adapter interface, conformance suite, `faber-board doctor` |

---

## 4. Core User Journeys

### Journey 1: Setup & First Value (Onboarding)
1. **Install & Initialize:** The user runs `npx @fabersep/board init` in a project or global config directory.
2. **Select Provider & Map Stages:** The user picks a personal board backend (Local SQLite for zero setup, or a self-hosted board such as Vikunja) and accepts or adjusts the suggested mapping from backend columns/labels to canonical stages (`ideas`, `backlog`, `ready`, `in_progress`, `in_review`, `waiting_human`, `waiting_release`, `done`, `cancelled`).
3. **Wire Clients & Verify:** The installer writes explicit startup-bound role profile entries for selected clients (Antigravity, Claude Code/Desktop, Codex, Cursor) and runs `faber-board doctor` to confirm read/write health and security hygiene.

### Journey 2: Daily Interactive & Scheduled Autonomous Loop
1. **Capture, Arm & Schedule:** From a desktop IDE or CLI, the owner creates or refines a card, sets its priority, optional dependencies (`blocked_by`), marks it `unattended`, and schedules `start_at` (recording a canonical `content_hash` and visible arm audit comment).
2. **Autonomous Execution:** An autonomous runner polls eligible cards (`stage = ready`, `unattended = true`, `start_at <= now`, valid `content_hash`, no active lease, all blockers `done`), acquires a timed lease via `board_claim`, pulls the repository via git, builds the change, and opens a pull request.
3. **Handback & Review:** The runner attaches the PR link, posts a concise summary comment, and atomically moves the card to `in_review` (or `waiting_human` if blocked), releasing its lease in the same operation. A reviewer either approves for owner sign-off or atomically returns it via `board_send_back`.

### Journey 3: Failure Modes, Security Boundaries & Recovery
1. **Misconfigured or Unreachable Backend:** If a token expires, rate limits trigger, or a backend is offline, `faber-board` uses bounded retries for transient failures and returns a structured, secret-free error without corrupting local config or partial state.
2. **Unauthorized, Prompt-Injected, or Tampered Write:** If a `runner` or `reviewer` attempts an out-of-scope action, or if an armed card's title/body is edited after approval (`needs_reapproval`), the policy layer rejects the call, writes nothing to the backend, and records a `denied` entry in the audit log.
3. **Audit Failure:** If the write audit log cannot record the pre-write `intent` line, the write operation fails closed with zero backend mutation.

---

## 5. Capability Overview

High-level map of the product's major capabilities. Detailed requirements live under `docs/features/` (for example `docs/features/01-core-board-and-mcp/prd.md`).

| Capability | Status | Feature Spec | Summary |
| :--- | :--- | :--- | :--- |
| **Core Personal Board Contract, Policy, CLI, Lease Claiming & `stdio` MCP** | `Planned (v0.1)` | [docs/features/01-core-board-and-mcp/prd.md](features/01-core-board-and-mcp/prd.md) | Canonical card model (`parent_id`, `external_ref`, `updated_since` included), stage mapping (`cancelled` included), pluggable storage interface (SQLite default), startup-bound role profiles, `board_arm` + `content_hash`, lease-based `claim`/`renew`/`release`, two-phase fail-closed audit log, CLI (`init`, `doctor`, CRUD), `stdio` MCP server, and initial personal-board adapter pair (`Local SQLite` + `Vikunja`) |
| **Scout — Built-in Executive Assistant** | `Planned (v0.2–v0.3)` | [docs/features/05-scout-assistant/prd.md](features/05-scout-assistant/prd.md) | Independent activity watcher (polling + optional webhooks), pluggable derived store (SQLite default, SQL/NoSQL via config later), deterministic-first (0% LLM) + optional pluggable-model Card Evaluation Rubric, `faber-board brief` CLI + Scout MCP tools (`v0.2a`), two-way Manager decision relay (`v0.2b`), configurable `summary_language` (English core), and bounded opt-in comment-only routine automation (`v0.3`) |
| **Remote Streamable HTTP MCP & Multi-Client Auth** | `Planned (v0.2b)` | Planned (`02-remote-http-mcp`) | Streamable HTTP server for personal server/LAN/mobile access, hashed per-caller bearer tokens, OAuth 2.1 compatibility strategy for mobile connectors, and `/health` endpoint |
| **Additional Open-Source Self-Hosted Board Adapters** | `Planned (v0.2b–v0.3)` | Planned (`04-provider-adapters`) | License-safe, self-hostable personal board alternatives starting with **Kanboard** (MIT, JSON-RPC, lightweight CI/conformance diversity in `v0.2b`) and **WeKan** (MIT, REST, `v0.3`), all passing the shared conformance suite |
| **Multi-Lane Runner Orchestration Helpers** | `Planned (v0.3)` | Planned (`03-runner-orchestration`) | `area` overlap avoidance across concurrent lanes and host-only context packet bundling (explicitly isolating untrusted non-allowlisted comments outside `content_hash`) |
| **Assistant Cockpit UI Surfaces** | `Deferred (v0.4)` | Planned (`06-cockpit-ui`) | Thin UI surfaces (attention inbox, hierarchy view, card mini-chat, morning brief) built on top of the stabilized Board + Scout engine APIs |
| **External Tracker Sync Bridges (Jira, GitHub Issues, Linear, Trello)** | `Deferred (v0.5+ / Last)` | Planned (`07-external-sync-bridges`) | Pull the user's assigned issues from company/external trackers into the personal board (`external_ref`), let AI agents work freely in local sub-cards without touching the external tracker, and optionally push clean summaries and status transitions back on close or milestone (auto-sync or manual approval) |
| **Cross-Provider Snapshot Export & Import** | `Deferred (v1+)` | Deferred | Canonical JSONL `export` and idempotent `import` with dependency ID remapping for migrating between personal board backends (explicitly low priority) |

---

## 6. Constraints & Operating Boundaries

- **Runtime / Platform Constraints:** Node.js `>=24` LTS (`OQ-05`), TypeScript, cross-platform (macOS, Linux, Windows). Uses built-in `node:sqlite` as the default zero-setup storage driver for both the Local board and Scout's derived store, behind a pluggable storage interface so SQL (PostgreSQL, MySQL) or NoSQL databases can be selected via configuration in later versions without changing core logic.
- **Privacy & Security Guarantees:** Zero telemetry; credentials and audit logs stored only in local user-only files (mode-600 on POSIX, user-only ACL on Windows) or OS secret stores (never committed to git, never printed in logs or errors); local-only by default; two-phase fail-closed JSONL audit logging for all CLI and MCP writes.
- **Packaging / Distribution:** Open-source Apache-2.0 license under the `fabersep` GitHub organization, distributed on npm as `@fabersep/board` (executable via `npx @fabersep/board` and `faber-board`).
- **Language & Localization Boundary:** All source code, documentation, system prompts, internal schemas, and audit logs are strictly in **English**. User-facing Scout summaries, briefs, and escalated questions honor a configurable `summary_language` setting (default `"en"`).
- **Ecosystem Decoupling:** Must run 100% standalone without `@fabersep/spec`, `@fabersep/memory`, or `@fabersep/atlas`. Closing or commenting on a card must **never** automatically emit proposals to `@fabersep/memory`.

---

## 7. Explicit Non-Goals (Scope Containment)

- **NG-01 (No Full Kanban Board Replacement GUI):** FaberSEP Board does not build a replacement Kanban board editor; users manage raw board administration in their chosen provider's native UI (or via CLI/MCP). Lightweight Manager cockpit surfaces for the Scout assistant (inbox, briefs, card Q&A) are deferred until after the Board + Scout core engine stabilizes.
- **NG-02 (No Embedded Autonomous Runner):** Executing coding agents, cloning git repositories, running tests, and opening PRs belong to an external runner consuming this contract, not inside `@fabersep/board`.
- **NG-03 (No Destructive MCP Tools):** Deleting cards, comments, labels, or projects is never exposed over MCP to any caller role.
- **NG-04 (No Automatic Memory Ingestion):** Closing or commenting on a card never automatically writes or proposes entries to `@fabersep/memory`.
- **NG-05 (No Priority on Cross-Provider Migration in v0.x):** Full `export`/`import` migration between providers is kept structurally possible by the canonical model but deferred past `v0.x` as low priority.
- **NG-06 (No Mandatory Cloud SaaS or Account):** Everything runs locally or on the user's own server; no hosted backend is required.
- **NG-07 (No Multi-User Human Team Management / Enterprise RBAC):** Designed strictly for a single Manager directing AI agents; human-to-human team assignment, multi-tenant permissions, and org billing are out of scope.

---

## 8. Success Metrics & Quality Signals

| Metric ID | Objective | Target / Signal | Measurement Method |
| :--- | :--- | :--- | :--- |
| **KPI-01** | Zero-friction standalone onboarding | A new developer configures a board and lists/creates a card from Antigravity or Claude Code in under 3 minutes via `npx @fabersep/board init` | Timed clean-environment onboarding check |
| **KPI-02** | Provider parity & contract integrity | 100% of supported adapters pass the shared adapter conformance suite (including trust-separated fallbacks, claim leasing, and `content_hash` normalization) | Automated CI conformance test suite |
| **KPI-03** | Security & policy enforcement | 100% of out-of-scope or tampered write attempts return permission/conflict errors with zero backend mutation and 100% two-phase audit coverage; zero delete tools exposed | Automated policy, lease & audit test suite |
| **KPI-04** | Multi-client MCP compatibility | All core read/write tools work cleanly in Antigravity, Claude Code, and Codex with deterministic `stdout` JSON-RPC output | Client smoke-test checklist per release |

---

## 9. Open Owner Decisions

| ID | Decision | Recommended Default |
| :--- | :--- | :--- |
| **OQ-01** | Initial `v0.1` adapter pair | **Decided (2026-12-16):** `Local (SQLite) + Vikunja (self-hosted AGPL-3.0)`; second self-hosted OSS alternative (`Kanboard`, MIT) in `v0.2b`; External Sync Bridges (`Jira`, `GitHub Issues`, etc.) deferred to the final phase (`v0.5+`) |
| **OQ-02** | Unset `start_at` eligibility rule | Unset `start_at` is never eligible; explicit `start_at <= now` required |
| **OQ-03** | Terminal `cancelled` stage | Include `cancelled` separate from `done`; only `done` satisfies `blocked_by` |
| **OQ-04** | `v0.1` transport scope | `stdio` only in `v0.1`; Streamable HTTP + remote auth in `v0.2b` |
| **OQ-05** | Minimum Node.js runtime floor | Node.js `>=24` LTS (built-in `node:sqlite`, zero native addons) |
| **OQ-06** | Research doc publication | Keep sanitized architectural analysis public; keep internal origin history out of this repo |
| **OQ-07** | Default `arm_requires` policy | `any_owner` (with visible arm comment + `content_hash`), with opt-in `cli_confirm` (TTY-only) |
| **OQ-08** | Clean initial git history before first push | **Resolved (2026-12-16):** Replaced with one clean root commit under a GitHub noreply author |
| **OQ-09** | Scout job description, routine authority bounds & evaluation rubric | **Drafted (2026-12-17):** Specified in `docs/features/05-scout-assistant/` (comment-only `v0.3` opt-in routine automation, no auto-decision timeouts, smart selective Layer B model, two-way `scout_reply` with allowlisted non-terminal stage moves) |
| **OQ-10** | Tiered board rule profiles (Level 0 / 1 / 2) | Default to Level 1 (lightweight conventions) on personal boards and Level 0 (passive) when attaching to an existing unstructured board; opt-in to Level 2 (full agent-native strict rules) via config |
| **OQ-11** | Pluggable storage backend for Local board & Scout | Default to embedded SQLite (`node:sqlite`, zero setup); isolate behind a clean storage contract so SQL (PostgreSQL/MySQL) or NoSQL drivers can be switched via config later |
