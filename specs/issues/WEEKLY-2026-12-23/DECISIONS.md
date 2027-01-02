# WEEKLY-2026-12-23 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, and what was not asked. One decision is on the sign-off. The week already moved the folders and landed the stall limits. This spec makes the pointers and the architecture sentences match them.

## The tree

```mermaid
flowchart TD
  I["WEEKLY-2026-12-23"] --> D1["D1 · rewrite the Goal check rows"]
  D1 -.->|"rejected"| M["a rename map in the gate"]
  I --> S["architecture docs name the stall limits"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Rewrite the Goal check rows the gate reads; do not teach the gate a rename map

| | |
|---|---|
| **Instead of** | A map in `validate-closing-goals.mjs` from `teammates-lab` to `workstation-lab` and from `kitchen-sink` to `testbed` |
| **Because** | The gate made those rows live. A map would keep two names for one check, and the next reader would copy the old path. The glossary already retires those folder names in code |
| **Locks in** | A Goal check path is the path on disk. A later rename updates the rows the gate reads, in the same change |

![Two options for the stale Goal check paths. Chosen: rewrite the rows the gate reads. Rejected: teach the gate a rename map. Decides it: the next rename. Price: retained specs change.](figures/d1-paths.svg)

It comes down to the next rename: a map lets the old name live, and the sweep stays green.

**What would change my mind:** a rule that retained specs must stay frozen as history, including the Goal check row. Then the gate follows the rename, and the rows stay.

## Decided, not asked

- **Only the Goal check row moves.** Spec retention keeps the rest of a retained spec as history. The gate reads that one row.
- **A path with no counterpart is named, not invented.** Five `teammates-lab` checks, `a-plugin-tab-in-teammates`, and two `kitchen-sink-talk` checks have no moved directory. The implementer points each at the check that replaced it, or records that the check is gone.
- **The stall limits go in `execution-and-errors.md`, beside the tool limits.** `blocks.md` names the generator option. User docs stay for release.
- **The 37 Goal check paths that were already missing before this week stay out.** They are older debt. This issue is the rename plus the gate.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| Leave the rows until someone closes one of those issues | The gate already fails that close. The trap is live |
| Rewrite every sentence in those specs that names Teammates | The gate does not read those sentences. Scope stays the row |
| Fold the stall docs into the release-docs pass | Architecture docs track `main`. Tool limits already moved there this week |
| File the plugin PRs' stale `packages/teammates` paths here | Those files are not on `main`. Raise, in the report |

## Analysis

2026-12-30. The weekly review is the pass (coherence, restraint, reuse) over the PRs opened since 2026-12-23. Watermark: `origin/main` at the review, 170 PRs in the search.

**Verdict:** right approach. The week extended existing mechanisms. These two items align pointers and architecture sentences to code that already merged. Nothing in the approach was folded out. Nothing new was added.

| Objective | Reading |
|---|---|
| Reuse | Adds none. The closing-goals gate and the `model` row are the pieces. The table is in [SPEC.md](SPEC.md#whats-already-here-and-the-debt) |
| Restraint | The smaller goal, a rename map in the gate, leaves two names for one check. Recorded as D1 |
| The other five | Not a new product behavior. No second goal gate and no second stall limit |

## How it got here

- **Draft** — the weekly review of 23–30 Dec 2026. Two findings qualified. Linear could not be reached, so this directory is the review's id until an issue is filed, the same pattern as [WEEKLY-2026-12-16](https://github.com/fixpoint-labs/flow-state-dev/pull/6819).

## Notes from review

None yet.
