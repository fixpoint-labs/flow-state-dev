# FIX-3329 · Instruction slots: kits and plugins add short, signed lines to a worker's instructions

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **installs a plugin that adds a worker** | Chief of Staff sees the worker in `listDelegates` (id and one-line description) and guesses when to use it and how to word its task | The plugin also fills Chief of Staff's `workers` slot. Chief of Staff reads the plugin's line, under the plugin's name, every turn |
| **writes a kit or a plugin** | Cannot add to Chief of Staff's instructions without forking its `WORKER.md` | Drops `slots/workers.md` beside Chief of Staff's path in the plugin's `workforce/` folder, or fills `workforce.slots.instructionFills` in code, at most 250 characters |
| **writes 400 characters into a fill** | — | The app refuses to start the plugin, naming the plugin, the slot, and the 250-character limit |
| **asks Chief of Staff what is installed** | It cannot say which plugin brought which worker | Each fill is labelled by who gave it (`plugin "code-reviewer"`, `kit "plugin-builder"`), so it can name the plugin |
| **has no kit or plugin that fills a slot** | Today's prompt | Today's prompt, byte for byte: an empty slot draws nothing |
| **writes a worker of their own** (`WORKER.md`) | No way to take additions | Declares `instructionSlots:` in its frontmatter, the same way Chief of Staff does |

## The goal, and how we'll know it's met

**When a plugin adds a worker and says in one short line how to use it, Chief of Staff follows
that line, and can say which plugin said it.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake, 2026-12-18: "the CoS will have better awareness of new workers how to use leverage them", with each fill "clear … which kit/plugin provided the instructions", capped at 250 characters |
| **Smaller, and rejected** | A Chief of Staff-only text box in Teammates' settings. It does not let a plugin bring its line with it, and it has no author |
| **Bigger, and not this issue's** | Routing by construction (FIX-3327). Picking a worker class at hire (FIX-3328). A UI that lists the fills (a later Workstation panel can read the same data) |
| **Not done if** | Chief of Staff's prompt changes with nothing installed · a fill reaches the prompt without its author · a fill over 250 characters loads · a plugin can label its fill as another plugin |

```mermaid
flowchart LR
  F["packed Teammates · fixture plugin adds worker 'notary' and fills chief-of-staff/workers"] --> A["the person asks for a notarised summary"]
  A --> T["the task Chief of Staff files"]
  T -->|"on notary · title follows the fill's rule"| P["PASS"]
  A --> Q["the person asks: which plugin told you about notary?"]
  Q -->|"names the fixture plugin"| P
  C["control · the plugin without slots/workers.md"] -.-> A
  T -.->|"under the control"| X["must FAIL · title misses the rule"]
```

The fill carries a rule the worker's description does not (a title prefix), so only a Chief of
Staff that read the fill can follow it.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-plugin-briefs-chief-of-staff/` · a real model · run at completion · verdict in the build PR |
| **Signal** | The filed task is on the plugin's worker and its title carries the fill's prefix; the answer to "which plugin" names the plugin |
| **Input** | The fixture plugin `notary` (an org worker, id `notary`, plus `slots/workers.md`) with a prefix drawn per run. A second plugin that fills the same slot with an unrelated line must not change where the notary task goes |
| **Anti-game** | Assert on the filed task row and the reply text, never on the prompt |
| **Control that must fail** | `GOAL_CONTROL=no-fill`: the same plugin without `slots/workers.md`. The title-prefix signal FAILS |
| **Unit level** | No fill → the worker's instructions identical to today's · a 251-character fill refused by name · a file fill labelled with its plugin, a code fill with its kit · a fill naming an undeclared slot refused |

## What changes

```diff
  # packages/teammates/workforce/teams/teammates/workers/chief-of-staff/WORKER.md
  delegates: all
+ instructionSlots:
+   workers: Workers and tools your kits and plugins add, and when to use them
```

```diff
  # a plugin's own folder
  plugin.json
  workforce/org/workers/notary/WORKER.md
+ workforce/teams/teammates/workers/chief-of-staff/slots/workers.md
+   # "File notary tasks titled 'Notarise: <subject>'. Use it for any signed summary."
```

```diff
  // a kit, in code
  contributes: () => ({
+   [workforce.slots.instructionFills]: [
+     { worker: "teammates.chief-of-staff", slot: "workers", text: "Plugin requests go to teammates.plugin-manager as a task." },
+   ],
  }),
