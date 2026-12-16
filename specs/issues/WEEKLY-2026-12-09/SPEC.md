# WEEKLY-2026-12-09 · Weekly review: 2026-12-09 to 2026-12-16

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **reads the pending note on memory capture** | Is told to place the point with `.hook(answerCompleted, { alongside: true })`, where `.sideChain` was | Is told to place `answerCompleted.block` with `.sideChain` |
| **reads the pending note on a mixin preset that fills a hook** | Is told the same removed call, "or the like" | Is told the same placement the removal note already gives |
| **reads the architecture overview while adding a kit** | Reads that the engine reads a kit's folder, through a reader only the kit's server entry imports | Reads that no kit owns a folder: the app names its folders, and slots read them |
| **hires a worker whose hand-built package record is wrong** | The error says to build it with `readWorkforce`, and to see `packageErrors` | The error names `readWorkforceRoster`. It does not name a field the roster does not have |
| **places a hook with `.hook()`** | The flow is refused, and the message names `h.block` | The same |

The rest of the week is in [the report](assets/weekly-review.md). These three are the sentences a reader will copy.

## The goal, and how we'll know it's met

**A person who follows this week's pending notes, the architecture overview, or a hire error is told the placement, the folder rule, and the loader the code actually has.**

| Is it the right goal? | |
|---|---|
| **The real need** | The week removed three shapes and left the sentences that teach them. The next reader puts the removed shape back |
| **Smaller, and rejected** | "Delete the two notes." The release would then not say how a mixin fills `answerCompleted`, which those notes exist to say |
| **Bigger, and not this issue's** | The low notes in [the report](assets/weekly-review.md). Each has an owner there, or the reason it stays |
| **Not done if** | The notes are deleted · the overview sentence is deleted · the hire error goes quiet · the sweep stays green because `` `.hook( `` is not in its pattern · the check only asserts that a file was edited |

```mermaid
flowchart LR
  N["three files · the old sentence"] --> G["the check"]
  G -->|"none of the needles"| P["PASS"]
  C["control · today's main"] -.-> G
  G -.->|"under the control"| F["must FAIL · the old sentences"]
