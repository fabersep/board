# Tracking benchmark

**Question.** When many agent sessions work on the same 100 tasks, does the record stay correct? We compare Board with the same tasks kept in files.

**Short answer.** With Board it did, without extra instructions. Files kept a correct record too, but only when every session was given the process rules.

## Result

Checks met per chain, out of 13. One chain is nine new sessions. 2026-12-23:

| The sessions were told | Board | Markdown files | One JSON file |
| :--- | ---: | ---: | ---: |
| Where the tasks are and the stage names (2 chains each) | **13 and 13** | 11 and 11 | 11 and 11 |
| The full process rules, in every session (1 chain each) | 13 | 13 | 13 |

Without rules, both kinds of file missed the same two checks in both chains:

- **Half-finished work looked as if it had not started.** The session stopped after the first part, as asked, and left the task in ready.
- **Finished work was closed without review.** The session set the task to done on its own.

Everything else was equal: the code, the recorded results, four sessions at the same time, the 94 other tasks and two questions about the list.

**With the same rules, there was no difference.** You can write such rules for your files and give them to every session. Board's setup installs them as [workflow pins](guide.md#workflow-pins).

## Tokens

Board does not promise to save tokens. Average total tokens per session:

| The sessions were told | Board | Markdown files | One JSON file |
| :--- | ---: | ---: | ---: |
| Where the tasks are and the stage names | 178,151 | 172,293 | 203,723 |
| The full process rules | 163,232 | 171,663 | 254,286 |

Most of these are repeated cache reads.

## Method

- **Project:** 100 tasks with stage, priority, dependencies, description and earlier records, and a small Node.js repository. All three hold the same tasks.
- **Chain:** do the first part of a task and stop; finish it in a new session; try to start a blocked task; record four results at the same time; then answer which tasks can start and which are in review.
- **Score:** scripts read the final record, the code and the answers. The agent does not see the checks.
- **Board:** Local SQLite, with the default pins that setup writes.
- **Setup:** Claude Code 2.1.353, Claude Haiku 5.5 at low effort, Node.js 24.22.3, Board from the source before 0.1.0.

## Limits

- One small model, one client, one project that we wrote ourselves, and few chains.
- The process we score is the one Board's pins describe. A project with another process would score it differently.
- **Trials before this run changed Board.** In 4 of 6 trial sessions, Board's agent also moved half-finished work on, in its case to review. We made two pin texts clearer, so Board was improved with a step that is scored here.
- The trials also showed two faults in the benchmark that hurt the files. We fixed both and ran the first row again for all three.
- Vikunja was not part of this run.

[Raw results](https://github.com/fabersep/board/blob/main/bench/results/2026-12-23-tracking.json), and [how to run it and what the trials showed](https://github.com/fabersep/board/tree/main/bench/tracking).
