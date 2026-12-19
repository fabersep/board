# FaberSEP Board + Scout (Executive Assistant) — Architecture Decisions & Phased Plan

> **Historical design.** The unified Board, Scout and runner scope is superseded. Use the [Master PRD](../master-prd.md) and [provider assessment](2026-12-19-provider-selection.md) for current decisions.

> Date: 2026-12-13 (Updated: 2026-12-16)
> Status: Draft planning document (no implementation code yet)
> Scope: Captures the architectural decisions for the personal AI-agent board contract, the built-in Scout Executive Assistant, self-hosted open-source board alternatives, pluggable storage, deferred External Sync Bridges, and the phased roadmap.

---

## 1. Confirmed Product & Architecture Decisions

### D-01: Single Unified Project (`@fabersep/board`)
The board contract/CLI/MCP layer and the Scout assistant layer live in **one unified open-source repository** (`@fabersep/board`) instead of two separate projects.
- **Why:** Both layers share the exact same personal board adapters, canonical card/stage model, structured status-block contract, and non-destructive policy/audit layer. Keeping them in one package eliminates duplicate adapters and protocol drift.

### D-02: Single-Manager, AI-Agent-Fleet Scope
`@fabersep/board` is built strictly for **one human Manager directing AI coding agents and autonomous runners**, not for multi-user human team administration or enterprise RBAC.
- **Three actors only:**
  1. **Manager (Single Owner):** Sets direction, makes high-risk or strategic decisions, reviews concise briefs.
  2. **Scout (Executive Assistant):** Watches the personal board independently, handles low-risk routine hygiene within strict policy bounds, reports important items to the Manager without detail overload, and relays the Manager's answers back onto cards.
  3. **Worker Agents / Runners:** Claim eligible cards on the personal board, execute work, leave structured status updates + evidence, and resume when decisions arrive.

### D-03: English-Only Core, Configurable Summary Language
All source code, documentation, system prompts, internal schemas, and audit logs are strictly in **English**.
- User-facing Scout outputs (card summaries, briefs, escalated questions) respect a single user configuration option: `summary_language` (default `"en"`; e.g., `"tr"`, `"de"`, `"es"`).

### D-04: Personal Self-Hosted Board First, External Trackers as Sync Bridges (Updated 2026-12-16)
AI coding agents and autonomous runners **never** connect directly to a company's shared tracker (such as corporate Jira or GitHub Issues), where autonomous sub-card creation or status churn could disrupt team workflows.
- **Primary Agent Workspace (v0.1+):** A **personal board** running on the user's own computer (built-in **Local SQLite**) or their own server (self-hosted open-source boards starting with **Vikunja**, followed by MIT-licensed alternatives such as **Kanboard** and **WeKan**). Agents can freely split work into sub-cards, iterate, comment, and close tasks inside this isolated workspace.
- **External Sync Bridges (Final Phase — v0.5+):** Optional pull/push bridges connect the personal board to external trackers (Jira, GitHub Issues, Linear, Trello):
  1. **Pull:** Import the user's assigned external issues into the personal board as linked cards (`external_ref`).
  2. **Work Locally:** Break 1 external ticket into as many local sub-cards as needed and run AI agents freely with zero noise on the external tracker.
  3. **Controlled Push-Back:** When the linked parent card updates or closes on the personal board, optionally (auto-sync setting or manual confirmation) post a clean summary and status update back to the linked Jira/GitHub issue.

### D-05: Tiered Board Rule Profiles (Level 0 / 1 / 2)
Rules remain **progressive and opt-in** so users can adopt them at their own pace:
- **Level 0 — Passive / Zero-Change:** Works immediately on an existing unstructured board using native fields (stage mapping, labels, timestamps, comments) and Scout's Evaluation Rubric.
- **Level 1 — Lightweight Conventions (Recommended Default on Personal Boards):** Opt-in structured signals such as a short `STATUS:` block at the end of agent comments and explicit `blocked_by` links. Reduces LLM cost and increases deterministic triage accuracy.
- **Level 2 — Full Agent-Native Profile:** Enforces `parent_id`/root hierarchy on agent-created cards, mandatory structured status + evidence on completion, WIP limits per project, risk-tiered escalation, and full two-way Manager ↔ Scout ↔ Board automation.