```

**Where it lands.** Workforce renders the filled slots when it assembles the roster
(`assembleRoster`), appending them to the worker's own instructions body. So every path that reads
that body carries them: the turn's `turnConfig(ctx).instructions` and the hire copy's
`composedInstructions` alike. One prompt order, for every worker:

> identity → team instructions → the worker's own instructions → **slot sections** → additional
> instructions (FIX-2988) → package instructions

What Chief of Staff's turn reads in the slot sections:

```md
## Workers and tools your kits and plugins add, and when to use them

These lines come from the kits and plugins installed here, each named. Follow them, and when asked where one came from, name the kit or plugin.

- From plugin "notary": File notary tasks titled 'Notarise: <subject>'. Use it for any signed summary.
- From kit "plugin-builder": Plugin requests go to teammates.plugin-manager as a task.
```

**Docs:** the workforce worker-file page (the `instructionSlots:` key and the `slots/` file) and
the plugins guide (filling Chief of Staff's slot) change at release. The glossary gains
*instruction slot*.

## What stays as it is

- **The worker's own instructions** are first and unchanged; a fill never replaces a line of them.
- **Additional instructions** (FIX-2988) still follow the worker's instructions, now after the slot sections, so a fill never outranks the person's own words.
- **Package instructions** (`packageInstructionsOf`) keep their place, after the worker's instructions and additional instructions (the order above).
- **`listDelegates`** and the delegate descriptions it reads.
- **How Chief of Staff routes** (FIX-3327 may change that; this reads the same under either flow).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Kit slots and their merge (`core/kit/define-kit.ts`, `engine/flowstate/kits.ts`), which already know who gave each fill (`from`) for refusals | **Builds on.** The merge hands that author to the slot that asks for it ([D2](DECISIONS.md#d2)) |
| Workforce's file slots (`loader/slots.ts`); a `SlotFile` carries its `plugin` | **Extends** with one list slot and its file pattern |
| The roster's worker bodies (`assembleRoster`), read by the turn (`turnConfig(ctx).instructions`) and by `composedInstructions` (FIX-2988) | **Extends**: slot sections are appended to the body there, so both paths carry them and the fills sit between core and additional |
| Package instructions after the worker's own | **Considered and not reused:** a worker opts into a package; a plugin cannot make Chief of Staff hold one, and a package has no author line or size cap |
| A worker's `WORKER.md` frontmatter keys | **Adds** `instructionSlots:` |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `workforce.slots.instructionFills` (a list) | A Teammates-only slot (rejected in [D1](DECISIONS.md#d1)) | **New, small**: `{ worker, slot, text }`, files at `<worker folder>/slots/<slot>.md` |
| An author on a merged fill | A `from` field the filler writes | **New engine plumbing**: an `authored` list slot gets the merge's existing `from` with each entry ([D2](DECISIONS.md#d2)) |
| `instructionSlots:` on `WORKER.md` | Free-form frontmatter | **New key**, validated: slot names are segments, titles are one line |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One slot, one frontmatter key, one author field the merge hands on |
| **Leaves** | Fills cost prompt tokens on every turn: at most 250 characters each, no cap on their number |

**Net: up, a little.** One small surface; the size cap bounds each fill, not the total.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a plugin's short line changes
what Chief of Staff does, and Chief of Staff can say who wrote it. If wrong: plugins that need
their own coordinator to be used well.

**[The debt](#whats-already-here-and-the-debt), up a little:** one slot, one key. If wrong: a
prompt that grows with every plugin installed; the next step would be a count cap.

1. **[D1](DECISIONS.md#d1) · Any worker may declare instruction slots; Chief of Staff declares
   `workers`.** The one to weigh. If wrong: a framework surface only Teammates uses.
2. **[D2](DECISIONS.md#d2) · The author is the merge's, never the filler's.** If wrong: an engine
   change a self-written label would have avoided.
3. **[D3](DECISIONS.md#d3) · Over 250 characters is refused, not cut.** If wrong: one wordy
   plugin keeps the app from starting until it is fixed or turned off.

**Open: none.** Each has a recommendation; D1 is the one to weigh.

Feature · `workforce`, `engine`, `core`, `teammates` · small · project Teammates and plugins · related FIX-3327, FIX-3328
