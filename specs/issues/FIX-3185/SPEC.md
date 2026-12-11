# FIX-3185 · A hook fill that no flow ever runs is refused by name

**Spec** · [Decisions](DECISIONS.md)

## Two people, before and after

| Someone who… | Today | After |
|---|---|---|
| **fills a kit's hook point in code** (an app's `fill`, a kit's `contributes`) for a point no block in that kit's flows declares | Accepted. The app starts, and the fill never runs | The app doesn't start. The refusal names the point, the slot, who filled it, and the points a block in those flows does declare |
| **misspells the point in code** (`reviews.hooks.reviwed`) | Already refused at construction: *fills "reviwed" on hooks slot "reviews.hooks", which takes …* | Unchanged |

The misspelling the issue leads with is already caught for code. The silent case is a correctly
spelled point that no block in the kit's flows declares, so the fill joins nothing.

**A fill from a plugin's `hooks/` file is not this issue's.** A file-sourced dead fill follows
epic D3 / ER-5 wherever the `hooks/` reader lands; the epic decides who builds it. There,
`required` is the epic's ER-5, widened from "no slot" to "no flow declares the point". It is not
a second `required`.

## The goal, and how we'll know it's met

**Every hook fill given in code that a kit's hooks slot merges either joins a point one of that
kit's installed flows resolves, or stops the app at start, by name.**

| Is it the right goal? | |
|---|---|
| **The real need** | An app or kit author whose fill never fires finds out at start, by name, not by debugging a hook that is quiet |
| **Smaller, and rejected** | Refuse only misspelled names. Already done, and it misses the real silent case: a point the slot takes that no flow declares |
| **Bigger, and not this issue's** | File-sourced fills (epic D3 / ER-5, the `hooks/` reader); changing `.at(name)`'s per-flow refusal ([debt](#whats-already-here-and-the-debt)) |
| **Not done if** | A code fill for an undeclared point starts the app · a fill that joins one flow but not another is refused |

```mermaid
flowchart LR
  K["kit with hooks slot · flow declares no 'settled'"] --> F["app fills settled in code"]
  F --> R["createFlowState · ready()"]
  R -->|"rejects, naming settled, the app, the live points"| P["PASS"]
  T["two flows · only one declares settled"] -->|"starts · fill joins the one"| P
  C["control · today's main"] -.->|"ready() resolves · must FAIL"| R
```

The check reads what each of the kit's flows resolved, not the slot's list of points.

| How we verify | |
|---|---|
| **Goal check** | A case in `packages/engine/test/flowstate/kits.test.ts` → "a hooks slot": no model, run by the implementer, verdict in the implementation PR |
| **Signal** | `ready()` rejects with `FlowStateConfigError` whose message names the point, the slot, "the app", and the live points; the two-flow case resolves and the fill runs in the declaring flow |
| **Input** | A test kit whose install returns real flows carrying its fills on their session config, as Workforce's do |
| **Control that must fail** | The same case on `main` at `f7c89de858`: `ready()` resolves. [Characterized](DECISIONS.md#settled), and it is the POC's first case |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    A["slot merge · unknown point refused"] --> B["install · flows built"]
    B --> C["each flow's resolver · a fill no block declares joins nothing"]
  end
  subgraph after["After"]
    A2["slot merge · unknown point refused"] --> B2["each kit's install · flows built"]
    B2 --> D["that kit's fills · none of its flows joined"]
    D --> E["after the last install · every dead fill in one error"]
  end
```

After each kit installs, its merged hook fills are checked against what its own flows joined. The
dead fills from every kit are refused together, in one `FlowStateConfigError` of their own after
the last install. That error is separate from `installKits`' folder-refusal error, which throws
before any install runs. The per-flow resolver is unchanged.

**What the author sees:**

```diff
  // reviews kit: slot.hooks({ reviewed, started }); its flows declare `started`, no block declares `reviewed`
  createFlowState({ kits: [reviews()], fill: { [reviews.slots.hooks.reviewed]: [notify] } })
- // starts; notify never runs
+ // FlowStateConfigError: the app fills "reviewed" on hooks slot "reviews.hooks" (block "notify"),
+ //   but no flow kit "reviews" installed declares "reviewed". Points of this slot its flows declare: "started".
```

**Docs:** a changeset for `@flow-state-dev/engine`: a code fill no installed flow runs is refused
at start.

## What stays as it is

- A fill for a point the slot doesn't take is refused at construction, as today.
- A kit fill joins every declaring block in every flow that declares its point (epic ER-2 order).
- `.at(name)` keeps today's per-flow refusal.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `planKits`'s `record` (`engine/src/flowstate/kits.ts`): an unknown point is refused at construction | **Kept** |
| `resolveHookFills` (`core/src/hooks/resolve.ts`): a kit fill with no declaring block in this flow joins nothing | **Kept**, per flow. **Extended** to also return which kit fills each flow joined. Today it has no such record: it appends each kit fill's block into the per-declaration lists, mixed with the block's own fills, and drops one that joins nothing. That new output is what the check reads, so the two share one definition of "joined" |
| `planKits`' `refuse(problems)`: problems gathered, one throw | **Reused** for the new error, with `contribution.from` naming who filled |
| `.at(name)` refused in any flow of the kit that lacks the named block | **Left.** Stricter than "some flow". [Characterized](DECISIONS.md#settled); not this issue's |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| A record of which kit fills a flow joined, returned by `resolveHookFills` | Reading `hookFills` / `lifecycleFills` | Those lists mix kit fills with blocks' own, so the check would re-derive the join in a second shape |
| One check per kit, after that kit's install, over its merged hooks-slot fills | Refusing in `resolveHookFills` | Per flow, it would refuse a fill that rightly lands in one flow and not another ([D1](DECISIONS.md#d1)) |
| Each merged fill keeps who gave it, for the message | `Pending.from` in `planKits` | Read from `Pending.from` at merge (the hooks branch of `planKits`); one new origin field on the merged fill, not a new record. Today `from` reaches only problem messages |

| The debt | |
|---|---|
| **Removes** | A silent failure mode |
| **Adds** | One check and one origin field, internal to the engine; one new internal output from `resolveHookFills` in core |
| **Leaves** | `.at()`'s per-flow strictness |

**Net: a small add.** A new internal output in core's resolver plus a few lines in the engine, no
new public surface, against one silent failure mode removed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a code fill no flow runs stops
the app, by name. If wrong: an author debugs a hook that never fires.

**[The debt](#whats-already-here-and-the-debt), net a small add:** the resolver gains an output.

1. **[D1](DECISIONS.md#d1) · Judged after its kit installs, by what that kit's flows joined.** If
   wrong: a fill that rightly lands in one flow stops the app.

**Open: none.** No wait on FIX-3173 or the `hooks/` reader.

Bug, promoted to spec · `engine` · small · a child of epic FIX-3166: an engine fix that cites
epic D3; the epic's amendment adds its row
