---
id: lesson.vikunja-projects-list-includes-pseudo-projects
type: lesson
status: active
date: 2026-12-21
source: https://github.com/fabersep/board/pull/21
---

# Vikunja's project list also returns Favorites and saved filters

## What happened

Guided setup offered a saved filter as a project. Choosing it suggested the project key `VK-2`, which is invalid, so pressing Enter asked for the key again without end.

## Cause

`GET /api/v1/projects` in Vikunja v2.9.1 returns more than real projects. Favorites has ID `-1` and saved filters have IDs from `-2` down. A saved filter also has a Kanban view, so checking for one does not rule it out. Test servers without favorites or saved filters never show these entries.

## Lesson

Treat only entries with a positive ID as projects whenever you read Vikunja's project list. A page may hold only such entries, so filter before deciding that the list is empty, and still check for a next page. Include Favorites and a saved filter in test data for project lists.

## Where it applies

Any code or test that lists or searches Vikunja projects, such as guided setup and connecting to an existing server.