### D-06: Independent Board Operation (Polling + Optional Webhooks)
The underlying personal board operates completely independently of Scout. Scout consumes board activity through one normalized ingestion pipeline fed by two modes:
- **Polling (Default):** Periodic incremental sync (`updated_since` / cursor) requiring zero server exposure or webhook setup.
- **Webhooks (Optional / Server Mode):** Provider webhook listeners that trigger immediate delta ingestion for changed cards.

### D-07: Pluggable Storage Layer — Embedded SQLite Default, SQL/NoSQL Later via Config (Updated 2026-12-16)
While the connected personal board remains the **single source of truth** for tasks, both the built-in Local board and Scout's derived operational store use **embedded SQLite (`node:sqlite`) by default** for zero-setup installation.
- **Pluggable contract:** Persistence is isolated behind a clean storage interface (`storage.driver` in config) so users can later switch to external **SQL** databases (PostgreSQL, MySQL) or **NoSQL** stores (document databases) via configuration alone without rewriting Scout or Board logic.
- **Scout derived state:** Normalized card/comment cache and sync cursors, evaluation history (score, health state, evidence links), Manager attention state (`last_seen_at`, `snoozed_until`, `muted`, `last_visit_at`), card-scoped mini-chat transcripts, operational metrics, and two-way write audit references.

### D-08: Two-Way Executive Assistant (Bounded Write-Back & Earned Autonomy)
Scout is **not** strictly read-only. Acting under a dedicated `scout` policy profile (with the same non-destructive invariants and two-phase fail-closed audit log as every other role):
- **Phase 2 (`v0.2b` — Manager-Driven Relay & Dry-Run Suggestions):** Scout relays the Manager's explicit decisions, clarifications, and approvals back onto cards (structured comments + allowlisted stage transitions) so worker agents resume immediately. Routine hygiene actions start as **dry-run suggestions** only.
- **Phase 3 (`v0.3` — Earned Routine Automation):** Explicitly allowlisted, low-risk, reversible routine actions defined in Scout's Job Description (e.g., flagging missing evidence, nudging stale cards) may run automatically once validated, while never deleting cards, editing human-authored descriptions, or auto-approving high-risk work.

### D-09: Deterministic-First, Pluggable-Model Card Evaluation Rubric (Updated 2026-12-16)
Scout evaluates cards using a transparent, two-layer **Evaluation Rubric**:
1. **Layer A — Deterministic Triage (Default, Zero LLM Cost):** Explicit `STATUS:` block, `waiting_human` stage, `stale_claim`, idle duration, blocker count, dependency state, and `last_seen_at`. Handles the majority of triage instantaneously at zero token cost.
2. **Layer B — Optional Pluggable Model Rubric:** Invoked only for ambiguous cards, concise summaries, or on-demand Q&A, supporting both local agent CLIs and standard model APIs. **Hard guardrail:** A model's guess alone never promotes a card into the "Decision Needed" queue—only explicit signals (`STATUS: needs_owner`, `waiting_human`, or `decision` label) do; model output adds score and visible evidence/reasoning.

### D-10: UI Surfaces Deferred Until Core Engine Stabilizes (CLI Brief + Scout MCP First)
Web/mobile Cockpit UI work is deferred to `v0.4` until the Board Core + Scout Engine contracts, storage, and rubric are solid. To deliver daily Manager value immediately in `v0.2`, Scout ships two lightweight engine-native surfaces first: `faber-board brief` (CLI) and Scout MCP tools (`scout_brief`, `scout_triage`, `scout_reply`).

---

## 2. Open-Source Self-Hosted Personal Board Landscape (License-Safe)

