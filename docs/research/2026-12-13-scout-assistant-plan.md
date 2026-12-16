# FaberSEP Board + Scout (Executive Assistant) — Architecture Decisions & Phased Plan

> Date: 2026-12-13
> Status: Draft planning document (no implementation code yet)
> Scope: Captures the architectural decisions merging the board contract and the Scout Executive Assistant into `@fabersep/board`, plus the phased roadmap and next planning milestones.

---

## 1. Confirmed Product & Architecture Decisions

### D-01: Single Unified Project (`@fabersep/board`)
The board contract/CLI/MCP layer and the Scout assistant layer live in **one unified open-source repository** (`@fabersep/board`) instead of two separate projects.
- **Why:** Both layers share the exact same provider adapters (Local SQLite, GitHub Issues/Projects, Vikunja, Trello, Linear, Jira), canonical card/stage model, structured status-block contract, and non-destructive policy/audit layer. Keeping them in one package eliminates duplicate adapters and protocol drift.

### D-02: Single-Manager, AI-Agent-Fleet Scope
`@fabersep/board` is built strictly for **one human Manager directing AI coding agents and autonomous runners**, not for multi-user human team administration or enterprise RBAC.
- **Three actors only:**
  1. **Manager (Single Owner):** Sets direction, makes high-risk or strategic decisions, reviews concise briefs.
  2. **Scout (Executive Assistant):** Watches the board independently, handles low-risk routine hygiene automatically within strict policy bounds, reports important items to the Manager without detail overload, and relays the Manager's answers back onto cards.
  3. **Worker Agents / Runners:** Claim eligible cards, execute work, leave structured status updates + evidence, and resume when decisions arrive.

### D-03: English-Only Core, Configurable Summary Language
All source code, documentation, system prompts, internal schemas, and audit logs are strictly in **English**.
- User-facing Scout outputs (card summaries, briefs, escalated questions) respect a single user configuration option: `summary_language` (default `"en"`; e.g., `"tr"`, `"de"`, `"es"`).

### D-04: Tiered Board Rule Profiles (Level 0 / 1 / 2)
External boards (existing Jira, GitHub, Trello, Linear, or Vikunja setups) may already have their own team conventions. Rules are therefore **progressive and opt-in** rather than hardcoded assumptions:
- **Level 0 — Passive / Zero-Change (Default on external boards):** Works immediately on any existing board without changing how cards are created or formatted. Relies on native fields (stage mapping, labels, timestamps, comments) and Scout's Evaluation Rubric.
- **Level 1 — Lightweight Conventions (Recommended):** Opt-in structured signals such as a short `STATUS:` block at the end of agent comments and explicit `blocked_by` links. Reduces LLM cost and increases deterministic triage accuracy.
- **Level 2 — Full Agent-Native Profile:** Enforces parent/root hierarchy on agent-created cards, mandatory structured status + evidence on completion, WIP limits per project, risk-tiered escalation, and full two-way Manager ↔ Scout ↔ Board automation.

### D-05: Independent Board Operation (Polling + Optional Webhooks)
The underlying board operates completely independently of Scout. Scout consumes board activity through one normalized ingestion pipeline fed by two modes:
- **Polling (Default):** Periodic incremental sync (`updated_since` / cursor) requiring zero server exposure or webhook setup.
- **Webhooks (Optional / Server Mode):** Provider webhook listeners that trigger immediate delta ingestion for changed cards.

### D-06: Scout's Own Derived Local Data Store
While the connected board remains the **single source of truth** for tasks, Scout maintains its own embedded local SQLite store for derived and operational state that does not belong on the board:
- Normalized card/comment cache and sync cursors (for cheap delta evaluation),
- Card evaluation history (score, health state, evidence links over time),
- Manager attention state (`last_seen_at`, `snoozed_until`, `muted`, `last_visit_at`),
- Card-scoped mini-chat transcripts,
- Operational metrics (wait times, WIP snapshots, routine action logs) and two-way write audit references.

### D-07: Two-Way Executive Assistant (Bounded Write-Back)
Scout is **not** strictly read-only. Acting under a dedicated `scout` policy profile (with the same non-destructive invariants and two-phase fail-closed audit log as every other role):
- Scout relays the Manager's decisions, clarifications, and approvals back onto cards (structured comments + allowlisted stage transitions) so worker agents can resume immediately.
- Scout may execute explicitly allowlisted, low-risk, reversible routine actions defined in its Job Description (e.g., flagging missing evidence, nudging stale cards, normalizing routine triage tags), while never deleting cards, editing human-authored descriptions, or auto-approving high-risk work.

### D-08: Explicit Card Evaluation Rubric
Scout evaluates cards using a transparent, configurable **Evaluation Rubric** combining:
1. **Deterministic signals:** Idle duration, blocker count, explicit `STATUS:` block, mapped stage, dependency state.
2. **Model rubric questions:** Structured questions producing auditable outputs (current state summary, who holds the ball, explicit decision/risk, health status, single next action, and exact comment/field evidence).