```

The check reads the files. Today's main must fail. A rewrite that keeps one needle stays red.

| How we verify | |
|---|---|
| **Goal check** | No `goals/` run. There is no screen and no model. `node specs/issues/WEEKLY-2026-12-09/poc/stale-names/check.mjs`, run by the implementer. The verdict goes in the implementation PR |
| **Signal** | The script prints `PASS` and exits 0. A changeset that teaches `` `.hook( `` as the way to place a hook fails `check-retired-terms` |
| **Input** | The needles in the script: the two notes, the overview sentence, the codegen comment, `readWorkforce` as its own word in the hire error and the three comment files, and `packageErrors` in the error and its test. Another old sentence of the same three shapes, planted in a pending changeset or in `overview.md`, must fail too |
| **Anti-game** | A test that only checks a file's existence stays green while the sentence remains. Deleting the overview bullet, or silencing the hire error, is not a pass |
| **Control that must fail** | Today's `main`: the script prints `FAIL` and exits 1, one line per needle that is still there. Show that FAIL before the PASS |

## What changes

![Three rows. Today a release note says .hook, the overview says the engine reads a kit folder, and a hire error says readWorkforce. After, the note says .sideChain of the hook block, the overview says the app names the folders, and the error says readWorkforceRoster.](figures/three-sentences.svg)

Same three sentences. The left column is today. The right column is what the code already enforces.

No config a person writes changes shape.

The hook notes:

```diff
- .hook(answerCompleted, { alongside: true })
+ .sideChain(answerCompleted.block)
```

That is the move [the removal note](../../../.changeset/a-hook-is-placed-as-a-block.md) already states. The memory note currently says to write `.hook(` *where* `.sideChain(mem.captureFromItems)` was. That inverts the move.

The overview bullet matches [`kits.md`](../../../docs/architecture/kits.md) → the paragraph under the example ("No kit owns a folder"). The codegen comment in `structural-directory.ts` says the same thing in one line: the descent is the engine's shared walk, not a reader each kit owns.

The hire error and the `WorkerManifest` comments name `readWorkforceRoster`, the export [`loader/index.ts`](../../../packages/workforce/src/loader/index.ts) actually has. `packageErrors` is not a field. The test that requires the string `packageErrors` asserts the worker id and the path, which it already does, and stops requiring the dead field.

`hook-declarations` in [`glossary.mjs`](../../../docs/contributing/glossary.mjs) reads `.changeset/*.md` as well as code. Its pattern matches a backticked `` `.hook( ``. The removal note is a named exemption: that file's job is to show the old call beside the new one. A new changeset that teaches `.hook(` as current fails the sweep.

**Docs:** `docs/architecture/overview.md` is the reader-facing contract this change edits, in this PR. The two changesets are the release notes for work that already shipped; correcting them is how the release stays true. No new page. No `apps/docs` edit.

## What stays as it is

- `.hook()`, `declares` and `ctx.hook` stay refused. The removal note stays, and keeps showing the old call.
- `readWorkforceFills` and `readWorkforceRoster` stay the loader. Nothing is re-exported under the old name.
- Kits stay without a folder. `folders.scopes` and the shared walk stay the way files are read.
- The app kit, plugins, sign-in, and the mixin rename stay as they landed. [The report](assets/weekly-review.md) says what was checked and left.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **The removal note.** `.changeset/a-hook-is-placed-as-a-block.md` tells the reader to move `.hook(h, { alongside: true })` to `.sideChain(h.block)`. FIX-3196, merged this week | **Kept.** The other two pending notes are rewritten to it |
| **`hook-declarations`.** `glossary.mjs`, pattern over `CODE` only. A refusal line carries `retired-name-refusal`. Changesets are outside the sweep, which is why the two notes are green | **Extends.** The sweep reads `.changeset/*.md`. The pattern matches `` `.hook( ``. The removal note is one named file exemption |
| **`kits.md`.** "No kit owns a folder: the app names its folders once, as `folders.scopes`" | **Kept.** `overview.md` and the codegen comment are rewritten to it. FIX-3172's decision stands |
| **`readWorkforceRoster`.** `packages/workforce/src/loader/index.ts`. `readWorkforce` is not exported. `packageErrors` occurs in the error string and in one assertion | **Kept.** The error and the manifest comments name this export. The assertion on the dead field goes |
| [FIX-3196](../FIX-3196/SPEC.md) → *What changes*, the diff that removes `.hook()` | **Kept.** This spec does not reopen the placement |
| [FIX-3172](../FIX-3172/SPEC.md) → *What's already here*, the row that removes `readWorkforceFolder` | **Kept.** This spec finishes the sentences that row left behind |
| [WEEKLY-2026-12-02](../WEEKLY-2026-12-02/SPEC.md), open | **Left.** The retry loop is that spec's. Not this one |
| [WEEKLY-2026-11-25](../WEEKLY-2026-11-25/SPEC.md) | **Left.** `echoes` is still at `packages/teammates/src/lib/task-rounds.ts:34` |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| None. Searched `mechanisms.yaml` for `hook`, `kit`, `worker-loader` | `hook` · the placement verbs; `kit` · `folders.scopes`; `worker-loader` · `readWorkforceRoster` | Each item rewrites a sentence to the row that already won. No new export |

| The debt | |
|---|---|
| **Removes** | Two release-note instructions that teach a removed call. One architecture sentence and one codegen comment that teach a kit-owned folder. Two hire-error clauses and the manifest comments that name `readWorkforce` / `packageErrors`. One test assertion that pins `packageErrors` |
| **Adds** | Nothing. The sweep reads a directory it did not read. The removal note's exemption is the same kind the glossary already uses for a changeset whose job is to name the old call |
| **Leaves** | The other notes in [the report](assets/weekly-review.md): the package map, the two over-renamed English sentences, the codegen walks FIX-3172's debt table calls removed, the super-app README (#6555 is already editing that file) |

**Net: down.** Three instructions that disagree with the code go. No API is added.

## Sign off

**The goal, at that size.** If wrong: we delete the notes and the overview stops saying how a kit is filled, or a hire error stops saying what to call.

**The debt: net down.** The old sentences go. The sweep gains the pending notes and one named exemption. If wrong: a changeset can teach `.hook(` again and stay green.

**Open: none.** Which sentence wins was settled by FIX-3196 and FIX-3172. The calls that follow from that are in [Decisions](DECISIONS.md) → *Decided, not asked*.

## The facts line

Improvement · `@flow-state-dev/workforce`, contributor docs, pending changesets · small · no epic. The full week is [the report](assets/weekly-review.md).
