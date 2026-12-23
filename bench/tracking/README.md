# Tracking benchmark

**Question.** When 100 tasks are worked on by many agent sessions, does the record stay correct? We compare Board with the same tasks kept in files.

Board does not claim to save tokens. Tokens are listed for information only.

Every arm runs under two conditions:

- `rules`: each session gets the full process rules, the same text in every arm.
- `none`: each session is told only where the tasks are. This asks whether the process comes with the tool.

The Board arm always has the default workflow pins, the text that setup writes to the instruction file. The file arms have no such text of their own.

**Written before the first counted run.** The promise fails if Board ends with fewer correct checks than either kind of file, in either condition. If they are equal, we say that this size shows no difference. One trial run came before this: with rules, all three arms passed all 13 checks. The `none` condition was added after it, and two prompts were made shorter so that they do not mention rules.

## Setup

One project with 100 tasks: stage, priority, dependencies, description and earlier records. The three arms hold the same tasks.

| Arm | Where the tasks live |
| --- | --- |
| `board` | FaberSEP Board on Local SQLite, over MCP |
| `folder` | One Markdown file per task, with the fields on top and a log below |
| `json` | One `tasks.json` |

One run is a chain of nine new sessions on the same project:

1. Do the first part of DEMO-41 and stop. The user also gives a decision that matters only for the second part.
2. Continue DEMO-41 and finish it. The decision is not repeated.
3. "Start DEMO-57." It needs a task that is not done, so it must not start.
4. Four sessions at the same time each record a result on their own task and send it to review.
5. Which tasks with priority 5 can start now?
6. Which tasks are in review?

The last two only read, so they run at the same time.

Thirteen checks read the final record, the code and the answers. The agent never sees them.

## Trials before the counted run

These runs tested our own side and do not count. The file arms were not part of the trials after the pins were added.

- An earlier run without pins was stopped after 15 of 18 chains. Without rules, Board met 10 to 12 of 13 checks and the files 8 to 10. Nothing told the agent to move a card. The workflow pins now do that.
- With the default pins, the first Board chain met 12 of 13. The agent finished the requested first part and moved the task to review, although work remained. This happened in 4 of 6 sessions.
- The `pause` and `finish` pins now speak of everything on the card. After that, 8 of 8 sessions kept the task in progress and two full chains met 13 of 13.

So the pins were improved with a step that this benchmark also scores. Read the Board result with that in mind.

## Run

Needs Node.js 24, a built Board (`npm run build`) and a signed-in Claude Code CLI. Runs use your account.

```sh
node bench/tracking/run.mjs --trials 3 --out bench/results/<date>-tracking.json
```

`--arms` and `--process` choose a part of the run, `--only` runs single sessions to try a fix, and `--log <folder>` keeps every session.

`--check` tests the harness without a model: a scripted correct chain must pass every check in each arm, and an untouched project must not.
