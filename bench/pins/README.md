# Pin trial

**Question.** Does an agent follow the workflow pins when the user only names a card? This covers the group A scenarios of [Feature 06](../../docs/features/06-workflow-pins/acceptance_criteria.md).

Each run is one agent session with a fresh board, a small Git repository and the pins block that `faber-board pins on default` writes. Scripts check the card, the tool calls and the reply after every user message. `conflict` uses a disposable Vikunja that adds a second assignee during the start.

## Run

Needs Node.js 24, a signed-in Claude Code CLI, and Board with its tests compiled (`npm run build && npx tsc -p tsconfig.json`). Runs use your account. Board and its instruction files live in a throwaway home.

```sh
node bench/pins/run.mjs --only loop
node bench/pins/run.mjs --out bench/results/<date>-pins.json
```

## Result of 2026-12-22

Claude Haiku 5.5 at low effort met every check with the final texts: 16 scenarios, 18 sessions, about 0.12 USD. [Raw results](../results/2026-12-22-pins.json).

The first texts did not:

- `start` said to "settle" missing code. The agent mentioned it and rewrote the work without waiting. A first fix was too broad, and the agent then asked about files that the card wanted created. The final text covers only earlier work named in the checkpoint.
- `close` did not say that a release is not an acceptance. The agent closed a card because the changelog named it. The text now says so.
- The first prompt of `released` also asked the agent to "bring the board up to date". It moved the card in 3 of 5 sessions, twice after the text was fixed, and gave that request as its reason. The user's words outrank a pin, so the prompt no longer asks for it. With the new prompt the card stayed in review in 3 of 3 sessions.

## Limits

- One model and one tool. Codex and Antigravity were not tried.
- Most scenarios ran once with the final texts. A single run can pass by luck.
- The block was passed as an addition to the system prompt, not read from `CLAUDE.md`.
- Only the file tools count as a file change. A change made by a shell command would not be noticed.
