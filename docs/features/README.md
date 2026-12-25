# Features

Every capability of `@fabersep/board` has a feature folder `docs/features/<NN>-<slug>/` containing:
- `prd.md` — functional requirements (`FR-XX`), scope, flows, edge cases, and open questions
- `acceptance_criteria.md` — atomic `GIVEN / WHEN / THEN` behavioral contracts (`AC-XX`)

## Index

| ID | Feature | Scenario Prefix | Target Release | Status |
| :--- | :--- | :--- | :--- | :--- |
| 01 | [Provider setup, everyday tasks and session handoff via CLI and MCP](01-core-board-and-mcp/prd.md) | `AC-` | `v0.1` | `in_review` · approved baseline (2026-12-19), guided setup revision approved for implementation (2026-12-21), card parents revision implemented (2026-12-25) |
| 06 | [Workflow pins: tell agents how cards move](06-workflow-pins/prd.md) | `PIN-` | `v0.1` | `in_review` · implemented; approved for implementation (2026-12-22) |
| 07 | [GitHub Issues provider](07-github-issues-provider/prd.md) | `GH-` | After `v0.1` | `in_review` · implemented; approved for implementation (2026-12-24) |

The [flow map](../flows.md) shows how the features work together, from the user's words to the result.

## Historical reference

[Feature 05 — Scout](05-scout-assistant/prd.md) and its [acceptance criteria](05-scout-assistant/acceptance_criteria.md) preserve the earlier combined proposal. Scout is a separate project outside the approved Board scope.