### D-09: UI Surfaces Deferred Until Core Engine Stabilizes
Cockpit UI work (web attention inbox, hierarchy view, card mini-chat, morning brief) is explicitly deferred until the Board Core + Scout Engine contracts, storage, and rubric are solid. All UI surfaces will be thin consumers over the engine API.

---

## 2. Layered System Architecture

```mermaid
flowchart TB
    subgraph L3["Layer 3: Surfaces (Deferred — v0.4+)"]
        UI["Manager Cockpit UI (Inbox, Tree, Mini-Chat)"]
        Brief["Daily Brief / Notifications"]
    end

    subgraph L2["Layer 2: Scout — Executive Assistant (v0.2–v0.3)"]
        Ingest["Activity Ingest (Polling + Webhooks)"]
        Rubric["Evaluation Rubric (Deterministic + Model)"]
        Policy["Routine Auto-Handler & Escalation Router"]
        Relay["Two-Way Manager ↔ Board Relay"]
        Store[("Scout Local SQLite Store")]
    end

    subgraph L1["Layer 1: Board Core & Adapters (v0.1–v0.2)"]
        Contract["Canonical Card Model + Tiered Rule Profiles (L0/L1/L2)"]
        Guard["Role Policy (owner/scout/runner/reviewer/readonly) + Fail-Closed Audit"]
        Interface["CLI (faber-board) + MCP Server (stdio / HTTP)"]
        Adapters["Provider Adapters (Local SQLite, GitHub, Vikunja, Trello, Linear, Jira)"]
    end

    L3 <--> L2
    L2 <--> L1
    Adapters <--> Backends["External / Local Boards"]
```

---

## 3. Phased Plan (Roadmap)

| Phase | Target | Scope | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Phase 0: Planning & Specs (Current)** | Pre-`v0.1` | 1. Finalize Scout **Job Description & Authority Matrix** (what Scout handles automatically vs. escalates, cadence, failure modes).<br>2. Finalize **Card Evaluation Rubric** and **Tiered Rule Profiles (L0/L1/L2)**.<br>3. Draft `05-scout-assistant` PRD + BDD (`AC-XX`) and review `master-prd.md` + `01-core-board-and-mcp`.<br>4. Owner explicit approval before any code. | Approved `master-prd.md`, `01-core-board-and-mcp`, and `05-scout-assistant` specs. |
| **Phase 1: Board Core (`v0.1`)** | `v0.1` | Canonical card/stage model, policy + two-phase fail-closed audit log, lease-based runner claiming, CLI (`init`, `doctor`, CRUD), `stdio` MCP server, and initial adapter pair (`Local SQLite` + `GitHub Issues`) passing the conformance suite. | Clean `v0.1` release with 100% conformance and policy tests passing. |
| **Phase 2: Scout Engine + Vikunja & HTTP (`v0.2`)** | `v0.2` | Scout local SQLite store, polling ingestion, Level 0/1/2 rule profiles, Card Evaluation Rubric engine (English core + `summary_language`), bounded two-way Manager relay (`scout` role profile), Streamable HTTP MCP, and Vikunja + GitHub Projects v2 adapters. | Scout watches a live board, produces auditable briefs in configured language, and safely relays Manager decisions back to cards. |
| **Phase 3: Expanded Providers, Webhooks & Routine Automation (`v0.3`)** | `v0.3` | Webhook ingestion, Trello / Linear / Jira adapters, runner orchestration helpers, and bounded low-risk routine automation with audit metrics. | Multi-provider parity with real-time webhook support and measurable routine triage accuracy. |
| **Phase 4: Manager Cockpit UI & Rhythm (`v0.4+`)** | `v0.4+` | Thin web/mobile cockpit UI (Attention Inbox, hierarchy drill-down, card mini-chat, one-click decision relay), daily Morning Brief, and blocker-only notifications. | Daily 10-minute Manager decision loop runs end-to-end from the cockpit. |

---

## 4. Next Planning Step (Up Next)

Before writing feature specs or code, the next planning session will define **Scout's Job Description & Card Evaluation Rubric** using structured discovery questions:
1. **Role & Mission:** Exact boundaries of Scout as Executive Assistant.
2. **Routine Authority Matrix:** Concrete list of low-risk actions Scout may perform automatically (per Level 0 / 1 / 2) vs. actions that always require the Manager.
3. **Evaluation Rubric:** Exact deterministic checks + LLM evaluation questions, output schema, and evidence requirements.
4. **Cadence & Triggers:** When Scout wakes up (polling intervals, webhook events, daily brief schedule, on-demand Q&A).
5. **Failure Modes & Fallbacks:** What happens when the model is unavailable, confidence is low, a card is ambiguous, or a board write fails (always fail safe, never guess silently).
6. **Environment & Constraints:** Local-first vs. server deployment, model cost budgets, and prompt-injection defenses.
