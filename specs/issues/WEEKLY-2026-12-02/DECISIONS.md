# WEEKLY-2026-12-02 · Decisions

[Spec](SPEC.md) · **Decisions**

No decision is on the sign-off. The one call that shapes the change is an engineering call: a plain `TypeError` fails once, in both places, and the loop that existed to hold that rule goes. The tree shows that call and what it rejected.

## The tree

```mermaid
flowchart TD
  I["WEEKLY-2026-12-02"] --> E["one loop · a plain TypeError fails once"]
  E -.->|"rejected"| X1["keep both loops · the setting still means two things"]
  E -.->|"rejected"| X2["one loop that retries every TypeError · a block starts repeating bugs"]
```

Solid edges are the call. Dashed edges lost, and the label says why.

## Decided, not asked

- **A plain `TypeError` fails once. A dropped connection still retries.** A `TypeError` whose message is not a network failure is not retryable, and that check runs before `retryableErrors`, so listing `TypeError` there does not turn it back on. `p-retry` already refuses that error before its own `shouldRetry`. A `TypeError` with a network message (`fetch failed`, and the other messages `p-retry` already treats as a network failure) stays retryable. A `ReferenceError` is unchanged. [PR #6093](https://github.com/fixpoint-labs/flow-state-dev/pull/6093) kept the engine loop for this reason, and said choosing the rule was a follow-up. The follow-up was never filed. Applying the refusal in the shared classifier is that follow-up. What would change it: a tool in this repo whose retry depends on repeating a `TypeError` that is not a network error. No test asserts that. `TypeError` does not appear in `packages/core/test` retry or tool-retry files.
- **A rescued action-root block runs its rescue on that `TypeError`.** Today `executeBlock.ts:305` asks the classifier, which still says retryable, so the rescue waits for an attempt `p-retry` never takes. After the classifier agrees, the existing rescue contract holds: a non-retryable error is final, and the rescue runs now. That is a consequence of one classifier, not a second rule.
- **One loop, and it is `runWithRetryPolicy`.** `retryWithPolicy` and the `p-retry` dependency go. The block's "another try was scheduled" log moves onto the remaining loop as an argument. It is not a new field on the retry setting.
- **The convergence point is `isRetryableUnderPolicy`.** Both writers pass through it: the tool executor (`packages/core/src/blocks/internal/tool-executor.ts:131`) and block execution (`packages/engine/src/execution/executeBlock.ts:389`), and after this change both call `runWithRetryPolicy`. A second predicate, including `p-retry`'s own `TypeError` branch, is the split. Model fallback's `isRetryableError` is not a writer of this predicate. It stays.
- **No new public name.** The retry setting's fields stay. `docs/contributing/glossary.mjs` does not gain an entry.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Leave the two loops and document the difference | The week already did this. The setting still means two things, which is the finding |
| One loop that retries every `TypeError` | A block would start repeating a plain `TypeError`. That is the change #6093 refused |
| Teach the classifier every deterministic failure the architecture paragraph names | Validation errors are already `FlowError` with `retryable: false` (`packages/core/src/errors/flow-error.ts:51`). Widening past `TypeError` is a different change |

## Open

**Open: none.**

## Analysis

2026-12-09 · watermark 2026-12-02 · **Right approach.** Nothing folded that changes the change. The people table and the goal now say plain `TypeError`, which is the rule, and they name the rescue consequence.

1. **Reuse** — empty Adds holds. Extends `isRetryableUnderPolicy` and `runWithRetryPolicy`. Model `isRetryableError` stays a different job.
2. **Prior art** — `p-retry` and the Vercel AI SDK both keep a programming `TypeError` off the retry path. Mastra retries unless a predicate says otherwise, which is the tool loop today.
3. **Other shapes** — the three in *Considered and dropped* lose. Keeping `p-retry` and deleting the core loop loses because the tool executor is in core, and core already has the loop.
4. **New factors** — Linear was not reachable. GitHub #3184 does not own this. #6179 and #6160 do not move the rule.
5. **Necessity** — one loop and one fewer dependency. A classifier-only patch would leave the second loop.
6. **Ergonomics** — a caller still writes `retry: { maxAttempts: 3 }`. Nothing new to import.
7. **Concerns** — none that change the approach. A `ReferenceError` still retries (recorded above). Rescue on a plain `TypeError` starts firing (recorded above, and in the people table).

| Finding | Disposition |
|---|---|
| The first draft said "programming error", which is wider than a plain `TypeError` | Folded into the wording. The approach did not change |
| A rescued action-root block starts rescuing that `TypeError` | Recorded, and named in the people table. It is the existing rescue contract once the classifier agrees |
| A non-Error throw is normalized to a different string in the two loops, and tests pin `Unknown retry failure` | Recorded for the implementer. The string moves with the tests. It is not a second rule |
| Listing `TypeError` in `retryableErrors` must not turn a plain `TypeError` back on | Recorded above. `p-retry` already refuses it before `shouldRetry` |

## How it got here

- **Draft** — the week's review found one qualifying split: a retry setting with two loops. The shared classifier takes the refusal `p-retry` was holding, and the second loop goes.
