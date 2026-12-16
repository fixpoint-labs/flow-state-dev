---
"@flow-state-dev/workforce": minor
---

A worker's conversation keeps going past the model's context limit, and can be compacted on request (FIX-2174).

- **The default history summary folds by size too.** Once the summary and the turns after its mark pass 100,000 tokens, by the token estimate, the oldest turns fold into the summary, so a few turns carrying large documents no longer fill the model's context before the 50-turn window would fold them.
- **The fold runs beside the answer.** A folding turn's answer starts at once instead of waiting for the summary call; the request ends once its fold has. The default fold now starts after the `answerStarted` hooks rather than before them, so an app's own fold on `answerStarted` runs first.
- **An overflow is recovered.** When the answer's first model call passes the model's context limit, every earlier settled turn is folded into the summary and the answer runs once more. An overflow after a tool ran, or on that second run, fails the turn with `context_length_error`, so no tool runs twice.
- **A `compact` action** on the agent and coordinator worker flows (`COMPACT_ACTION`), input `{ instructions?: string }`. It folds every settled turn into the summary, hands the instructions to the summarizer, and returns the summary's view (`throughRequestId`, `complete`, `folds`, `foldsBy`). It runs once the turn in flight ends. Stored items are never deleted.
- **`defaults: { historySummary: false }` turns all of it off**: no budget fold, no retry, and `compact` is refused, saying the summary is off. A worker flow whose app brought its own summary refuses `compact` too.

Docs: reference/workforce.md → *Conversation window* (the 100,000-token default, the fold beside the answer, the overflow retry, the `compact` action), reference/worker-md.md (`defaults.historySummary` also turns these off), and the workforce README (`packages/workforce/README.md`: `COMPACT_ACTION`).
