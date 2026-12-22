# Handoff benchmark

**Question.** Can a fresh agent session finish half-done work from the card key alone, and what does it cost in tokens compared with a hand-written handoff note?

**Short answer.** Yes, as correctly as with the note, but not for fewer tokens. With two words from the user, the card sessions met every requirement. They used 1.9 times the total tokens of the note sessions, mostly repeated cache reads, and cost about a third more.

## Result

Medians per session, 9 sessions per row, 2026-12-22:

| The session got | Words from the user | Requirements met | Total tokens | New tokens | Turns | Cost |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| The card key (`Do DEMO-4.`) | 2 | 42 of 42 | 340,720 | 22,164 | 10 | $0.0090 |
| A hand-written note | 130 | 42 of 42 | 182,489 | 18,861 | 7 | $0.0067 |
| One vague sentence | 8 | 11 of 42 | 178,111 | 16,413 | 7 | $0.0059 |

New tokens are everything except cache reads. All 9 card sessions also saved a new checkpoint.

Before the counted runs we wrote down when the promise would fail: fewer requirements met than with the note, or more than 25% more total tokens. **The first part held. The second did not:** the card sessions used 87% more.

## Why the card costs more

A card session takes about three more turns, because it reads the card and writes back to it. Each turn reads the whole session context again, about 30,000 tokens here even for an empty session. These tasks are tiny, so a few extra turns weigh a lot. We expect a smaller share in longer work, but did not measure it.

The note also has a cost this table does not show: someone has to write it, keep it and find it again.

## Method

- **Tasks:** three small Node.js tasks, stopped halfway: a password reset, an order export and a retry loop. Decisions from the earlier session, such as an expiry limit or a line ending, are only in the handoff. Card and note carry the same facts.
- **Board:** 15 cards on Local SQLite. The card holds a description and a checkpoint.
- **Session:** a new copy of the repository and no personal settings. Card sessions were asked to leave a checkpoint; the others were asked to end with a note for the next session.
- **Score:** a hidden check of four or five requirements per task, run after the session.
- **Setup:** Claude Code 2.1.353, Claude Haiku 5.5 at low effort, Node.js 24.22.3, Board from the source before 0.1.0. Three runs per task and row, 27 in total, none left out. Cost is what the client reported at list prices.

## Limits

- One small model, one client, three tiny tasks we wrote ourselves, and few runs. This shows that the handoff works, not how large projects behave.
- The notes were complete. Real notes are often shorter, and real cards can be incomplete too: a poor card gives a poor handoff.
- The vague sentence is a check that the tasks need a handoff, not a fair rival. In the reset task it could not know the agreed return format, so it failed every check.
- Vikunja was not part of this run.
- Prompt cache use depends on what ran shortly before, so cost varies more than total tokens.

[Raw results](https://github.com/fabersep/board/blob/main/bench/results/2026-12-22-handoff.json) and [how to run it](https://github.com/fabersep/board/tree/main/bench/handoff).
