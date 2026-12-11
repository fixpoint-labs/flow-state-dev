# FIX-3179 · Teammates' first UI slots: sidebar tabs, a tab's items, and the sheets they open

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin that adds a view to Teammates** | Can't; #6285's `defineScreens` never merged | Fills `teammates.slots.tabs` with a tab: a title and a body component, drawn in Teammates' sidebar frame |
| **adds an item to an existing tab** (a row under *Workers*, say) | Can't | Fills `teammates.slots.tabItems`, keyed by tab and item |
| **wants an item to open a detail view** | Can't | Fills `teammates.slots.sheets`; an item names the sheet it opens, and it opens as a task does today |
| **builds an app on Teammates and doesn't want a built-in tab** | Forks the sidebar | Withholds it: `teammatesSidebar().without(teammates.slots.tabs, "pull-requests")` |

## The goal, and how we'll know it's met

**A plugin adds a tab, an item and a sheet to Teammates' sidebar without touching Teammates' code,
and they look and behave like the built-in ones, which are fills of the same slots, drawn the same way.**

| Is it the right goal? | |
|---|---|
| **The real need** | "The first real consumer of the UI slot kind, and what a plugin's `ui/` fills" (the Linear issue); the epic's people table: a plugin "fills a UI slot" |
| **Smaller, and rejected** | "Teammates draws one plugin area." Proves the mechanism and leaves the sidebar hard-coded, so no app can drop or reorder a built-in tab |
| **Bigger, and not this issue's** | A left nav and a command palette (named, not built); plugins found in `plugins/*/ui/` (FIX-3166) |
| **Not done if** | A plugin's tab draws but its item can't open a sheet · built-in tabs stay hand-drawn beside the slots, or are drawn by a second path · the test plugin is imported by Teammates' own page code |

```mermaid
flowchart LR
  K["a test plugin kit · a tab, an item, a sheet"] --> T["Teammates started with it · real browser"]
  T -->|"tab beside built-ins · item opens its sheet"| P["PASS"]
  W["the same app · without the pull-requests tab"] --> T2["Teammates started"]
  T2 -->|"tab absent · others unchanged"| P
  C["control · built-in tabs hand-drawn"] -.->|"must FAIL · without has no effect"| T2
```

The check reads the page, not the slot's resolved value.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-tab-in-teammates/` · no model · a real browser, by the implementer at completion · verdict in the implementation PR |
| **Signal** | The plugin's tab is in the sidebar with the built-ins' frame; its item opens its sheet; with the built-in withheld, that tab is gone and the rest draw as before |
| **Input** | A plugin with one of each. A plugin with only an item in a built-in tab must pass too |
| **Anti-game** | Don't assert on the kit's slots or the view JSON |
| **Control that must fail** | `GOAL_CONTROL=hand-drawn-built-ins` must FAIL on "with the built-in withheld, that tab is gone" |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    S["App.tsx · sidebar sections hand-drawn"]
    D["#6285 · panelTabs, pages · unmerged"]
  end
  subgraph after["After · the teammates kit"]
    T["slots.tabs · a tab's title and body"]
    I["slots.tabItems · tab and item"]
    H["slots.sheets · what an item opens"]
    B["teammatesSidebar kit · built-in tabs as fills"]
  end
  S --> B
  D --> T
  B --> T
```

The sidebar is drawn from three slots; a second kit, `teammatesSidebar`, fills them with the built-ins.

**What a plugin writes:**

```diff
+ import { teammates } from "@flow-state-dev/teammates/kit";
+ export const usage = defineKit({
+   name: "usage",
+   requires: [teammates],
+   contributes: () => ({
+     [teammates.slots.tabs]: { usage: { title: "Usage", entry: "./ui/usage-tab.tsx" } },
+     [teammates.slots.tabItems]: { "workers/spend": { entry: "./ui/spend-row.tsx", opens: "usage/spend" } },
+     [teammates.slots.sheets]: { "usage/spend": { entry: "./ui/spend-sheet.tsx" } },
+   }),
+ });
```

**Docs:** extend Teammates' README with *Adding to the sidebar* (the three slots, the built-in
keys, withholding one). Written at release.

## What stays as it is

- Teammates' Settings screen (FIX-3154) and its conversation view.
- `UiSlot`, `bundleEntry` and the value schema (FIX-3178): this composes them.
- A left nav and a command palette: not built; the slot shape leaves room for both.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `uiSlotValue`, `UiSlot` (FIX-3178) | **Builds on**: each slot's value extends it with `title`, `order` or `opens` |
| Teammates' sidebar sections (`SidebarSection.tsx`, `lib/sidebar-sections.ts`) and task sheet (`App.tsx`) | **Become fills** of the `teammatesSidebar` kit, built through `bundleEntry`; the open-state memory and the sheet's blur stay as they are |
| #6285 `panelTabs`, `pages` (unmerged) | **Superseded**: a tab replaces a page, and a teammate's panel tab is a `tabItems` fill |
| The `teammates` kit ([epic D5](../../epics/FIX-3165/DECISIONS.md#d5)) | **Extends**: adds its slots. FIX-3169 owns its `config` (the seam, amended here) |
| Whatever else lets a kit add to an app's screen | **None on `main`.** Searched `panelTabs`, `defineScreens`, `slots.*ui` across `packages/` |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| Three slots on the `teammates` kit | One `screens` slot | [D1](DECISIONS.md#d1) |
| A `teammatesSidebar` kit; built-in tab keys as public names | Hard-coded sections; the `teammates` kit filling its own slots, which the engine refuses (only a kit that requires the owner fills a slot) | [D2](DECISIONS.md#d2) |

| The debt | |
|---|---|
| **Removes** | The hand-drawn sidebar list; `defineScreens` before it merges |
| **Adds** | Three slot names, the `teammatesSidebar` kit and the built-in keys, public: permanent by design |
| **Leaves** | Teammates' teammate panel stays hand-drawn apart from its items |

**Net: flat.** Hand-drawn sections become fills; three names are added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a plugin's tab, item and sheet,
and built-ins that are fills. If wrong: a demo slot beside a sidebar no app can change.

**[The debt](#whats-already-here-and-the-debt), net flat.** If wrong: two ways to draw a tab.

1. **[D1](DECISIONS.md#d1) · Three narrow slots, not one screens slot.** If wrong: a plugin that needs another place waits for Teammates.
2. **[D2](DECISIONS.md#d2) · Teammates' own tabs are fills of the same slots.** If wrong: every built-in tab moves for an option no app uses.

**Open: none.** D1 is the one to weigh.

Feature · `teammates` · medium · epic FIX-3165
