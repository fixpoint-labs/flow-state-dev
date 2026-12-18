# FIX-3329 · Decisions

[Spec](SPEC.md) · **Decisions**

Jake asked for this on 2026-12-18: slots in Chief of Staff's instructions that kits and plugins
fill, each fill showing who gave it, each at most 250 characters. The cap and the author line are
his. D1 to D3 are engineering calls, made here with a recommendation.

## The tree

```mermaid
flowchart TD
  I["FIX-3329"] --> D1["D1 · any worker declares instruction slots · Chief of Staff declares 'workers'"]
  D1 -.->|"rejected"| X1["a Teammates-only Chief of Staff slot, added as a mixin's context"]
  I --> D2["D2 · the author is the slot merge's"]
  D2 -.->|"rejected"| X2["a 'from' field the filler writes"]
  I --> D3["D3 · over 250 characters is refused at start, by name"]
  D3 -.->|"rejected"| X3["cut to 250 with a warning"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Any worker may declare instruction slots; Chief of Staff declares `workers`

| | |
|---|---|
| **Instead of** | A Teammates slot, `teammates.slots.chiefOfStaff`, whose fills a Teammates mixin adds to Chief of Staff's turn as context |
| **Because** | Worker instructions, worker files and the plugin `workforce/` folder are all Workforce's: the prompt is built in `agent-worker-flow.ts`, a plugin's workers arrive through `loader/slots.ts`. A Teammates-only slot would reach into a turn Workforce builds, through a mixin gated on one worker's id. FIX-3327 may move Chief of Staff onto Workforce's coordinator flow; a fill read with the worker's instructions goes with it. The worker declares its slots, as a kit declares its own: "only its owning kit declares" (glossary, *Slot*) |
| **Locks in** | `instructionSlots:` in `WORKER.md`, a map of slot name to a one-line title. Fills are `{ worker, slot, text }` in `workforce.slots.instructionFills`, or a file at `workforce/{org,teams/*}/workers/*/slots/<slot>.md` in a plugin, whose path names the worker and the slot. A fill naming a worker on the roster but a slot it does not declare is refused by name. A fill naming a worker not on the roster (an app that withholds Chief of Staff) is skipped with one start-up warning line. A worker the person hires has no slots |

It comes down to who builds the prompt: Workforce does, so the slot sits there.

**What would change my mind:** no second worker declares a slot by the time FIX-3327 lands. Then
the key stays, and nothing else is built on it.

<a name="d2"></a>
## D2 · The author is the slot merge's, never the filler's

| | |
|---|---|
| **Instead of** | A required `from` field in each fill, written by the kit or plugin |
| **Because** | The merge already records who gave every contribution, for its refusals (`kits.ts`: `the app`, `kit "<name>"`, a file's plugin). A file fill's plugin is the walk's, not the plugin's say. A label the filler writes can be left out, misspelled, or name another plugin, and Jake's point is that Chief of Staff can tell which plugins are installed from it |
| **Locks in** | A list slot may ask the merge for each entry's author (an option on `slot.list`); Workforce's `instructionFills` does. This is new engine plumbing: today the list merge drops `from` once the array is merged; the option keeps it, in the engine merge and in `fillSlotsFromFiles`. The label Chief of Staff reads: `plugin "<name>"` for a plugin's file or its bundled kit when the walk knows it, `kit "<name>"` otherwise, `the app` for the app's own. Exact option name is the implementer's |

It comes down to trust in the label: the merge knows; the filler only claims.

**What would change my mind:** the engine cannot tell a plugin's bundled kit from any other kit
without new plumbing. Then a bundled kit's fill is labelled by its kit name, which the plugin
chose, and that is said in the docs.

<a name="d3"></a>
## D3 · Over 250 characters is refused at start, by name

| | |
|---|---|
| **Instead of** | Cutting the fill to 250 characters and logging a warning |
| **Because** | A cut instruction can say the opposite of what was meant ("never file X unless" …). The codebase refuses a bad fill by name rather than taking part of it (BP-034, the slot merge's own refusals). Plugin adds already surface a refusal on the page |
| **Locks in** | The schema caps `text` at 250 characters after trimming. The refusal names the author, the worker, the slot, the length and the limit. Empty text is refused too |

It comes down to a half-instruction: worse than none.

**What would change my mind:** Workstation users turning plugins off because of the refusal. Then
the plugin is loaded with its fill dropped and a visible warning, never cut.

## Decided, not asked

- **Where fills sit:** appended to the worker's own instructions when the roster is assembled, so
  the order is identity → team → own instructions → slot sections → additional instructions →
  package instructions; one `##` section per declared slot that has a fill, under its
  title; one bullet per fill, `From <author>: <text>`; fills in install order, the app's last.
- **Fill text is plain text.** No headings; a newline in a fill is folded to a space so a fill
  stays one bullet.
- **Chief of Staff's own body is unchanged.** The one line that tells a worker how to read fills
  ("these lines come from installed kits and plugins; follow them, and name the plugin when
  asked") is drawn by Workforce under a slot's heading, and only when that slot has a fill. With
  no fill, the prompt is today's, byte for byte (Codex on #6649).

## Considered and dropped

- **Fills in the worker's description, read by `listDelegates`.** A delegate's description is
  for picking a worker; it cannot carry how another worker should file its tasks, and it has no
  author line.
- **A count cap beside the size cap.** Nothing installs enough fills to need one yet; it is the
  next step if the debt's *If wrong* shows up.

## Analysis

**Right approach.** Reuse: the slot merge and workforce's file slots carry it; package
instructions were weighed and not reused (no author, opt-in by the worker). Nothing changed in
the tree.

## How it got here

Jake's ask set the cap and the author line. D1 started as a Teammates-only slot and moved to
Workforce once the prompt assembly was read (`agent-worker-flow.ts`). Round 1 of bot review moved
the how-to-read line out of Chief of Staff's body, to keep the no-fill prompt unchanged.

## Notes from review

- Codex, round 1: a line in Chief of Staff's body about the slot would change the prompt with no fill installed. Folded above: the line is drawn only with a fill.
- Greptile, round 1: the fixture's worker id (an org worker is `notary`, not `teammates.notary`), a missing **Input** row, and the missing history sections. All folded.
- Cursor, round 1: one prompt order stated once in SPEC.md (identity → team → own → slots → additional → packages); the integration point named (`assembleRoster`, so turn and hire copy both carry the fills); D2 says it is new engine plumbing; the unit check is scoped to the worker's instructions; a debt-table label reads "rejected in D1". All folded.
- Cursor, round 1, noted not folded: v1 fills only Chief of Staff's `workers` slot, but any worker may declare one (D1, so FIX-3327's coordinator and hired workers need no new key; a hired worker's copy has no slots until it declares one). Keeping the author Workforce-local was weighed in D2 and dropped: a file fill's plugin is only known to the merge. A count cap waits for real installs; O(10) plugins at 250 characters is under 3,000 characters.

**Open: none.**