To keep `@fabersep/board` genuinely provider-agnostic and easy for any developer to self-host locally or on a personal server with zero commercial/proprietary licensing friction:

| Personal Board | License | API / Paradigm | Self-Host Footprint | Role in `@fabersep/board` |
| :--- | :--- | :--- | :--- | :--- |
| **Built-in Local SQLite** | Public domain (SQLite) | Direct `node:sqlite` (pluggable storage) | Zero setup (no Docker/server) | **`v0.1` Default** — instant onboarding for any user |
| **Vikunja** | **AGPL-3.0** (true OSS, no paywalled SSO) | Rich REST API + webhooks | Single Go binary / Docker + SQLite or Postgres | **`v0.1` First Self-Hosted Target** — primary real-world test board |
| **Kanboard** | **MIT** (permissive OSS) | JSON-RPC API (full CRUD) | Docker + SQLite | **`v0.2b` 2nd Self-Hosted Alternative** — proves contract across Direct DB + REST + JSON-RPC and provides fast CI/conformance testing |
| **WeKan** | **MIT** (permissive OSS) | REST API + webhooks | Docker + MongoDB (classic Trello-style UI) | **`v0.3` Recommended OSS Alternative** — popular MIT Trello-style personal board |
| **Plane (Community Ed.)** | **AGPL-3.0** (open-core) | Full REST API | Heavier stack (Postgres + Redis + services) | **User Recommendation / Future Community Adapter** — good for Jira-like self-hosted workflows |

