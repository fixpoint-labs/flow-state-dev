# WEEKLY-2026-12-16 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, and what was not asked. No numbered decision is on the sign-off. The week already chose the shapes. This spec makes the sentences match them.

## The tree

```mermaid
flowchart TD
  I["WEEKLY-2026-12-16"] --> K["the sentences match the code"]
  K -.->|"rejected"| N["a new messaging tool, a new status, a new kit word"]
  K -.->|"rejected"| L["leave the rows until release-docs"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

## Decided, not asked

- **The `worker-messages` row keeps `sendMessage` as its anchor.** That function is still the delivery. The job text names `tell` for news and `askSession` for a question that waits. The wait-gate overlap says `askSession` parks, not `sendMessage({ wait })`.
- **The `task` row says `waiting`, beside `holds`.** FIX-3301 already made that the stored status. "Status held" is the old mark the epic removed.
- **The `suspension` overlap names the mirrored hold and `askUser`.** `holdTaskForUser` is gone from `packages/*/src`. The overlap stays: one stop, two records.
- **`mixins.md` says four filer tools.** `retryTask` stays an action tool. Worker messaging stays on the tell mixin.
- **Shift Manager counts sessions.** `shiftSummary` already counts distinct `ownerSessionId`s. The field, the printed sentence, and the two tests use `sessions`. The gap line about posting to a workstream is a different leftover and is not this change.
- **The tell-names sweep reads `docs/mechanisms/mechanisms.yaml`.** Architecture markdown is already in that sweep. The mechanism list is the other contributor surface a spec cites. Without that file, a stale row stays green.

What would change the sweep call: `mechanisms.yaml` cannot be added without also failing a row whose job is to name the old call beside the new one. No such row exists. The `worker-messages` row is current-tense description, not a removal note.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| Delete the stale mechanism clauses | A reader of the list still needs to know how workers talk and why a task is not moving |
| Teach both APIs "during the transition" | FIX-3299 already refuses the old options by name. Two instructions is the drift |
| Rename `sendMessage` the delivery function | The glossary keeps that name. The public tool is `tell` |
| Leave Shift Manager until the app is removed | The kit already coined *workstream*. The coordinator prints the old meaning today |
| File `mixins.md` as a docs-fix on `apps/docs` | `mixins.md` is a contributor contract. It changes with the code |
| Fold the plugin test-host copies into this spec | Those files are not on `main`. The open plugin PRs own them. Raise, in the report |

## Open

**Open: none.**

## Analysis

2026-12-23. The weekly review is the pass (coherence, restraint, reuse) over the PRs opened since 2026-12-16. Watermark: `origin/main` at the review, 140 PRs in the search.

**Verdict:** right approach. The week folded two epics into one verb each. These two items align sentences to decisions that already merged. Nothing in the approach was folded out. Nothing new was added.

| Objective | Reading |
|---|---|
| Reuse | Adds none. `worker-messages`, `task`, `workstream` are the rows. The table is in [SPEC.md](SPEC.md#whats-already-here-and-the-debt) |
| Restraint | The smaller goal, editing only the mechanism list, leaves `mixins.md` and Shift Manager teaching the old shape. Recorded above |
| The other five | Not a new product behavior. No second way to tell, to wait, or to name a workstream |

## How it got here

- **Draft** — the weekly review of 16–23 Dec 2026. Two findings qualified. Linear could not be reached, so this directory is the review's id until an issue is filed, the same pattern as [WEEKLY-2026-12-09](https://github.com/fixpoint-labs/flow-state-dev/pull/6574).

## Notes from review
