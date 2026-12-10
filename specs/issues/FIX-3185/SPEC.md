# FIX-3185 · A hook fill that no flow ever runs is refused by name

**Spec** · [Decisions](DECISIONS.md)

## Three people, before and after

| Someone who… | Today | After |
|---|---|---|
| **fills a kit's hook point in code** (an app's `fill`, a kit's `contributes`) for a point no block in that kit's flows declares | Accepted. The app starts, and the fill never runs | The app doesn't start. The refusal names the point, the slot, who filled it, and the points a block in those flows does declare |
| **misspells the point in code** (`reviews.hooks.reviwed`) | Already refused at construction: *fills "reviwed" on hooks slot "reviews.hooks", which takes …* | Unchanged |
| **ships a plugin with a `hooks/` fill** for a point this app's flows don't declare, or don't take at all | n/a: plugin `hooks/` arrives with FIX-3173 | The app starts. The install report has one line naming the plugin, the file, the point and the points that are live. A plugin that marks the fill `required` stops the app instead |

The misspelling the issue leads with is already caught for code. The silent case is a correctly
spelled point that no block in the kit's flows declares, so the fill joins nothing.

## The goal, and how we'll know it's met

**Every hook fill a kit's hooks slot merges either joins a point some installed flow resolves, or
is named: refused when the app or a kit wrote it, reported when a plugin file brought it.**

| Is it the right goal? | |
|---|---|
| **The real need** | A plugin or kit author whose fill never fires finds out at start, by name, not by debugging a hook that is quiet |
| **Smaller, and rejected** | Refuse only misspelled names. Already done for code, and it misses the real silent case: a point the slot takes that no flow declares |
| **Bigger, and not this issue's** | Changing `.at(name)`'s per-flow refusal ([debt](#whats-already-here-and-the-debt)); the `hooks/` reader itself (FIX-3173); the install report's shape (FIX-3171) |
| **Not done if** | A code fill for an undeclared point starts the app · a fill that joins one flow but not another is refused · a plugin fill for a point this app lacks stops the app without `required` |

```mermaid
flowchart LR
  K["kit with hooks slot · flow declares no 'settled'"] --> F["app fills settled in code"]
  F --> R["createFlowState · ready()"]
  R -->|"rejects, naming settled, the app, the live points"| P["PASS"]
  T["two flows · only one declares settled"] -->|"starts · fill joins the one"| P
  C["control · today's main"] -.->|"ready() resolves · must FAIL"| R
```

The check reads what each installed flow resolved, not the slot's list of points.

| How we verify | |
|---|---|
| **Goal check** | A case in `packages/engine/test/flowstate/kits.test.ts` → "a hooks slot": no model, run by the implementer, verdict in the implementation PR. FIX-3175's closure adds the plugin-file case once FIX-3173 merges |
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
    A2["slot merge · unknown point refused (code)"] --> B2["install · flows built"]
    B2 --> D["after every install · a fill no installed flow resolved"]
    D -->|"code"| E["refused, with the others, in one error"]
    D -->|"plugin file"| G["install-report line · stop only if required"]
  end
```

One check after every kit has installed, reading the fills each flow resolved. The per-flow
resolver is unchanged.

**What the author sees:**

```diff
  // reviews kit: slot.hooks({ reviewed, started }); its flows declare `started`, no block declares `reviewed`
  createFlowState({ kits: [reviews()], fill: { [reviews.slots.hooks.reviewed]: [notify] } })
- // starts; notify never runs
+ // FlowStateConfigError: the app fills "reviewed" on hooks slot "reviews.hooks" (block "notify"),
+ //   but no flow kit "reviews" installed declares "reviewed". Points of this slot its flows declare: "started".
```

**Docs:** a changeset for `@flow-state-dev/engine`: a fill no installed flow runs is refused at
start. The plugin-authoring page (FIX-3173's) names the report line.

## What stays as it is

- A fill for a point the slot doesn't take, from code, is refused at construction, as today.
- A kit fill joins every declaring block in every flow that declares its point (epic ER-2 order).
- `.at(name)` keeps today's per-flow refusal.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `planKits`'s `record` (`engine/src/flowstate/kits.ts`): an unknown point is refused at construction | **Kept** for code. A plugin file's unknown point becomes a report line ([D2](DECISIONS.md#d2)) |
| `resolveHookFills` (`core/src/hooks/resolve.ts`): a kit fill with no declaring block in this flow joins nothing | **Kept**, per flow. Its result is what the new check reads |
| `FlowInstance.hookFills` and `lifecycleFills` | **Read** after install: a fill is live when its block is in some flow's list for its hook |
| `installKits`' one `FlowStateConfigError` for every refused entry | **Reused**: the new refusals join it |
| FIX-3171's install report, epic D3 and ER-5 | **Reused** for plugin fills; `required` is ER-5's |
| `.at(name)` refused in any flow of the kit that lacks the named block | **Left.** Stricter than "some flow". [Characterized](DECISIONS.md#settled); not this issue's |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| One post-install check over the merged hooks-slot fills | Refusing in `resolveHookFills` | Per flow, it would refuse a fill that rightly lands in one flow and not another ([D1](DECISIONS.md#d1)) |
| Each merged fill keeps who gave it, for the message | `Pending.from` in `planKits` | Carried through, not a new record |

| The debt | |
|---|---|
| **Removes** | A silent failure mode |
| **Adds** | One check and one origin field, internal to the engine |
| **Leaves** | `.at()`'s per-flow strictness |

**Net: flat.** A few lines in the engine, no new public surface.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a fill no flow runs is named,
refused from code and reported from a plugin file. If wrong: an author debugs a hook that never fires.

**[The debt](#whats-already-here-and-the-debt), net flat.**

1. **[D1](DECISIONS.md#d1) · Judged after install, by what the flows resolved.** If wrong: a fill
   that rightly lands in one flow stops the app.
2. **[D2](DECISIONS.md#d2) · Refused from code, reported from a plugin file.** If wrong: a typo in
   a plugin's `hooks/` file name is a report line, not a stop.

**Open: none.** D2 applies epic D3. Implementation waits on FIX-3173 for the plugin half; the code
half can land first.

Bug, promoted to spec · `engine` · small · epic FIX-3166