> **Why Planka is excluded from core recommendations:** Planka moved to a source-available Fair Use license (not OSI-approved open source) and is excluded on licensing grounds. [Official API documentation](https://docs.planka.cloud/docs/category/api-reference/) is available.

---

## 3. Layered System Architecture

```mermaid
flowchart TB
    subgraph L4["Layer 4: External Sync Bridges (Final Phase — v0.5+)"]
        Bridge["Pull Assigned Issues & Controlled Push-Back<br/>(Jira, GitHub Issues, Linear, Trello)"]
    end

    subgraph L3["Layer 3: Manager Surfaces (v0.2 CLI/MCP -> v0.4 Cockpit UI)"]
        Thin["v0.2: faber-board brief CLI + Scout MCP Tools"]
        UI["v0.4: Manager Cockpit UI (Inbox, Tree, Mini-Chat)"]
    end

    subgraph L2["Layer 2: Scout — Executive Assistant (v0.2–v0.3)"]
        Ingest["Activity Ingest (Polling + Optional Webhooks)"]
        Rubric["Evaluation Rubric (Deterministic Layer A + Pluggable Model Layer B)"]
        Policy["Routine Advisor / Auto-Handler & Escalation Router"]
        Relay["Two-Way Manager ↔ Personal Board Relay"]
        Store[("Pluggable Scout Store<br/>(SQLite Default -> SQL/NoSQL via Config)")]
    end

    subgraph L1["Layer 1: Personal Board Core & Adapters (v0.1–v0.2)"]
        Contract["Canonical Card Model (parent_id, external_ref, updated_since) + Rule Profiles"]
        Guard["Role Policy (owner/scout/runner/reviewer/readonly) + Fail-Closed Audit"]
        Interface["CLI (faber-board) + MCP Server (stdio / HTTP)"]
        Adapters["Personal Board Adapters (Local SQLite, Vikunja, Kanboard, WeKan)"]
    end

    L3 <--> L2
    L2 <--> L1
    Adapters <--> PersonalBoards["User's Local / Self-Hosted Boards"]
    Bridge -. "Linked via external_ref" .-> L1
```

---

## 4. Phased Plan (Roadmap)

| Phase | Target | Scope | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Phase 0: Planning & Specs (Current)** | Pre-`v0.1` | 1. Align `master-prd.md` and `01-core-board-and-mcp` to the personal-board-first + pluggable-storage direction.<br>2. Finalize Scout **Job Description, Routine Authority Matrix, and Card Evaluation Rubric**.<br>3. Draft `05-scout-assistant` PRD + BDD (`AC-XX`) and run spec review.<br>4. Owner explicit approval before any code. | Approved `master-prd.md`, `01-core-board-and-mcp`, and `05-scout-assistant` specs. |
| **Phase 1: Personal Board Core (`v0.1`)** | `v0.1` | Canonical card/stage model (including `parent_id`, `external_ref`, `updated_since`), pluggable storage interface (SQLite default), policy + two-phase fail-closed audit log, lease-based runner claiming, CLI (`init`, `doctor`, CRUD), `stdio` MCP server, and initial personal-board adapter pair (**Local SQLite** + **Vikunja**) passing the conformance suite. | Clean `v0.1` release tested live against Local SQLite and Vikunja with 100% conformance and policy tests passing. |
| **Phase 2: Scout Engine, Remote HTTP & 2nd Self-Hosted Board (`v0.2`)** | `v0.2a` & `v0.2b` | **`v0.2a` (Early Dogfooding):** Scout derived store (SQLite default behind pluggable storage contract), polling ingestion, deterministic-first (%0 LLM) + pluggable-model Evaluation Rubric (`summary_language` configurable), `faber-board brief` CLI + Scout MCP tools (`scout_brief`, `scout_triage`).<br>**`v0.2b`:** Two-way Manager ↔ Card relay (`scout_reply` under `scout` role, dry-run routine suggestions), Streamable HTTP MCP (for personal server/mobile), and **Kanboard (MIT)** adapter (JSON-RPC conformance proof). | Scout watches a live Vikunja/Local/Kanboard board, delivers concise briefs via CLI/MCP in configured language, and safely relays Manager decisions back to cards. |
| **Phase 3: Routine Automation, Webhooks & Runner Helpers (`v0.3`)** | `v0.3` | Bounded low-risk Scout routine automation (promoted from `v0.2b` dry-run metrics), optional webhook ingestion, runner orchestration helpers (`03-runner-orchestration`), and additional MIT self-hosted adapters (e.g., **WeKan**). | Measurable routine triage accuracy with safe bounded automation and optional real-time webhooks. |
| **Phase 4: Manager Cockpit UI (`v0.4`)** | `v0.4` | Thin web/mobile cockpit UI (Attention Inbox, hierarchy drill-down, card mini-chat, one-click decision relay), daily Morning Brief, and blocker-only notifications. | Daily 10-minute Manager decision loop runs end-to-end from the cockpit. |
| **Phase 5: External Sync Bridges (`v0.5+` / Last)** | `v0.5+` | Pull user-assigned tasks from external trackers (**Jira**, **GitHub Issues**, **Linear**, **Trello**) into the personal board (`external_ref`); agents work freely in local sub-cards; optional auto-sync or manual push-back posts clean summaries and status updates to the external issue on close/milestone. | End-to-end pull -> local AI work -> controlled push-back verified without polluting external trackers. |

---

## 5. Next Planning Step (Up Next)

With the core roadmap aligned, the next planning session defines **Scout's Job Description, Routine Authority Matrix & Card Evaluation Rubric** before drafting `05-scout-assistant`:
1. **Role & Mission:** Exact boundaries of Scout as Executive Assistant.
2. **Routine Authority Matrix:** Concrete list of low-risk actions Scout may suggest (`v0.2b`) and later execute automatically (`v0.3`) vs. actions that always require the Manager.
3. **Evaluation Rubric:** Exact deterministic Layer A checks + optional Layer B model questions, output schema, and evidence requirements.
4. **Cadence & Triggers:** Polling intervals, daily brief schedule, on-demand Q&A, and optional webhooks.
5. **Failure Modes & Fallbacks:** What happens when the model is unavailable, confidence is low, a card is ambiguous, or a board write fails (always fail safe, never guess silently).
6. **Storage & Deployment Constraints:** Local-first vs. personal server deployment, pluggable storage config (`sqlite` default -> SQL/NoSQL later), model cost budgets, and prompt-injection defenses.
