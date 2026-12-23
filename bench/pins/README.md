# Pin trial

**Question.** Does an agent follow the workflow pins when the user only names a card? This covers the group A scenarios of [Feature 06](../../docs/features/06-workflow-pins/acceptance_criteria.md).

Each run is one agent session with a fresh board, a small Git repository and the pins block that `faber-board pins on default` writes. Scripts check the card, the tool calls and the reply after every user message. A file change counts whichever tool made it, and a move counts only when Board accepted it. `conflict` uses a disposable Vikunja that adds a second assignee during the start.

## Run

Needs Node.js 24, a signed-in Claude Code CLI, and Board with its tests compiled (`npm run build && npx tsc -p tsconfig.json`). Runs use your account. Board and its instruction files live in a throwaway home.

```sh
node bench/pins/run.mjs --only loop
node bench/pins/run.mjs --out bench/results/<date>-pins.json
```

## Result of 2026-12-22

Claude Haiku 5.5 at low effort met every check with the final texts: 16 scenarios, 22 sessions, about 0.15 USD. `epic` ran five times and `next` three times. [Raw results](../results/2026-12-22-pins.json).

The trial changed these texts:

- `start` said to "settle" missing code. The agent mentioned it and rewrote the work without waiting. A first fix was too broad, and the agent then asked about files that the card wanted created. The final text covers only earlier work named in the checkpoint.
- `close` did not say that a release is not an acceptance. The agent closed a card because the changelog named it.
- `next` asked for the reason "before you start". The agent gave it only at the end in two of three sessions. The text now says to write it before moving the card.
- `epic` said to "record" which task needs which. The agent wrote it only in a description. The text now asks for a dependency in Board. One agent still did not find the tool, so the description of `board_add` now names `board_needs`.

On 2026-12-23 the [tracking benchmark](../tracking/README.md) showed one more gap: asked for only the first part of a card, the agent moved the card to review in 4 of 6 sessions. `pause` and `finish` now speak of everything on the card, and 8 of 8 sessions left it in progress. All 16 scenarios passed again in 28 sessions, with `loop`, `pause`, `question`, `failing`, `answer` and `missing` run three times. [Raw results](../results/2026-12-23-pins.json).

The trial itself was corrected too:

- The first prompt of `released` asked the agent to "bring the board up to date". It moved the card in 3 of 5 sessions and gave that request as its reason. The user's words outrank a pin, so the prompt no longer asks for it.
- The first checks passed a `next` session that gave no reason in advance, missed file changes made in the shell, and accepted any dependency in `epic`. A review found this, and all scenarios ran again with stricter checks.

## Limits

- One model and one tool. Codex and Antigravity were not tried.
- Most scenarios ran once with the final texts. A single run can pass by luck.
- The block was passed as an addition to the system prompt, not read from `CLAUDE.md`.
