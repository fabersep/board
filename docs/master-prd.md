---
id: project.master_prd
type: master_prd
status: in_review # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-24
---

# FaberSEP Board — Master PRD

> Approved for implementation on 2026-12-19 with the [Feature 01 PRD and acceptance criteria](features/01-core-board-and-mcp/prd.md#8-review--approval-record). Verification awaits implementation.

> The lines on pins (section 4, section 5, NG-02 and OQ-17) were approved on 2026-12-22 with [Feature 06](features/06-workflow-pins/prd.md#9-review--approval-record) and the [flow map](flows.md).

## 1. Executive Summary & Vision

A developer should be able to say “Work on this card” in a fresh agent session. The card supplies the goal, current state, evidence and next step. The developer chooses where cards live during setup. Switching from the terminal to another client keeps the same work history.

## 2. Problem Statement & Value Pillars

- **Start quickly.** Use an embedded board, let the installer start a supported local service, or connect a board that already exists.
- **Keep one record.** The chosen provider owns task state. The CLI and MCP enforce the same permissions for shared card operations. Setup, service management and confirmed task transfers stay in the local CLI.
- **Keep work resumable.** Group larger plans under epics and leave short handoffs. A new session can distinguish published work from changes left on another machine.

## 3. Target Audience & Ecosystem

One developer coordinates work across projects and AI clients. Board runs independently. Other tools may read and update cards through the same public interface, subject to access limits. Loop owns workflow execution and agent specialties. Scout owns attention management and decision relay. Both are separate, optional projects.

## 4. Core User Journeys

### Choose the infrastructure

Install once with Node.js 24 or newer. Run setup from any directory.

```sh
npm install -g @fabersep/board
faber-board init
```

Accept Local SQLite for immediate use, select a tested native or Docker Compose installation of Vikunja, or connect an existing instance. Board shows prerequisites, what it will change and where the data will live. A new service is provisioned only after confirmation. A connection to an existing instance never deploys or upgrades that instance.

### Work from a card number

1. Create a task with a project and title. Add scope and completion criteria when needed.
2. Ask the chosen agent to work on the task by key. It reads the plan, dependencies and latest checkpoint, then starts the work if available.
3. Record checks, decisions, links and remaining work. A fresh session resumes from the same key, verifying access to the reported work.
4. Move the card to review, waiting or done according to the project’s rules. Board completion does not grant external PR approval. Board brings default rules as pins, so this works without extra instructions. The user can turn off any or all of them. The [flow map](flows.md) shows every flow.

### Keep a recoverable copy

Setup and diagnostics identify where data lives and point to [backup guidance](backups.md). A Local SQLite user can take a consistent snapshot with the SQLite shell and arrange periodic off-device copies independently. Vikunja operators follow the upstream procedure, including attachments.

## 5. Capability Overview

| Delivery | Outcome |
| --- | --- |
| First usable slice | Local SQLite, card operations, CLI and local MCP. Complete a real handoff without running a server. |
| v0.1 release | [Feature 01](features/01-core-board-and-mcp/prd.md) adds the same daily flow on Vikunja, existing connections, local provisioning, diagnostics, epics and simple conflict handling. Prove the existing connection independently. Require at least one working automatic Vikunja method on a tested platform for the release. If none qualifies, bring the release scope back to the owner. |
| v0.1 release | [Feature 06](features/06-workflow-pins/prd.md) gives agents the rules for moving cards, as pins that the user can turn off. |
| After v0.1 | [Feature 07](features/07-github-issues-provider/prd.md) connects one existing private GitHub repository as a board. Approved for implementation on 2026-12-24. |
| Next candidates | WeKan, if suitable. Test each connection and installation separately. See the [provider assessment](research/2026-12-19-provider-selection.md). |

## 6. Constraints & Operating Boundaries

Use Node.js 24 or newer and TypeScript on macOS, Linux and Windows. Only the Compose option needs Docker. Test native and Compose separately per operating system, processor and release. A platform can support the CLI before it qualifies for an automatic installer. Run the MCP server locally over standard input and output. Keep credentials and audit history private, with no telemetry. The planned Board package license is Apache-2.0. Independently installed services retain their own terms.

## 7. Explicit Non-Goals

- **NG-01** No full Kanban editor. Use the provider UI when available.
- **NG-02** No agent launching, workflow engine, specialist routing, automated approvals or embedded assistant. Pins are instructions to an agent, not a workflow engine.
- **NG-03** No destructive card, comment, project or service removal commands.
- **NG-04** No automatic memory ingestion or required companion tools.
- **NG-05** No cross-provider migration or background mirroring in this release.
- **NG-06** No mandatory hosted account or public network exposure.
- **NG-07** No enterprise team administration or mandatory role hierarchy.
- **NG-08** No built-in backup service, scheduled jobs, retention policy, automatic restoration or Git push.

## 8. Success Metrics & Quality Signals

| ID | Acceptance signal |
| --- | --- |
| KPI-01 | From a clean supported runtime, create and list a local task in under three minutes. Test the new service path separately, including initial access without editing configuration files. |
| KPI-02 | Every offered provider passes the common task and handoff suite. Every offered installation mode also passes its own clean-start and recovery suite. |
| KPI-03 | No destructive tools, secrets in output, unapproved service changes or silent retries of uncertain writes in the safety tests. |
| KPI-04 | A task captured via CLI can be resumed by key from a fresh MCP session, updated and completed on both release providers. Smoke-test the targeted clients (Codex, Claude Code and Antigravity) and publish the verified subset. |

## 9. Decisions & Defaults

| ID | Direction |
| --- | --- |
| OQ-01 | Keep SQLite and Vikunja as the first pair. |
| OQ-02 | Deprecated. Dates describe tasks and never trigger execution. |
| OQ-03 | Cancellation is separate from completion and does not satisfy a dependency. |
| OQ-04 | Local stdio MCP only. |
| OQ-05 | Node.js 24 minimum. |
| OQ-06 | Publish only sanitized research. |
| OQ-07 | Deprecated. Unattended authorization belongs outside Board. |
| OQ-08 | Resolved. Preserve clean publication history. |
| OQ-09 | Superseded. Scout is independent. |
| OQ-10 | Lightweight conventions. No mandatory process for simple tasks. |
| OQ-11 | Local SQLite is built in. Additional providers share a task contract. |
| OQ-12 | Superseded. Workflow automation belongs to Loop. |
| OQ-13 | Approved access model. Explicit read or write access, ownership by SQLite profile or Vikunja account, no specialty roles. Sessions sharing an identity share its assignment. |
| OQ-14 | Epics give context. Binding instructions live on the task. |
| OQ-15 | Approved automatic deployment boundary. Offer local Vikunja through qualified native or Docker Compose installations. Connect to existing servers without administering their hosts. |
| OQ-16 | Keep backups operator-managed. Provide a tested SQLite shell example and provider-specific recovery guidance. |
| OQ-17 | One list of workflow rules, each a pin. The pins that are on by default cover the whole loop. Extends OQ-10: every pin is optional. Checks that keep the record correct, such as open dependencies, always apply. |
