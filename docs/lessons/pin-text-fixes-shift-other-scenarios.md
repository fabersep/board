---
id: lesson.pin-text-fixes-shift-other-scenarios
type: lesson
status: active
date: 2026-12-22
source: https://github.com/fabersep/board/pull/44
---

# A clearer agent instruction can break scenarios that already passed

## What happened

An agent rewrote missing work without asking. A stricter `start` pin fixed that scenario, and two related scenarios still passed. In the full run, two other scenarios then failed: the agent asked needless questions instead of starting.

## Cause

The new text said to check "the code it names". The agent also applied it to files that the card wanted created. The text was right for the failed scenario and too broad for the others. Another scenario passed in one run and failed in the next, so a single pass had proved little.

## Lesson

After changing the text of a pin, run every scenario again, not only the one that failed. Repeat the affected scenarios about three times on the cheapest model. When a scenario still fails, read the reason the agent gives before changing the text: the scenario's own prompt may have asked for that behavior.

## Where it applies

The pin texts in `src/pins/catalog.ts` and the trial in `bench/pins/`. The same holds for other texts that instruct an agent, such as tool descriptions.
