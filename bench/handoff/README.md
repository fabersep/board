# Handoff benchmark

**Question.** Can a fresh agent session finish half-done work from the card key alone, and what does it cost in tokens compared with a hand-written handoff note?

**Written before the first counted run.** The promise fails if the card sessions meet fewer requirements than the note sessions, or if their median total tokens are more than 25% higher.

## Setup

Three small Node.js tasks, each stopped halfway by an earlier session. The code shows that something is missing, but decisions made earlier are only in the handoff. Every run starts from a new copy of the repository, in a session without personal settings.

| Arm | The session gets |
| --- | --- |
| `card` | `Do DEMO-<n>. Leave a checkpoint on the card when you stop.` and Board with 15 cards on Local SQLite |
| `note` | A full hand-written note with the same facts, and the request to end with a note for the next session |
| `none` | One sentence that names the unfinished work, and the same request. Shows what the code alone gives away |

After the session, a hidden check tests four or five requirements per task. The agent never sees it. For `card`, the harness also checks that a new checkpoint was saved.

## Run

Needs Node.js 24, a built Board (`npm run build`) and a signed-in Claude Code CLI. Runs use your account.

```sh
node bench/handoff/run.mjs --trials 3 --out bench/results/<date>-handoff.json
```

`--check` tests the harness without a model: the unfinished code must fail and a reference solution must pass.
