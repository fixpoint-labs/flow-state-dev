# FIX-3178 · App kit: UI slots — a fill is a component, built and loaded into the app's page; the renderer registry folds in

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin with a screen** | Can add one only to Teammates, through `defineScreens` (#6285, draft, never merged) | Fills a UI slot any app declares: a component module, built when the server starts |
| **builds an app with a place for plugins** | Writes its own bundler and loader | Declares `slot.keyed(uiSlotValue)` on its kit and draws `<UiSlot>` where it wants the fills |
| **installs a plugin whose screen has a bug** | n/a | Sees that fill's error in its place; the rest of the page works |
| **draws a custom renderer for a `data` item** | Passes `renderers` to `FlowProvider` by hand | Fills the renderers slot; the registry `FlowProvider` takes is the slot's resolved value |

## The goal, and how we'll know it's met

**A plugin adds a component to an app's screen without the app's code changing or its page being
rebuilt, and a broken one breaks only its own place.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Fills a UI slot" for every team that writes a plugin with a screen ([epic people table](../../epics/FIX-3165/SPEC.md#five-teams-before-and-after)) |
| **Smaller, and rejected** | "Move `buildKitScreens` out of Teammates." Keeps a second bundler beside FIX-3173's and a Teammates-only screen API |
| **Bigger, and not this issue's** | Teammates' own slots (FIX-3179); fills found in a plugin's `ui/` folder (FIX-3166's `files`) |
| **Not done if** | The fill draws only because it was imported statically in a test page · a fill bundles its own React and the page has two · one throwing fill blanks the page |

```mermaid
flowchart LR
  K["a test kit · a UI slot · two fills, one throws"] --> S["a real host start · bundleEntry"]
  S --> V["the view lists the fills"]
  V --> B["a real browser · UiSlot"]
  B -->|"good fill drawn · bad fill's error in place · one React"| P["PASS"]
  C["control · fills listed, never imported"] -.->|"must FAIL · nothing drawn"| B
```

The check reads the page in a browser, not `bundleEntry`'s return.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-ui-slot-fill-draws/` · no model · a real browser, run by the implementer at completion; `fsd-qa` only if it can't · verdict in the implementation PR |
| **Signal** | The good fill's text is on the page; the throwing fill's error shows in its place; `React` is one instance (a hook from the page works inside the fill); a fill that imports a library outside `HOST_LIBRARIES` bundles it |
| **Input** | A kit with a UI slot and two fills from separate entries. A fill added after a restart, with no page build, must draw too |
| **Anti-game** | Don't assert on the built files or the view's JSON |
| **Control that must fail** | `GOAL_CONTROL=no-import` (the view lists fills, `UiSlot` draws nothing) must FAIL on "the good fill's text is on the page" |

## What changes

```mermaid
flowchart LR
  subgraph today["Today · #6285, Teammates only"]
    A["defineScreens · panelTabs, pages"]
    B["buildKitScreens · KIT_RUNTIME_MODULES"]
    C["renderers prop · by hand"]
  end
  subgraph after["After · @flow-state-dev/app"]
    A2["slot.keyed of uiSlotValue · any kit"]
    B2["bundleEntry · HOST_LIBRARIES"]
    D2["a view lists each fill · url and hash"]
    E2["UiSlot · parallel import after the view"]
    C2["renderers slot → RendererRegistry"]
  end
  A --> A2
  B --> B2
  C --> C2
```

A Teammates-only API becomes an ordinary slot every app can declare, and renderers become one.

**What a kit and a page write:**

```diff
+ import { uiSlotValue } from "@flow-state-dev/app/kit";
+ import { UiSlot } from "@flow-state-dev/app/react";
  const myApp = defineKit({
    name: "my-app",
-   // no place for a plugin's screen
+   slots: { panels: slot.keyed(uiSlotValue) },
  });
  // a plugin kit
+ contributes: () => ({ [myApp.slots.panels]: { usage: { entry: "./ui/usage.tsx" } } }),
  // the app's page
+ <UiSlot kit="my-app" slot="panels" props={{ teammate }} />
```

**Docs:** extend the epic's story page with a *UI slots* section (declare, fill, draw, a failing
fill); extend the item-renderers reference page with the renderers slot. Written at release.

## What stays as it is

- `slot.*`, `defineKit` and the kit's merge policies (epic D4): no `slot.ui`, no `client` field.
- `RendererRegistry`'s shape and `resolveRenderer`; `FlowProvider` takes the registry as today.
- The DevTool's own renderers.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `slot.keyed` (`core/src/kit/define-kit.ts`): a key given twice is refused, naming both | **Reuses**; it is the merge policy for every UI slot |
| #6285 `buildKitScreens`, `KIT_RUNTIME_MODULES`, `KIT_RUNTIME_GLOBAL`, `installKitRuntime` (branch `claude/lucid-franklin-giyz5t-4-screens`, unmerged) | **Extends** into `bundleEntry` and `HOST_LIBRARIES`; the global module table stays the way a fill reaches host libraries. `defineScreens` and its `panelTabs`/`pages` go |
| `RendererRegistry`, `resolveRenderer` (`react/src/registry/block-renderers.ts`) | **Extends**: a renderers slot whose value resolves to it |
| `defineView` and the view hooks | **Reuses** to list fills (epic D4) |
| [FIX-2626 D1](../FIX-2626/DECISIONS.md), [FIX-2618](../../epics/FIX-2618/DECISIONS.md) ER-5: a kit has no client runtime | **Kept** |
| Whatever else bundles code for a page or a host | **One**, #6285's, which this replaces; FIX-3173 calls `bundleEntry` with `node` (the seam). Searched `esbuild`, `build(` across `packages/` |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `uiSlotValue` (a zod schema: `entry`, optional `title`) | `slot.keyed` | Composed: a value schema for an ordinary slot. A slot whose fills carry extra scalar fields uses `uiSlotValueWith(shape)`, added by FIX-3179 |
| `bundleEntry`, `HOST_LIBRARIES`; `buildUiFills` for the host | `buildKitScreens`, `KIT_RUNTIME_MODULES` | Extended and moved (epic contract) |
| `UiSlot` (`./react`) | #6285's `kit-ui/screens.tsx` | Extended out of Teammates |
| The renderers slot, on an `itemRenderers` kit | `RendererRegistry` | Its value is the registry |

| The debt | |
|---|---|
| **Removes** | `defineScreens` and the Teammates-only screen runtime, before they ever merge |
| **Adds** | The global module table host libraries ride on (`globalThis`, one key): permanent by design, the price of no page rebuild ([D1](DECISIONS.md#d1)). `UiSlot` loads a fill's module only: a stylesheet the fill imports is built and served, but the page never loads it. Paid by [FIX-3203](https://linear.app/fixpoint-labs/issue/FIX-3203) |
| **Leaves** | The devtool's own `SchemaForm`. Nothing compiles Tailwind per fill, as #6285 did: `bundleEntry` is esbuild alone, and a fill's own styles are the gap under **Adds** |

**Net: down.** One bundler and one screen API for every app, where #6285 adds a Teammates-only pair.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a fill draws in a real page
with no rebuild, and a broken fill stays in its place. If wrong: plugins need an app release to show anything.

**[The debt](#whats-already-here-and-the-debt), net down:** one bundler, one screen API. If wrong:
FIX-3173 grows a second bundler.

1. **[D1](DECISIONS.md#d1) · Fills are built at start and imported, in parallel, after the view resolves.**
   If wrong: fills draw a beat after the page, or a plugin needs a page rebuild.

**Open: none.** D1 is the one to weigh.

Feature · `app` + `react` · medium · epic FIX-3165
