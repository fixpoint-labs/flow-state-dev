# WEEKLY-2026-12-09 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, and what was not asked. No numbered decision is on the sign-off. The week already chose the shapes. This spec makes the sentences match them.

## The tree

```mermaid
flowchart TD
  I["WEEKLY-2026-12-09"] --> K["the sentences match the code"]
  K -.->|"rejected"| N["a new placement, a new folder reader, a new loader name"]
  K -.->|"rejected"| L["leave the notes until release-docs"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

## Decided, not asked

- **The replacement for `.hook(answerCompleted, { alongside: true })` is `.sideChain(answerCompleted.block)`.** That is the sentence in `.changeset/a-hook-is-placed-as-a-block.md`. The memory note's "where `.sideChain` was" is the inversion, so it is rewritten, not averaged with the old call.
- **The sweep, not a one-off edit, is what stops the next note.** `hook-declarations` today reads `CODE` only, and its pattern does not match a backticked `` `.hook( ``. Both are why the two notes are green. The sweep gains `.changeset/*.md` and that backtick form. `a-hook-is-placed-as-a-block.md` is a named file exemption, the same kind the glossary already uses when a changeset's job is to show the old call. Goals stay out: `goals/hooks/a-hook-is-placed-as-a-block/run.mts` calls `.hook(` to prove the refusal.
- **The overview bullet is rewritten, not deleted.** A reader of the locked boundary list still needs to know how a kit's files are read. The words come from `kits.md`: no kit owns a folder; the app names `folders.scopes`; slots read them. `structural-directory.ts` drops "every kit's folder reader" for the same reason. The shared walk stays.
- **The hire error names `readWorkforceRoster`.** That is the export. `packageErrors` is not a field (`loader/` has no such name). The test keeps its assertions on the worker id and the path. The `WorkerManifest` comments name the same export. No alias under `readWorkforce`.

What would change the sweep call: the removal note cannot be exempted without also exempting a note that teaches the old call as current. Then the two notes are rewritten and the sweep stays as it is. That is a worse stop, so it is not the call.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| Delete the two pending notes | The release would not say how memory capture and a mixin preset fill `answerCompleted` |
| Teach both placements "during the transition" | FIX-3196 already refuses the old call by name. Two instructions is the drift |
| Re-export `readWorkforce` as an alias | BP-034. The rename in FIX-3172 was with no alias |
| File the kit-folder sentence as a docs-fix on `apps/docs` | `overview.md` is a contributor contract. It changes with the code. User pages are release-docs, and they are not this drift |
| Three implementation mechanisms | Nothing in the code is missing. The rows `hook`, `kit` and `worker-loader` already do the jobs |

## Open

**Open: none.**

## Analysis

2026-12-16. The weekly review is the pass (coherence, restraint, reuse) over the PRs opened since 2026-12-09. Watermark: `origin/main` at the review, 148 PRs in the search.

**Verdict:** right approach. The week built one app kit. These three items align sentences to decisions that already merged. Nothing in the approach was folded out. Nothing new was added.

| Objective | Reading |
|---|---|
| Reuse | Adds none. `hook`, `kit`, `worker-loader` are the rows. The table is in [SPEC.md](SPEC.md#whats-already-here-and-the-debt) |
| Restraint | The smaller goal, deleting the notes, loses the release text those notes exist to carry. Recorded above |
| The other five | Not a new product behavior. No second way to place a hook, to read a kit's files, or to load a workforce folder |

## How it got here

- 2026-12-16 — Drafted from the weekly review. Linear was not reachable (`LINEAR_API_KEY` unset, no Linear MCP). The directory id is `WEEKLY-2026-12-09`, the same pattern as [WEEKLY-2026-12-02](../WEEKLY-2026-12-02/SPEC.md).
