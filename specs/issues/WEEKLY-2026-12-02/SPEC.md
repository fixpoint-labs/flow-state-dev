# WEEKLY-2026-12-02 · Weekly review: 2026-12-02 to 2026-12-09

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **has a tool throw a plain `TypeError`, with retries allowed** | The tool runs again | It fails on that throw |
| **has a block throw that same `TypeError`** | It fails on that throw | It fails on that throw |
| **has a rescued block throw that `TypeError`** | The rescue does not run. The classifier still calls the error retryable, and the loop stops anyway | The rescue runs, on that throw |
| **has a tool or a block throw because the connection dropped** (`fetch failed`) | It tries again | It tries again |
| **marks an error as not retryable** | It fails once, on a tool and on a block | The same |

The rest of the week is in [the report](assets/weekly-review.md).

## The goal, and how we'll know it's met

**A retry setting means the same thing on a tool and on a block: a plain `TypeError` fails once, and a dropped connection still retries.**

| Is it the right goal? | |
|---|---|
| **The real need** | One retry setting, one meaning. [PR #6093](https://github.com/fixpoint-labs/flow-state-dev/pull/6093) made the other rules agree, and left this rule for a follow-up that was never filed |
| **Smaller, and rejected** | "Document that the block loop is different." The setting would still mean two things, which is the state the week left |
| **Bigger, and not this issue's** | The other notes in the report. Each is named there, with its owner or the reason it stays |
| **Not done if** | A tool still repeats a plain `TypeError` · a dropped connection stops retrying · a rescued block still lets that `TypeError` escape · two retry loops remain · the check only asserts that a function was deleted |

```mermaid
flowchart LR
  I["one retry setting · three throws"] --> T["a tool"]
  I --> B["a block"]
  T -->|"plain TypeError fails once · fetch failed retries"| P["PASS"]
  B -->|"the same two results"| P
  C["control · today's tool loop"] -.-> T
  T -.->|"under the control"| F["must FAIL · the plain TypeError runs again"]
```

The check counts runs of the throw. Today's tool loop must fail.

| How we verify | |
|---|---|
| **Goal check** | No `goals/` run. There is no screen and no model. A unit test drives the tool executor and block execution. The verdict goes in the implementation PR |
| **Signal** | A plain `TypeError` runs once, in both places. `fetch failed` runs again, in both places. An error marked not retryable runs once. A rescued action-root block rescues the plain `TypeError` |
| **Input** | Those throws, with `maxAttempts` above 1. `Failed to fetch` must pass too |
| **Anti-game** | A test that only checks a deleted import stays green while the tool still repeats the error |
| **Control that must fail** | Today's `main`: the tool repeats a plain `TypeError`, and the rescued block does not rescue it (`executeBlock.ts:305`). Show that FAIL before the PASS |

## What changes

![Today a tool repeats a plain TypeError and a block does not. After, both fail once. A dropped connection still retries in both places.](figures/one-loop.svg)

Same setting. The left column is today. The right column fails once in both places. The bottom row does not move. A rescued block runs its rescue after this. Today it does not (`executeBlock.ts:305`).

No config a person writes changes shape.

**Docs:** the implementation updates the error-capture sentence in `docs/architecture/execution-and-errors.md`, which names the block loop. A changeset on `@flow-state-dev/core` and `@flow-state-dev/engine` records the behavior change. No new page.

## What stays as it is

- The retry setting's fields, and where a person sets them (a tool, a block, an action).
- A `ReferenceError`, and any throw that is not a `TypeError`, keeps today's retry rule. This change is the `TypeError` `p-retry` already treats as special.
- An error marked not retryable fails once. A suspension is never retried.
- A block still logs that another try was scheduled. That log moves onto the one loop.
- Model fallback keeps its own check. It chooses the next model.
- Every other note in the week's report.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **Two loops.** Tool: `runWithRetryPolicy` at `tool-executor.ts:131`. Block and action: `retryWithPolicy` at `executeBlock.ts:389`. No other production caller. `p-retry` is imported only at `retry.ts:9` | **Removes** the engine loop |
| `isRetryableUnderPolicy` (`retry-policy.ts:62`). With no error list it returns true (`:79`) | **Extends.** A plain `TypeError` returns false. A network `TypeError` stays true |
| [#6093](https://github.com/fixpoint-labs/flow-state-dev/pull/6093) kept `p-retry` so a block would not start retrying a plain `TypeError` | **Kept**, and finished. The refusal moves into the classifier |
| Model fallback `isRetryableError` (`fallbackModel.ts:41`) | **Left.** It chooses the next model. The stale mechanisms sentence that names an engine twin is older than this week |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| None. Searched `pRetry(`, `retryWithPolicy(`, `runWithRetryPolicy(` under `packages/*/src` | `execution` · `isRetryableUnderPolicy`, then `runWithRetryPolicy` | The block log's "another try was scheduled" is an argument on that loop, not a second loop |

| The debt | |
|---|---|
| **Removes** | The engine retry loop, the `p-retry` dependency, and the rule that lived only inside that loop |
| **Adds** | Nothing |
| **Leaves** | The other notes in [the report](assets/weekly-review.md): startup git calls, the open spec whose credential was removed, the unbuilt report-once spec |

**Net: down.** One loop goes. One dependency goes. No new surface.

## Sign off

**The goal, at that size.** If wrong: we stop retrying a dropped connection, or we leave the tool repeating a plain `TypeError`.

**The debt: net down.** The second loop and `p-retry` go. Nothing is added. If wrong: a block loses the log that another try was scheduled, and we put a second loop back to keep it.

**Open: none.** The rule for a plain `TypeError` is an engineering call, recorded in [Decisions](DECISIONS.md). It is not a sign-off line.

## The facts line

Improvement · `@flow-state-dev/core`, `@flow-state-dev/engine` · small · no epic. The full week is [the report](assets/weekly-review.md).
