# WEEKLY-2026-12-23 · Weekly review: 2026-12-23 to 2026-12-30

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **closes FIX-3349 in a PR description** | The closing-goals gate fails: the spec still names `goals/teammates-lab/lists-who-you-can-talk-to` | The gate finds `goals/workstation-lab/lists-who-you-can-talk-to` |
| **reads a retained Goal check after the rename** | Copies a folder the tree no longer has | Reads the folder on disk |
| **adds a Goal check that names `goals/teammates-lab`** | The app-name sweep stays green: it does not read `specs/` | The sweep fails on that row |
| **reads `blocks.md` or `execution-and-errors.md` for a hung model call** | Learns the tool limit. The generator `timeout` keys are absent | Reads `firstChunkMs`, `chunkMs`, `stepMs`, the 4-minute default, and `timeout_error` |
| **reads the same docs for a hung tool** | The tool limit paragraph | The same |

The rest of the week is in [the report](assets/weekly-review.md).

## The goal, and how we'll know it's met

**A person who closes a renamed issue, or who reads the architecture docs for a hung model call, is pointed at the path and the limits the code now has.**

| Is it the right goal? | |
|---|---|
| **The real need** | The rename moved the goal folders, and the new gate reads the old names. The stall limits landed, and the architecture docs still describe only the tool limit |
| **Smaller, and rejected** | Teach the gate a rename map and leave the rows. The next reader still copies the old path |
| **Bigger, and not this issue's** | The 37 Goal check paths that were already missing before this week. The open weekly specs. The plugin PRs. Each has an owner in the report |
| **Not done if** | A Goal check still names a moved folder · the sweep still skips `specs/` · the architecture docs still omit the stall keys · the check only asserts that a file was edited |

```mermaid
flowchart LR
  N["Goal check rows · architecture docs"] --> G["the check"]
  G -->|"moved paths exist · stall keys named"| P["PASS"]
  C["control · today's main"] -.-> G
  G -.->|"under the control"| F["must FAIL · 54 stale paths · 0 stall hits"]
```

The check reads the Goal check rows and `docs/architecture`. Today's main must fail.

| How we verify | |
|---|---|
| **Goal check** | `node specs/issues/WEEKLY-2026-12-23/poc/rename-and-stall/check.mjs`. No model. Implementer runs it. Verdict in the implementation PR |
| **Signal** | The script prints `PASS` and exits 0. A Goal check that names `goals/teammates-lab` fails the app-name sweep |
| **Input** | The 54 paths the checker lists today. A planted Goal check that names `goals/teammates-lab` must fail the sweep too |
| **Anti-game** | Do not pass by deleting the Goal check rows or by adding the stall names only in a comment the checker does not read. The architecture needles are `firstChunkMs`, `chunkMs`, `stepMs`, `timeout_error` |
| **Control that must fail** | Today's `main`: `FAIL · 54 stale Goal check paths · architecture stall hits 0`, exit 1. Show that FAIL before the PASS |

## What changes

![Today a Goal check still names goals/teammates-lab and the closing-goals check fails. After, the row names goals/workstation-lab and the check passes.](figures/rename-gate.svg)

Same gate. Left is today. Right is the path on disk. No config a person writes changes shape.

The Goal check rows the gate reads:

```diff
- `goals/teammates-lab/lists-who-you-can-talk-to/`
+ `goals/workstation-lab/lists-who-you-can-talk-to/`
- `goals/kitchen-sink-harness/claude-code-continues-its-conversation/`
+ `goals/testbed-harness/claude-code-continues-its-conversation/`
```

A path with no counterpart on disk is named in the implementation PR and left, or pointed at the check that replaced it. The rest of each retained spec stays.

The app-name sweep reads Goal check rows in `specs/issues/*/SPEC.md`.

`docs/architecture/execution-and-errors.md` gains the model-call stall limits beside the tool-limit paragraph. `blocks.md` names the generator `timeout` option.

**Docs:** edits `docs/architecture/blocks.md` and `docs/architecture/execution-and-errors.md`. No new page. No `apps/docs` edit.

## What stays as it is

- The closing-goals gate still checks that a named path exists. It still does not run the goal.
- Goal `goal.md` files and `docs/contributing/docs-revamp/` stay records of what was, as the glossary already says.
- Tool limits, `withDeadline`, and the mid-answer retry stay as shipped.
- Open weekly specs, plugin PRs, FIX-3435, FIX-3436, and FIX-3452 stay with their owners.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **Closing-goals gate.** `scripts/validate-closing-goals.mjs`. Reads Goal check paths | **Kept.** The rows it reads move to the paths on disk |
| **App-name sweep.** `glossary.mjs` `APP_NAME_FILES`. Does not read `specs/` | **Extends.** Also reads Goal check rows |
| **Moved goals.** `goals/workstation-lab`, `goals/testbed-harness`, `goals/testbed-talk` | **Kept.** The rows point at them |
| **Generator `timeout`.** `packages/core/src/blocks/generator.ts:595-605` | **Kept.** Architecture docs name it |
| **Tool limits.** `execution-and-errors.md:271-288` | **Kept.** The stall paragraph sits beside it |
| [FIX-3450](https://github.com/fixpoint-labs/flow-state-dev/pull/7000) rename | **Kept.** This finishes the Goal check rows the rename left |
| [FIX-3455](https://github.com/fixpoint-labs/flow-state-dev/pull/7009) closing-goals gate | **Kept.** This makes the rows the gate reads true |
| Open weekly specs 12-16, 12-09, 12-02, and [WEEKLY-2026-11-25](../WEEKLY-2026-11-25/SPEC.md) | **Left.** Their findings stay theirs |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| None. Searched `mechanisms.yaml` for `resource`, `model`, `plugins` | `model` · generator timeout; closing-goals · the existing gate | Each item rewrites a pointer or a sentence to the code that already won. No new export |

| The debt | |
|---|---|
| **Removes** | 54 Goal check paths that name a folder the rename moved. The architecture silence on the stall limits |
| **Adds** | Nothing. The sweep reads one directory it did not read |
| **Leaves** | The other notes in [the report](assets/weekly-review.md): older missing Goal check paths, the changelog title, the plugin PRs, the three open weekly specs |

**Net: down.** Stale pointers go. Two architecture sentences are added. No API is added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** If wrong: the gate still fails a close whose check exists, or a reader of the architecture docs still cannot find the stall limits.

**[The debt](#whats-already-here-and-the-debt), net down.** The stale paths go. The sweep gains Goal check rows. If wrong: a later rename can leave the same trap and stay green.

1. **[D1](DECISIONS.md#d1) · Rewrite the Goal check rows the gate reads; do not teach the gate a rename map.** If wrong: two names for one check, and the next reader copies the old path.

**Open: none.** D1 is the one to weigh. The stall-docs call is in [Decisions](DECISIONS.md) → *Decided, not asked*.

## The facts line

Improvement · retained specs, contributor docs · small · no epic. Full week: [the report](assets/weekly-review.md).
